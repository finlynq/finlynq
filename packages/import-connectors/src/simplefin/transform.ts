// SimpleFIN → RawTransaction transform (pure, dependency-free).
//
// SimpleFIN Protocol: https://www.simplefin.org/protocol.html
// The `/accounts` endpoint returns one object per linked account, each with a
// nested `transactions[]` array. This transform flattens those into Finlynq
// RawTransaction rows, grouped by account so the orchestrator can resolve /
// create the matching Finlynq account before writing to the bank ledger.
//
// Sign convention matches Finlynq: SimpleFIN outflows are NEGATIVE amounts.
// Payee is kept PLAINTEXT — `import_hash` (generateImportHash) is computed over
// the plaintext payee downstream; encryption happens at the ledger write.

import { type RawTransaction, isReasonableAmount } from "../types";

/** A single posting inside a SimpleFIN account. Amounts are decimal STRINGS. */
export interface SimpleFinTransaction {
  id: string;
  /** Epoch seconds — when the transaction posted. */
  posted: number;
  /** Signed decimal string, e.g. "-33.90". Outflow negative. */
  amount: string | number;
  description?: string;
  payee?: string;
  memo?: string;
  /** True while the transaction is still pending (not yet posted). */
  pending?: boolean;
  /** Epoch seconds — when the purchase happened (may precede `posted`). */
  transacted_at?: number;
  /** Merchant Category Code (ISO 18245), e.g. "5812" (restaurants). */
  mcc?: string;
}

export interface SimpleFinOrg {
  name?: string;
  domain?: string;
}

export interface SimpleFinAccount {
  org?: SimpleFinOrg;
  id: string;
  name: string;
  /** ISO 4217 code for banks (e.g. "USD"); may be a URL for non-fiat. */
  currency: string;
  /** Signed decimal string. */
  balance?: string;
  "available-balance"?: string;
  /** Epoch seconds. */
  "balance-date"?: number;
  transactions?: SimpleFinTransaction[];
  /** SimpleFIN Bridge extension: positions on an investment account (GH #511). */
  holdings?: SimpleFinHolding[];
}

/**
 * One SimpleFIN Bridge holding record. Every field is optional and loosely
 * typed: brokerages differ, and a 401k feed can send one record per lot or
 * source (employee vs employer) for the same symbol. `cost_basis` is sometimes
 * the whole position's cost, not per share, so it is not read.
 */
export interface SimpleFinHolding {
  id?: string;
  symbol?: string | null;
  description?: string | null;
  currency?: string | null;
  shares?: string | number | null;
  market_value?: string | number | null;
  cost_basis?: string | number | null;
  purchase_price?: string | number | null;
}

/** Holdings summed per symbol for one account (GH #511). */
export interface SimplefinHoldingRow {
  /** Upper-cased, trimmed symbol. */
  symbol: string;
  /** Total shares across every record for the symbol. */
  shares: number;
  /** Total market value across the records, or null when any record lacks one. */
  marketValue: number | null;
}

export interface SimpleFinAccountsResponse {
  errors?: string[];
  accounts: SimpleFinAccount[];
}

/**
 * A transaction detected as PENDING (not-yet-posted) — surfaced separately so
 * callers can snapshot it (report / notification) rather than import it. These
 * are volatile: a hold clears and is re-sent as a distinct posted transaction.
 */
export interface SimplefinPendingRow {
  /** SimpleFIN transaction id. */
  fitId: string;
  /** YYYY-MM-DD (posted/transacted), or "" when the feed gives no usable date. */
  date: string;
  /** Signed amount (outflow negative). */
  amount: number;
  currency: string;
  /** Clean merchant (payee ?? description). */
  payee: string;
  /** Raw description (carries the "Pending" status marker). */
  description: string;
}

