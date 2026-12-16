/**
 * GH #524 — finding transactions by amount.
 *
 * People remember a charge as "42.50", not as "-42.50 in the account's
 * currency". So an amount someone types matches the SIZE of the amount, in or
 * out (+42.50 and -42.50), unless they type the minus themselves. Amounts are
 * stored as double precision, so "equal" means within half a cent. Both the
 * account amount and the entered amount (what the Amount column shows for a
 * foreign-currency row) count.
 *
 * Used by the Transactions search box (search-match.ts) and the Amount
 * column's "=" filter (queries.ts, the same rule in SQL). Pure; browser-safe.
 */

/** Half a cent: the widest gap that still reads as the same amount. */
export const AMOUNT_MATCH_TOLERANCE = 0.005;

const AMOUNT_TEXT = /^(-)?\s*[$€£¥]?\s*(-)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/;

/**
 * The amount a search text spells, or null if it isn't one. Accepts "42.50",
 * "42.5", "$42.50", "-42.50", "-$42.50", "1,234.56", "1234". Thousands
 * separators must be in the right places ("1,23" is not an amount).
 */
export function parseSearchAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = AMOUNT_TEXT.exec(text.trim());
  if (!m) return null;
  if (m[1] && m[2]) return null; // "--42"
  const whole = m[3].replace(/,/g, "");
  const n = Number(m[4] != null ? `${whole}.${m[4]}` : whole);
  if (!Number.isFinite(n)) return null;
  return m[1] || m[2] ? -n : n;
}

/** Does a stored amount match a typed one (size only, unless `target` is negative)? */
export function amountMatches(value: number | null | undefined, target: number): boolean {
  if (value == null || !Number.isFinite(value)) return false;
  const gap = target < 0 ? Math.abs(value - target) : Math.abs(Math.abs(value) - target);
  return gap < AMOUNT_MATCH_TOLERANCE;
}

/** The account amount or the entered amount matches. */
export function rowAmountMatches(
  row: { amount?: number | null; enteredAmount?: number | null },
  target: number,
): boolean {
  return amountMatches(row.amount, target) || amountMatches(row.enteredAmount, target);
}
