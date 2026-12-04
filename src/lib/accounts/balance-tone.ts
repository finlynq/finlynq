/**
 * Colour of a balance on the Accounts page (GH #499). Pure.
 *
 * Liability balances are stored negative when owed, so a POSITIVE liability
 * balance is a credit in the user's favour (a refund or an overpayment) and
 * reads green like any other money you have. Assets are unchanged: green at
 * zero or above, red below.
 */
export const TONE_POSITIVE = "text-emerald-600";
export const TONE_NEGATIVE = "text-rose-600";

export function balanceTone(amount: number, isLiability: boolean): string {
  if (isLiability) return amount > 0 ? TONE_POSITIVE : TONE_NEGATIVE;
  return amount >= 0 ? TONE_POSITIVE : TONE_NEGATIVE;
}