/** One SimpleFIN account plus its transformed Finlynq rows. */
export interface SimplefinAccountRows {
  /** SimpleFIN account id — stable identity key for the persisted mapping. */
  externalId: string;
  /** SimpleFIN account display name (becomes the Finlynq account name on create). */
  name: string;
  /** ISO currency (normalized; falls back to `defaultCurrency`). */
  currency: string;
  /** Latest reported balance, or null when absent/unparseable. */
  balance: number | null;
  /** YYYY-MM-DD of the balance, or null. */
  balanceDate: string | null;
  /** Posted transactions to import. */
  rows: RawTransaction[];
  /** Pending transactions (excluded from `rows`) — for the snapshot table. */
  pending: SimplefinPendingRow[];
  /** Holdings per symbol (GH #511); empty when the feed sends none. */
  holdings: SimplefinHoldingRow[];
}

export interface SimplefinTransformResult {
  accounts: SimplefinAccountRows[];
  /** Count of `pending: true` rows skipped across all accounts. */
  skippedPending: number;
  /** Provider-reported errors + per-row rejections (bad amount / date). */
  errors: string[];
  /** The provider-reported subset of `errors` (SimpleFIN's own messages, e.g.
   *  a bank connection that needs attention), so callers can tell them apart
   *  from rows this transform rejected. */
  providerErrors: string[];
}

export interface SimplefinTransformOptions {
  /** Currency to use when a SimpleFIN account's currency isn't a plain ISO code. */
  defaultCurrency?: string;
  /** Include `pending: true` rows. Default false (skip them). */
  includePending?: boolean;
}

/** Epoch seconds → "YYYY-MM-DD" (UTC). Empty string on a non-finite input. */
function toFiniteNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * GH #511: sum a SimpleFIN account's holding records per symbol. Records with
 * no symbol or no usable share count are skipped. Symbols are compared
 * upper-cased and trimmed.
 */
export function sumHoldingsBySymbol(holdings: SimpleFinHolding[] | undefined | null): SimplefinHoldingRow[] {
  if (!Array.isArray(holdings)) return [];
  const bySymbol = new Map<string, SimplefinHoldingRow>();
  for (const h of holdings) {
    const symbol = typeof h?.symbol === "string" ? h.symbol.trim().toUpperCase() : "";
    const shares = toFiniteNumber(h?.shares);
    if (!symbol || shares == null) continue;
    const mv = toFiniteNumber(h?.market_value);
    const cur = bySymbol.get(symbol);
    if (cur) {
      cur.shares += shares;
      cur.marketValue = cur.marketValue == null || mv == null ? null : cur.marketValue + mv;
    } else {
      bySymbol.set(symbol, { symbol, shares, marketValue: mv });
    }
  }
  return [...bySymbol.values()];
}

export function epochToISODate(epochSeconds: number): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds <= 0) return "";
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10);
}

/** A SimpleFIN `currency` is either an ISO 4217 code or a URL (non-fiat). */
function normalizeCurrency(raw: string | undefined, fallback: string): string {
  if (raw && /^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
  return fallback;
}

/**
 * The protocol says `errors` holds strings, but this list ends up rendered on
 * a page, so a non-string entry is reduced to text here rather than trusted.
 */
function providerErrorText(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const msg = o.msg ?? o.message;
    if (typeof msg === "string") return msg.trim();
  }
  if (raw == null) return "";
  try {
    return JSON.stringify(raw);
  } catch {
    return String(raw);
  }
}

function parseAmount(raw: string | number): number {
  const n = typeof raw === "number" ? raw : parseFloat(raw);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/**
 * GH #464 — a merchant category code as stored: exactly four digits, with
 * `0000` (what some banks send for "none", e.g. on card payments) treated as
 * none. COPY of `normalizeMerchantCategoryCode` in
 * pf-app/src/lib/transactions/merchant-category-code.ts — this package is
 * zero-dependency and can't import it. Keep the two in sync.
 */
export function normalizeMerchantCategoryCode(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!/^\d{4}$/.test(s)) return null;
  if (s === "0000") return null;
  return s;
}

