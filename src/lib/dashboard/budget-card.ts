/**
 * The dashboard's Budgets card (2026-11-25).
 *
 * The card used to show the month's income minus spending under a "Budgets"
 * label, so it said "Over budget" even with no budget set, and never matched
 * the Budgets page. It now shows what the Budgets page and the phone widget
 * call left to spend: the month's planned spending minus what was spent, from
 * the same month model (`GET /api/budgets/month` → `loadBudgetMonth`).
 *
 * Its month is a calendar month: this month, or the one before it (the
 * default, like the other cards). Pure and client-safe.
 */
import { shiftMonth } from "@/lib/reports/category-detail";
import type { SpendMonthMode } from "@/lib/dashboard/spend-month";

export interface BudgetCardSummary {
  plannedSpending: number;
  spent: number;
}

/** "YYYY-MM" the card shows for its choice. */
export function budgetCardMonth(currentMonth: string, mode: SpendMonthMode): string {
  return mode === "current" ? currentMonth : shiftMonth(currentMonth, -1);
}

/** The card's words, so a translated UI can pass its own (English by default). */
export interface BudgetCardWords {
  loading: string;
  failed: string;
  noBudget: string;
  leftToSpend: string;
  overBudget: string;
  leftOver: string;
  overspent: string;
  /** "{word} · {planned} budgeted" */
  budgeted: (word: string, planned: string) => string;
}

export const BUDGET_CARD_WORDS_EN: BudgetCardWords = {
  loading: "Loading…",
  failed: "Couldn't load your budget",
  noBudget: "No spending budget set",
  leftToSpend: "Left to spend",
  overBudget: "Over budget",
  leftOver: "Left over",
  overspent: "Overspent",
  budgeted: (word, planned) => `${word} · ${planned} budgeted`,
};

/**
 * The card's figure and subtitle. `summary` undefined = still loading, null =
 * the request failed.
 */
export function budgetCardView(
  summary: BudgetCardSummary | null | undefined,
  showingCurrent: boolean,
  fmt: (n: number) => string,
  words: BudgetCardWords = BUDGET_CARD_WORDS_EN,
): { value: number; sub: string } {
  if (summary === undefined) return { value: 0, sub: words.loading };
  if (summary === null) return { value: 0, sub: words.failed };
  const planned = summary.plannedSpending;
  if (planned <= 0.005) return { value: 0, sub: words.noBudget };
  const left = Math.round((planned - summary.spent) * 100) / 100;
  const word = showingCurrent
    ? left >= 0 ? words.leftToSpend : words.overBudget
    : left >= 0 ? words.leftOver : words.overspent;
  return { value: left, sub: words.budgeted(word, fmt(planned)) };
}
