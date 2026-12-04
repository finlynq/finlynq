/**
 * Count and total of an account's pending charges (GH #497). Pure.
 *
 * Totals are per currency and never added across currencies; one account's
 * pending charges are normally all in its own currency, so there is one total.
 */
import { round2 } from "@/lib/utils/number";

export type PendingTotal = { currency: string; total: number };

export function pendingSummary(
  rows: ReadonlyArray<{ amount: number; currency: string }>
): { count: number; totals: PendingTotal[] } {
  const byCurrency = new Map<string, number>();
  for (const r of rows) {
    if (!Number.isFinite(r.amount)) continue;
    const ccy = (r.currency || "").toUpperCase();
    byCurrency.set(ccy, (byCurrency.get(ccy) ?? 0) + r.amount);
  }
  return {
    count: rows.length,
    totals: [...byCurrency].map(([currency, total]) => ({ currency, total: round2(total) })),
  };
}

/**
 * The balance once every pending charge posts, or null when it can't be
 * stated: no balance, or pending charges in another currency than the account.
 */
export function balanceAfterPending(
  balance: number | null | undefined,
  accountCurrency: string | null | undefined,
  totals: ReadonlyArray<PendingTotal>
): number | null {
  if (balance == null || !Number.isFinite(balance) || !accountCurrency) return null;
  if (totals.length !== 1) return null;
  if (totals[0].currency !== accountCurrency.toUpperCase()) return null;
  return round2(balance + totals[0].total);
}
