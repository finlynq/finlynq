/**
 * Colour of a balance on the Accounts page (GH #499, #536). Pure.
 *
 * Liability balances are stored negative when owed, so a POSITIVE liability
 * balance is a credit in the user's favour (a refund or an overpayment) and
 * reads green like any other money you have. A balance that shows as zero
 * (at the currency's decimals) is neutral for assets and liabilities alike:
 * a paid-off card is neither owed (red) nor a credit (green).
 */
import { currencyDecimals, roundsToZero } from "@/lib/currency";

export const TONE_POSITIVE = "text-emerald-600";
export const TONE_NEGATIVE = "text-rose-600";
export const TONE_ZERO = "text-foreground";

export function balanceTone(amount: number, isLiability: boolean, currency?: string): string {
  if (roundsToZero(amount, currency ? currencyDecimals(currency) : 2)) return TONE_ZERO;
  if (isLiability) return amount > 0 ? TONE_POSITIVE : TONE_NEGATIVE;
  return amount > 0 ? TONE_POSITIVE : TONE_NEGATIVE;
}
