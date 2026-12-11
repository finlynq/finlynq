/**
 * How far back the "Bank balance check" banner looks.
 *
 * A day whose computed balance disagrees with the bank's reported balance is
 * worth chasing while it is recent. Past six months the statement is settled
 * history the user is unlikely to fix, so the banner stops listing it.
 *
 * Display rule only: the mismatch is still computed and still returned by the
 * API and MCP. Pure and browser-safe.
 */

export const BALANCE_WARNING_MONTHS = 6;

/** The earliest date (YYYY-MM-DD) the banner still shows, given today's date. */
export function balanceWarningCutoff(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  // Day clamps to the target month's length (Aug 31 → Feb 28/29).
  const target = new Date(Date.UTC(y, m - 1 - BALANCE_WARNING_MONTHS, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/** Drop warnings dated before the six-month cutoff. */
export function recentBalanceWarnings<T extends { date: string }>(
  warnings: T[],
  today: string,
): T[] {
  const cutoff = balanceWarningCutoff(today);
  return warnings.filter((w) => w.date >= cutoff);
}
