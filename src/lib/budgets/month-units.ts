/**
 * The month's spending budgets as the units a person actually budgets: a
 * category line, a category group budgeted as one line, or an attribute value
 * budgeted as one line (plan/budget-attribute-rollups.md). Pure.
 *
 * Every reader that compares spending against a budget (notifications, the
 * Action Center, the weekly recap, AI chat, the financial health score) reads
 * these from the month model (`loadBudgetMonth`), never the raw `budgets`
 * rows: those know nothing about group or value lines, rollover, or which
 * accounts count (GH #509 phase 1).
 */
import type { BudgetLine, BudgetMonth } from "./month";

export interface SpendingUnit {
  key: string;
  name: string;
  /** This month's budget. */
  budgeted: number;
  /** Carried in from earlier months (rollover lines), else 0. */
  carriedIn: number;
  /** What there is to spend: budgeted + carried in. */
  available: number;
  spent: number;
  left: number;
  status: BudgetLine["status"];
  /** spent / available as a whole percent; null when nothing is available. */
  pctUsed: number | null;
}

type UnitLike = Pick<BudgetLine, "name" | "budgeted" | "carriedIn" | "left" | "actual" | "status"> & { key: string };

function toUnit(x: UnitLike): SpendingUnit | null {
  if (x.left == null) return null;
  if (x.budgeted == null && x.carriedIn == null) return null;
  const budgeted = x.budgeted ?? 0;
  const carriedIn = x.carriedIn ?? 0;
  const available = Math.round((budgeted + carriedIn) * 100) / 100;
  return {
    key: x.key,
    name: x.name,
    budgeted,
    carriedIn,
    available,
    spent: x.actual,
    left: x.left,
    status: x.status,
    pctUsed: available > 0.005 ? Math.round((x.actual / available) * 100) : null,
  };
}

/**
 * The month's spending units that have a budget (or a rollover balance). A
 * group budgeted as one line is one unit; otherwise each of its lines is.
 */
export function spendingUnits(month: Pick<BudgetMonth, "spending">): SpendingUnit[] {
  const out: SpendingUnit[] = [];
  for (const g of month.spending) {
    if (g.byGroup) {
      const u = toUnit(g);
      if (u) out.push(u);
      continue;
    }
    for (const l of g.lines) {
      const u = toUnit(l);
      if (u) out.push(u);
    }
  }
  return out;
}
