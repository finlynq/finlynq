/**
 * Merge per-currency flow slices into one display-currency total per key
 * (GH #518).
 *
 * A flow query that totals money by category (or period + category) must
 * GROUP BY the row currency and `reporting_currency` as well, and SUM both
 * `amount` and `reporting_amount`. Each such slice is converted with
 * `convertReportingSlice` (the stored historical `reporting_amount` when it is
 * already in the display currency, else today's rate) and the slices that share
 * a key are added up here. Summing `amount` across currencies under one label
 * is the bug this exists to prevent.
 */
import { convertReportingSlice } from "@/lib/fx/reporting-amount";

export type FlowSlice = {
  currency: string | null;
  reporting_currency: string | null;
  /** SUM(amount) for the slice, in `currency`. pg may hand numbers back as strings. */
  total_amount: number | string | null;
  /** SUM(reporting_amount), or null when any row in the slice has none. */
  total_reporting: number | string | null;
  count?: number | string | null;
};

export type MergedFlow<T> = {
  /** The first slice seen for this key, for its non-money columns. */
  row: T;
  /** Display-currency total, unrounded. */
  total: number;
  count: number;
};

const num = (v: number | string | null | undefined): number | null =>
  v == null ? null : Number(v);

export function mergeFlowSlices<T extends FlowSlice>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  displayCurrency: string,
  rateMap: Map<string, number>,
): MergedFlow<T>[] {
  const merged = new Map<string, MergedFlow<T>>();
  for (const row of rows) {
    const value = convertReportingSlice(
      {
        currency: row.currency,
        reportingCurrency: row.reporting_currency,
        totalAmount: num(row.total_amount),
        totalReporting: num(row.total_reporting),
      },
      displayCurrency,
      rateMap,
    );
    const key = keyOf(row);
    const count = num(row.count) ?? 0;
    const existing = merged.get(key);
    if (existing) {
      existing.total += value;
      existing.count += count;
    } else {
      merged.set(key, { row, total: value, count });
    }
  }
  return [...merged.values()];
}
