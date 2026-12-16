/**
 * GH #511 — share counts for amount-only investment rows.
 *
 * SimpleFIN sends an investment row with only its amount ("Employee
 * Contribution +250.00"), so a rule that records it as a buy has two of the
 * three numbers it needs missing. This module works the share count out, in
 * this order:
 *
 *   1. share change: the shares SimpleFIN reported for the symbol before and
 *      after the row, split across the same-direction rows in that window by
 *      amount. Accepted only when the price it implies is close to the
 *      brokerage's own value per share (or the row is alone in the window and
 *      no value was sent), so another fund's contribution can't skew it.
 *   2. snapshot price: the brokerage's value per share (market value / shares)
 *      from the snapshot nearest the row's date (within a week).
 *   3. market close: the symbol's closing price on the row's date, when it is
 *      quoted in the holding's own currency.
 *
 * Methods 2 and 3 are ESTIMATES; the recorded row's note says so, so a later
 * statement or a manual edit can correct it.
 *
 * Snapshots are written by the SimpleFIN sync (`saveHoldingSnapshot`), one row
 * per account, symbol and day, keyed by the symbol's per-user HMAC.
 */

import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import { fetchQuoteAtDate } from "@/lib/price-service";

/** How far a snapshot may sit from the row's date to lend it a price. */
export const SNAPSHOT_PRICE_MAX_DAYS = 7;
/** How far the share-change price may stray from the brokerage's own price. */
export const SHARE_CHANGE_PRICE_TOLERANCE = 0.15;
/** Snapshots older than this are pruned on write. */
export const SNAPSHOT_RETENTION_DAYS = 400;

export interface HoldingSnap {
  asOf: string;
  shares: number;
  marketValue: number | null;
}

export type ShareEstimateMethod = "share_change" | "snapshot_price" | "market_close";

export interface ShareEstimate {
  qty: number;
  method: ShareEstimateMethod;
  /** Price per share implied by the estimate. */
  price: number;
  /** Plain sentence for the recorded row's note. */
  note: string;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/** Value per share from a snapshot, or null when it carries none. */
export function snapshotPrice(s: HoldingSnap | null | undefined): number | null {
  if (!s || s.marketValue == null || !(s.shares > 0) || !(s.marketValue > 0)) return null;
  return s.marketValue / s.shares;
}

/**
 * Method 1, pure. `snaps` are one symbol's snapshots (any order).
 * `windowAmount(from, to)` returns the total absolute amount of the account's
 * same-direction rows dated in (from, to], this row included.
 */
export function shareChangeEstimate(args: {
  rowDate: string;
  amount: number;
  direction: "buy" | "sell";
  snaps: HoldingSnap[];
  windowAmount: (fromExclusive: string, toInclusive: string) => number;
}): ShareEstimate | null {
  const amount = Math.abs(args.amount);
  if (!(amount > 0)) return null;
  const sorted = [...args.snaps].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const before = [...sorted].reverse().find((s) => s.asOf < args.rowDate);
  if (!before) return null;
  // The position can change after the row's own date (settlement), so try the
  // first few snapshots on/after it.
  const afters = sorted.filter((s) => s.asOf >= args.rowDate).slice(0, 3);
  for (const after of afters) {
    const delta = after.shares - before.shares;
    if (args.direction === "buy" ? !(delta > 0) : !(delta < 0)) continue;
    const total = args.windowAmount(before.asOf, after.asOf);
    if (!(total >= amount)) continue;
    const qty = (Math.abs(delta) * amount) / total;
    if (!(qty > 0) || !Number.isFinite(qty)) continue;
    const price = amount / qty;
    const ref = snapshotPrice(after) ?? snapshotPrice(before);
    if (ref != null) {
      if (Math.abs(price - ref) / ref > SHARE_CHANGE_PRICE_TOLERANCE) continue;
    } else if (Math.abs(total - amount) > 0.005) {
      // No reference price and other rows share the change: too uncertain.
      continue;
    }
    return {
      qty: round6(qty),
      method: "share_change",
      price,
      note: `Shares from the change SimpleFIN reported between ${before.asOf} and ${after.asOf}.`,
    };
  }
  return null;
}

/** Method 2, pure: the brokerage's value per share from the nearest snapshot. */
export function snapshotPriceEstimate(args: {
  rowDate: string;
  amount: number;
  snaps: HoldingSnap[];
}): ShareEstimate | null {
  const amount = Math.abs(args.amount);
  if (!(amount > 0)) return null;
  let best: { snap: HoldingSnap; price: number; gap: number } | null = null;
  for (const s of args.snaps) {
    const price = snapshotPrice(s);
    if (price == null) continue;
    const gap = daysApart(s.asOf, args.rowDate);
    if (gap > SNAPSHOT_PRICE_MAX_DAYS) continue;
    if (!best || gap < best.gap) best = { snap: s, price, gap };
  }
  if (!best) return null;
  return {
    qty: round6(amount / best.price),
    method: "snapshot_price",
    price: best.price,
    note: `Estimated shares: amount / the value per share SimpleFIN reported on ${best.snap.asOf}.`,
  };
}

/** Method 3, pure: amount / a closing price. */
export function marketCloseEstimate(args: {
  rowDate: string;
  amount: number;
  close: number | null;
}): ShareEstimate | null {
  const amount = Math.abs(args.amount);
  if (!(amount > 0) || args.close == null || !(args.close > 0)) return null;
  return {
    qty: round6(amount / args.close),
    method: "market_close",
    price: args.close,
    note: `Estimated shares: amount / the closing price on ${args.rowDate}.`,
  };
}

// ─── DB side ────────────────────────────────────────────────────────────────

/**
 * Store one account's holdings for `asOf` (the sync's balance date). A second
 * sync the same day overwrites that day's rows; snapshots older than
 * SNAPSHOT_RETENTION_DAYS are pruned.
 */
export async function saveHoldingSnapshot(
  userId: string,
  dek: Buffer,
  accountId: number,
  asOf: string,
  holdings: Array<{ symbol: string; shares: number; marketValue: number | null }>,
): Promise<void> {
  if (holdings.length === 0) return;
  const rows = holdings.map((h) => ({
    userId,
    accountId,
    symbolLookup: nameLookup(dek, h.symbol),
    shares: h.shares,
    marketValue: h.marketValue,
    asOf,
  }));
  const t = schema.simplefinHoldingSnapshots;
  await db
    .insert(t)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        schema.simplefinHoldingSnapshots.userId,
        schema.simplefinHoldingSnapshots.accountId,
        schema.simplefinHoldingSnapshots.symbolLookup,
        schema.simplefinHoldingSnapshots.asOf,
      ],
      set: { shares: sql`excluded.shares`, marketValue: sql`excluded.market_value`, syncedAt: sql`now()` },
    });
  const cutoff = new Date(Date.parse(`${asOf}T00:00:00Z`) - SNAPSHOT_RETENTION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await db
    .delete(t)
    .where(and(eq(t.userId, userId), eq(t.accountId, accountId), sql`${t.asOf} < ${cutoff}`));
}

function shiftDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Work out the share count for an amount-only buy/sell, trying the three
 * methods in order. Returns null when none applies (the caller keeps its own
 * failure, with `explainNoEstimate` as the reason).
 */
export async function estimateTradeShares(args: {
  userId: string;
  /** The bank row's own account (the SimpleFIN-linked one). */
  bankAccountId: number;
  bankRowId: string;
  rowDate: string;
  /** The row's signed amount. */
  amount: number;
  direction: "buy" | "sell";
  /** The holding's per-user symbol HMAC, if it has a symbol. */
  symbolLookup: string | null;
  /** The holding's plain symbol, for a market close. */
  symbol: string | null;
  /** The holding's currency; a close in another currency is not used. */
  currency: string;
}): Promise<ShareEstimate | null> {
  const amount = Math.abs(args.amount);
  if (!(amount > 0)) return null;

  if (args.symbolLookup) {
    const t = schema.simplefinHoldingSnapshots;
    const snaps = (await db
      .select({ asOf: t.asOf, shares: t.shares, marketValue: t.marketValue })
      .from(t)
      .where(
        and(
          eq(t.userId, args.userId),
          eq(t.accountId, args.bankAccountId),
          eq(t.symbolLookup, args.symbolLookup),
          gte(t.asOf, shiftDays(args.rowDate, -60)),
          lte(t.asOf, shiftDays(args.rowDate, 60)),
        ),
      )) as HoldingSnap[];

    if (snaps.length > 0) {
      // Same-direction, live rows on the account, for splitting a share change.
      const b = schema.bankTransactions;
      const lo = shiftDays(args.rowDate, -60);
      const hi = shiftDays(args.rowDate, 60);
      const sibling = await db
        .select({ id: b.id, date: b.date, amount: b.amount })
        .from(b)
        .where(
          and(
            eq(b.userId, args.userId),
            eq(b.accountId, args.bankAccountId),
            gte(b.date, lo),
            lte(b.date, hi),
            sql`${b.ignoredAt} IS NULL`,
            args.direction === "buy" ? sql`${b.amount} > 0` : sql`${b.amount} < 0`,
            ne(b.id, args.bankRowId),
          ),
        );
      const windowAmount = (from: string, to: string) =>
        amount +
        sibling
          .filter((r) => r.date > from && r.date <= to)
          .reduce((s, r) => s + Math.abs(Number(r.amount)), 0);

      const byChange = shareChangeEstimate({
        rowDate: args.rowDate,
        amount,
        direction: args.direction,
        snaps,
        windowAmount,
      });
      if (byChange) return byChange;
      const bySnapPrice = snapshotPriceEstimate({ rowDate: args.rowDate, amount, snaps });
      if (bySnapPrice) return bySnapPrice;
    }
  }

  if (args.symbol) {
    try {
      const quote = await fetchQuoteAtDate(args.symbol, args.rowDate);
      if (quote && quote.currency?.toUpperCase() === args.currency.toUpperCase()) {
        return marketCloseEstimate({ rowDate: args.rowDate, amount, close: quote.price });
      }
    } catch {
      // A price-service failure is the same as no price: fall through.
    }
  }
  return null;
}

/** The reason shown when no method applied (GH #511 point 3). */
export function explainNoEstimate(symbol: string | null, rowDate: string): string {
  return symbol
    ? `This row has only an amount. SimpleFIN sent no holdings for ${symbol} near ${rowDate}, and no closing price in the holding's currency was found for that date, so the share count can't be worked out. Add a price or quantity to the rule, or record it by hand.`
    : "This row has only an amount and the holding has no symbol, so the share count can't be worked out. Add a price or quantity to the rule, or record it by hand.";
}
