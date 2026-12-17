/**
 * Client-safe (no database imports): the Transactions CSV export runs in the
 * browser. Split rows come from GET /api/transactions (`loadSplitSummaries`).
 */
import type { SplitSummaryRow } from "./split-summary";

/**
 * CSV export lines for one list row: an unsplit row as is; a split row as one
 * line per non-zero split (its category and amount, the rest from the parent),
 * plus a line under the parent's own category for any remainder of half a
 * cent or more. The lines add up to the transaction, and category totals in
 * the file match Reports (`transaction_category_flows`).
 */
export function splitExportLines<
  T extends { amount: number; categoryId?: number | null; categoryName?: string | null; splits?: SplitSummaryRow[] },
>(row: T): T[] {
  const splits = (row.splits ?? []).filter((s) => s.amount !== 0);
  if (splits.length === 0) return [row];
  const lines: T[] = splits.map((s) => ({ ...row, categoryId: s.categoryId, categoryName: s.categoryName, amount: s.amount }));
  const remainder = Math.round((row.amount - splits.reduce((sum, s) => sum + s.amount, 0)) * 100) / 100;
  if (Math.abs(remainder) >= 0.005) lines.push({ ...row, amount: remainder });
  return lines;
}
