/**
 * Payment due day of a card or credit line (GH #510).
 *
 * One optional day of the month per liability account
 * (`accounts.payment_due_day`, 1-31), typed in by the user. The next due date
 * is worked out when shown, never stored: a month shorter than the day uses its
 * last day (a 31 is Feb 28/29, Apr 30...). Pure and browser-safe.
 */

import { intlTag } from "../i18n/format-locale";

/** Due within this many days (today included) reads as "soon". */
export const PAYMENT_DUE_SOON_DAYS = 7;

export type PaymentDue = {
  /** ISO date (YYYY-MM-DD) of the next due date, today or later. */
  date: string;
  /** Whole days from today; 0 = due today. */
  days: number;
  soon: boolean;
};

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function iso(year: number, monthIndex: number, day: number): string {
  return new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
}

/** True for a whole number from 1 to 31. */
export function isPaymentDueDay(day: unknown): day is number {
  return typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 31;
}

/**
 * The next due date on or after `today` (an ISO date, the user's local day),
 * or null when no due day is set (or the account is not a liability).
 */
export function nextPaymentDue(
  account: { type: string; paymentDueDay?: number | null },
  today: string,
): PaymentDue | null {
  const day = account.paymentDueDay;
  if (account.type !== "L" || !isPaymentDueDay(day)) return null;
  const [y, m, d] = today.split("-").map(Number);
  if (!y || !m || !d) return null;
  let year = y;
  let month = m - 1;
  let dueDay = Math.min(day, daysInMonth(year, month));
  if (dueDay < d) {
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
    dueDay = Math.min(day, daysInMonth(year, month));
  }
  const date = iso(year, month, dueDay);
  const days = Math.round((Date.UTC(year, month, dueDay) - Date.UTC(y, m - 1, d)) / 86_400_000);
  return { date, days, soon: days < PAYMENT_DUE_SOON_DAYS };
}

/** "Due today", "Due tomorrow", "Due in 3 days" when soon, else "Due Jan 14". */
export function paymentDueLabel(due: PaymentDue): string {
  if (due.days === 0) return "Due today";
  if (due.days === 1) return "Due tomorrow";
  if (due.soon) return `Due in ${due.days} days`;
  const short = new Date(`${due.date}T00:00:00Z`).toLocaleDateString(intlTag(null), {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `Due ${short}`;
}

/** Reads the form field: empty = not set, otherwise a day from 1 to 31. */
export function parsePaymentDueDay(text: string): { value: number | null } | { error: string } {
  const raw = text.trim();
  if (raw === "") return { value: null };
  const n = Number(raw);
  if (!isPaymentDueDay(n)) return { error: "Enter a day of the month from 1 to 31, or leave it empty." };
  return { value: n };
}
