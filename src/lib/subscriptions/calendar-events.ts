/**
 * Pure builders for the Subscriptions page — the list-view summary, the
 * "detected from your transactions" suggestions and the calendar-view events
 * all come from here, so the two views cannot disagree about what is due when.
 *
 * Client-safe (no db / server imports). Mirrored by mobile
 * mobile/src/lib/subscriptions.ts — keep the two in sync.
 */

import {
  frequencyOrMonthly,
  monthlyEquivalent,
  occurrencesBetween,
  rollForwardNextDate,
  type SubscriptionFrequency,
} from "./schedule";

/** GET /api/subscriptions row (the fields these builders read). */
export interface SubscriptionRow {
  id: number;
  name: string | null;
  amount: number;
  currency: string;
  frequency: string;
  nextDate: string | null;
  status: string;
  /** Feedback #36: "income" = money in; anything else (or missing) is a bill. */
  type?: string | null;
  /** Current-rate conversion of `amount` into `displayCurrency` (FINLYNQ-123). */
  displayAmount?: number;
}

export type SubscriptionType = "bill" | "income";
export const SUBSCRIPTION_TYPES: readonly SubscriptionType[] = ["bill", "income"];

/** Feedback #36: an income row is money in; every other row (and old rows without a type) is a bill. */
export function subscriptionType(s: { type?: string | null }): SubscriptionType {
  return s.type === "income" ? "income" : "bill";
}

/** The type to record for a detected recurring series (money in = income). */
export function detectedType(r: { avgAmount: number }): SubscriptionType {
  return r.avgAmount > 0 ? "income" : "bill";
}

/** GET /api/recurring `recurring[]` row. */
export interface RecurringRow {
  payee: string;
  /** Signed: negative = money out (bill), positive = money in (income). */
  avgAmount: number;
  currency: string;
  avgAmountDisplay?: number;
  frequency: string;
  count: number;
  lastDate: string;
  nextDate: string;
  accountId: number;
  categoryId: number | null;
}

export interface ScheduleEvent {
  date: string;
  name: string;
  /** NATIVE amount (always positive), shown per row in `currency`. */
  amount: number;
  currency: string;
  /** The same amount in the display currency — totals only. */
  displayAmount: number;
  type: "bill" | "income";
  source: "subscription" | "detected";
  frequency: SubscriptionFrequency;
  /** Set for `source: "subscription"`. */
  subscriptionId?: number;
  /** Set for `source: "detected"`, so the UI can offer "Track". */
  detected?: RecurringRow;
}

const nameKey = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * A detected payee is "already tracked" when ANY subscription (whatever its
 * status) carries the same name. A cancelled subscription is a decision the
 * user already made — re-suggesting it is noise.
 */
export function isTrackedPayee(payee: string, subs: SubscriptionRow[]): boolean {
  const k = nameKey(payee);
  return !!k && subs.some((s) => nameKey(s.name) === k);
}

/** Recurring EXPENSES the user isn't tracking yet, biggest monthly cost first. */
export function detectedSuggestions(recurring: RecurringRow[], subs: SubscriptionRow[]): RecurringRow[] {
  return recurring
    .filter((r) => r.avgAmount < 0 && !isTrackedPayee(r.payee, subs))
    .sort(
      (a, b) =>
        monthlyEquivalent(Math.abs(b.avgAmountDisplay ?? b.avgAmount), b.frequency) -
        monthlyEquivalent(Math.abs(a.avgAmountDisplay ?? a.avgAmount), a.frequency),
    );
}

/** Display-currency amount of one billing period (native when no conversion was served). */
export function subDisplayAmount(s: SubscriptionRow): number {
  return s.displayAmount ?? s.amount;
}

/** Effective next payment date: a passed date on an active row is rolled forward. */
export function effectiveNextDate(s: SubscriptionRow, today: string): string | null {
  if (s.status !== "active") return s.nextDate;
  return rollForwardNextDate(s.nextDate, s.frequency, today);
}

export interface SubscriptionTotals {
  /** Active BILLS, monthly-equivalent, display currency. Income is never a cost. */
  monthly: number;
  annual: number;
  /** Active rows of either type. */
  activeCount: number;
  /** Bill payments falling in [today, today + horizonDays], display currency. */
  dueSoonAmount: number;
  dueSoonCount: number;
  /** Feedback #36: active income, monthly-equivalent, display currency. */
  incomeMonthly: number;
}

export function subscriptionTotals(
  subs: SubscriptionRow[],
  today: string,
  dueSoonEnd: string,
): SubscriptionTotals {
  const active = subs.filter((s) => s.status === "active");
  const bills = active.filter((s) => subscriptionType(s) === "bill");
  const monthlyOf = (rows: SubscriptionRow[]) =>
    rows.reduce((sum, s) => sum + monthlyEquivalent(Math.abs(subDisplayAmount(s)), s.frequency), 0);
  const monthly = monthlyOf(bills);
  const incomeMonthly = monthlyOf(active.filter((s) => subscriptionType(s) === "income"));
  let dueSoonAmount = 0;
  let dueSoonCount = 0;
  for (const s of bills) {
    if (!s.nextDate) continue;
    const n = occurrencesBetween(s.nextDate, s.frequency, today, dueSoonEnd).length;
    dueSoonAmount += n * Math.abs(subDisplayAmount(s));
    dueSoonCount += n;
  }
  return { monthly, annual: monthly * 12, activeCount: active.length, dueSoonAmount, dueSoonCount, incomeMonthly };
}

/**
 * Every expected payment in [start, end]: active subscriptions (bills and, since
 * feedback #36, income) plus detected recurring series that aren't tracked
 * (bills AND income), sorted by date then name.
 */
export function buildScheduleEvents(
  subs: SubscriptionRow[],
  recurring: RecurringRow[],
  start: string,
  end: string,
): ScheduleEvent[] {
  const events: ScheduleEvent[] = [];

  for (const s of subs) {
    if (s.status !== "active" || !s.nextDate) continue;
    const frequency = frequencyOrMonthly(s.frequency);
    for (const date of occurrencesBetween(s.nextDate, frequency, start, end)) {
      events.push({
        date,
        name: s.name ?? "Subscription",
        amount: Math.abs(s.amount),
        currency: s.currency,
        displayAmount: Math.abs(subDisplayAmount(s)),
        type: subscriptionType(s),
        source: "subscription",
        frequency,
        subscriptionId: s.id,
      });
    }
  }

  for (const r of recurring) {
    if (isTrackedPayee(r.payee, subs)) continue;
    const frequency = frequencyOrMonthly(r.frequency);
    for (const date of occurrencesBetween(r.nextDate, frequency, start, end)) {
      events.push({
        date,
        name: r.payee,
        amount: Math.abs(r.avgAmount),
        currency: r.currency,
        displayAmount: Math.abs(r.avgAmountDisplay ?? r.avgAmount),
        type: detectedType(r),
        source: "detected",
        frequency,
        detected: r,
      });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
