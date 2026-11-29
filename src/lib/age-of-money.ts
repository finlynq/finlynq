import { db, schema } from "@/db";
import { eq, and, gte, inArray } from "drizzle-orm";
import { getDisplayCurrency, getRateMap } from "@/lib/fx-service";
import { convertReportingSlice } from "@/lib/fx/reporting-amount";
import { todayISO } from "@/lib/utils/date";

const { categories } = schema;
/** Category-level money flows: split rows count under their own category. */
const flows = schema.transactionCategoryFlows;

export type AgeEntry = { date: string; ageInDays: number };
export type AgeOfMoney = { ageInDays: number; trend: number; history: AgeEntry[] };

/** One income or expense flow, already in the display currency (signed as stored). */
export type AgeFlow = { date: string; type: "I" | "E"; amount: number };

/** How far back money is traced. Bounds the work for long histories (GH #475). */
export const AGE_OF_MONEY_WINDOW_MONTHS = 24;
/** Expenses averaged for the headline figure. */
const LAST_N = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

function shiftDays(iso: string, days: number): string {
  return new Date((dayNumber(iso) + days) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Age of Money, first in first out (GH #475). Pure.
 *
 * Every flow is walked in date order: money coming in (income, and refunds on
 * spending categories) joins a pool, and every expense spends the OLDEST money
 * still in the pool. An expense's age is the amount-weighted number of days
 * between when that money came in and when it was spent. The headline figure
 * is the average age of the last 10 expenses; the trend compares it with the
 * same average as it stood 30 days ago.
 *
 * The old version matched only the last 10 expenses against ALL income ever
 * received, so nothing in between used income up and the figure came out as
 * roughly "days since the first paycheck", growing every day.
 *
 * - Same-day money in is spendable that day (it is counted before expenses).
 * - A negative income row (a reversal) takes money out of the pool without
 *   being an expense.
 * - Spending with no money left in the pool is not counted.
 */
export function computeAgeOfMoney(flowsIn: readonly AgeFlow[], today: string): AgeOfMoney {
  const isInflow = (f: AgeFlow) => f.amount > 0;
  const sorted = flowsIn
    .filter((f) => Number.isFinite(f.amount) && f.amount !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(f.date))
    .map((f, i) => ({ ...f, i }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : isInflow(a) !== isInflow(b) ? (isInflow(a) ? -1 : 1) : a.i - b.i));

  const pool: Array<{ day: number; remaining: number }> = [];
  let head = 0;
  const history: AgeEntry[] = [];

  /** Take `amount` out of the pool, oldest first; returns the weighted days and how much was found. */
  const spend = (amount: number, day: number) => {
    let left = amount;
    let weighted = 0;
    let matched = 0;
    while (left > 1e-9 && head < pool.length) {
      const lot = pool[head];
      const take = Math.min(lot.remaining, left);
      weighted += Math.max(0, day - lot.day) * take;
      matched += take;
      lot.remaining -= take;
      left -= take;
      if (lot.remaining <= 1e-9) head++;
    }
    return { weighted, matched };
  };

  for (const f of sorted) {
    const day = dayNumber(f.date);
    if (f.amount > 0) {
      pool.push({ day, remaining: f.amount });
    } else if (f.type === "E") {
      const { weighted, matched } = spend(-f.amount, day);
      if (matched > 0) history.push({ date: f.date, ageInDays: Math.round(weighted / matched) });
    } else {
      spend(-f.amount, day); // income reversal: money leaves, not an expense
    }
  }

  const average = (entries: AgeEntry[]) =>
    entries.length ? Math.round(entries.reduce((s, h) => s + h.ageInDays, 0) / entries.length) : 0;
  const recent = history.filter((h) => h.date <= today).slice(-LAST_N);
  if (recent.length === 0) return { ageInDays: 0, trend: 0, history: [] };
  const ageInDays = average(recent);
  const monthAgo = shiftDays(today, -30);
  const earlier = history.filter((h) => h.date <= monthAgo).slice(-LAST_N);
  const trend = earlier.length ? ageInDays - average(earlier) : 0;
  return { ageInDays, trend, history: recent };
}

/** First day of the window: the same day AGE_OF_MONEY_WINDOW_MONTHS months back. */
export function ageOfMoneyWindowStart(today: string, months = AGE_OF_MONEY_WINDOW_MONTHS): string {
  const [y, m, d] = today.split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const yy = Math.floor(total / 12);
  const mm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
}

/**
 * Age of Money for a user, in days (Budgets page, Financial Health score).
 * One query over the last 24 months of income and expense flows, each
 * converted to the display currency (stored reporting amount, else today's
 * rate), then the pure FIFO walk above.
 */
export async function calculateAgeOfMoney(userId: string): Promise<AgeOfMoney> {
  const today = todayISO();
  const rows = await db
    .select({
      date: flows.date,
      type: categories.type,
      currency: flows.currency,
      amount: flows.amount,
      reportingCurrency: flows.reportingCurrency,
      reportingAmount: flows.reportingAmount,
    })
    .from(flows)
    .innerJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        inArray(categories.type, ["I", "E"]),
        gte(flows.date, ageOfMoneyWindowStart(today)),
      ),
    )
    .all();
  if (rows.length === 0) return { ageInDays: 0, trend: 0, history: [] };

  const displayCurrency = await getDisplayCurrency(userId);
  const rateMap = await getRateMap(displayCurrency, userId);
  const flowsIn: AgeFlow[] = rows.map((r) => ({
    date: r.date,
    type: r.type === "I" ? "I" : "E",
    amount: convertReportingSlice(
      {
        currency: r.currency,
        reportingCurrency: r.reportingCurrency,
        totalAmount: r.amount == null ? null : Number(r.amount),
        totalReporting: r.reportingAmount == null ? null : Number(r.reportingAmount),
      },
      displayCurrency,
      rateMap,
    ),
  }));
  return computeAgeOfMoney(flowsIn, today);
}