/**
 * True when a transaction is pending / not-yet-posted.
 *
 * The SimpleFIN standard puts this in the `pending` boolean — but some
 * aggregators (notably RBC via MX) NEVER set that field and instead encode the
 * status as a word in the `description`: `"<MERCHANT> Pending <category> …"` for
 * a hold vs `"<MERCHANT> Approved <category> …"` once it posts. A gas-station
 * auth ("PETRO-CANADA 35197 Pending …", -$250) that later clears is dropped by
 * the bank and re-sent as the real "Approved" charge (a distinct id/amount), so
 * skipping the "Pending" row keeps the ledger clean while the posted charge
 * still imports normally. We therefore treat a standalone "Pending" status token
 * in the description as pending too. (A posted transaction's description carries
 * "Approved", never "Pending", so this doesn't drop real rows.)
 */
export function isPendingTransaction(tx: SimpleFinTransaction): boolean {
  if (tx.pending === true) return true;
  return /\bpending\b/i.test(tx.description ?? "");
}

/**
 * Flatten a SimpleFIN `/accounts` response into per-account RawTransaction[].
 * Pending rows are skipped by default; malformed rows (bad amount/date) are
 * dropped and reported in `errors` rather than throwing.
 */
export function simplefinToRawTransactions(
  resp: SimpleFinAccountsResponse,
  opts: SimplefinTransformOptions = {},
): SimplefinTransformResult {
  const defaultCurrency = opts.defaultCurrency ?? "USD";
  const includePending = opts.includePending ?? false;
  const providerErrors: string[] = (resp.errors ?? [])
    .map(providerErrorText)
    .filter((e) => e !== "");
  const errors: string[] = [...providerErrors];
  let skippedPending = 0;

  const accounts: SimplefinAccountRows[] = [];

  for (const acct of resp.accounts ?? []) {
    const currency = normalizeCurrency(acct.currency, defaultCurrency);
    const name = (acct.name || acct.org?.name || acct.id || "Account").trim();
    const rows: RawTransaction[] = [];
    const pending: SimplefinPendingRow[] = [];

    for (const tx of acct.transactions ?? []) {
      if (isPendingTransaction(tx) && !includePending) {
        skippedPending += 1;
        const pAmount = parseAmount(tx.amount);
        if (isReasonableAmount(pAmount)) {
          pending.push({
            fitId: tx.id,
            date: epochToISODate(tx.posted || tx.transacted_at || 0),
            amount: pAmount,
            currency,
            payee: (tx.payee || tx.description || "").trim(),
            description: (tx.description || "").trim(),
          });
        }
        continue;
      }
      const amount = parseAmount(tx.amount);
      if (!isReasonableAmount(amount)) {
        errors.push(
          `Account "${name}" tx ${tx.id}: amount out of range (${String(tx.amount)})`,
        );
        continue;
      }
      const date = epochToISODate(tx.posted || tx.transacted_at || 0);
      if (!date) {
        errors.push(`Account "${name}" tx ${tx.id}: missing/invalid posted date`);
        continue;
      }
      const payee = (tx.payee || tx.description || "").trim();
      const memo = (tx.memo || "").trim();
      const note = memo && memo !== payee ? memo : undefined;
      // GH #464 — the merchant category code goes in its own field (stored in
      // `merchant_category_code`), not a `mcc:<code>` tag. Rules still match
      // `tags contains mcc:5812` through a virtual tag (auto-categorize.ts).
      const merchantCategoryCode = normalizeMerchantCategoryCode(tx.mcc);

      rows.push({
        date,
        account: name,
        amount,
        payee,
        currency,
        note,
        fitId: tx.id,
        ...(merchantCategoryCode ? { merchantCategoryCode } : {}),
      });
    }

    const balance =
      acct.balance != null && Number.isFinite(parseFloat(acct.balance))
        ? Math.round(parseFloat(acct.balance) * 100) / 100
        : null;
    const balanceDate = acct["balance-date"]
      ? epochToISODate(acct["balance-date"]) || null
      : null;

    accounts.push({
      externalId: acct.id,
      name,
      currency,
      balance,
      balanceDate,
      rows,
      pending,
      holdings: sumHoldingsBySymbol(acct.holdings),
    });
  }

  return { accounts, skippedPending, errors, providerErrors };
}
