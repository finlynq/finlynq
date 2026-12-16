/**
 * Budget v2 building blocks shared by the month engine, the fill action, the
 * API routes and MCP: line keys, account budget roles, month arithmetic.
 * Pure (client-safe). Plan: plan/budget-v2.md.
 */
import { shiftMonth } from "@/lib/reports/category-detail";

export { shiftMonth };

/**
 * A budget line is one category (`c:<id>`), one EXPENSE category group
 * budgeted as a single line (`g:<group name>`), or one value of the budget's
 * attribute budgeted as a single line (`v:<value id>`, GH #509,
 * plan/budget-attribute-rollups.md). Income is budgeted per category, or as a
 * value on the income side.
 */
export type LineKey = `c:${number}` | `g:${string}` | `v:${number}`;
export type ParsedLineKey =
  | { kind: "category"; categoryId: number }
  | { kind: "group"; group: string }
  | { kind: "value"; valueId: number };

export const categoryKey = (id: number): LineKey => `c:${id}`;
export const groupKey = (name: string): LineKey => `g:${name}`;
/** The name of the unnamed category group (data, stays English; see `isUnnamedGroupLine` in month.ts). */
export const OTHER_GROUP_NAME = "Other";
export const valueKey = (id: number): LineKey => `v:${id}`;

export function parseLineKey(key: string): ParsedLineKey | null {
  if (key.startsWith("c:") || key.startsWith("v:")) {
    const id = Number(key.slice(2));
    if (!Number.isInteger(id) || id <= 0) return null;
    return key.startsWith("c:") ? { kind: "category", categoryId: id } : { kind: "value", valueId: id };
  }
  if (key.startsWith("g:")) return { kind: "group", group: key.slice(2) };
  return null;
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (s: string): boolean => MONTH_RE.test(s);

/** Ascending `YYYY-MM` list from `from` to `to` inclusive (empty when reversed). */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 600; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

export function monthStartDate(month: string): string {
  return `${month}-01`;
}

export function monthEndDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

// ─── Account budget roles ───────────────────────────────────────────────────

/**
 * How an account counts in the budget.
 *   categories   — its purchases and income count in their categories
 *   debt_payment — payments into it are one debt-payment line; anything else
 *                  on it (interest, fees) belongs to that line, not to a category
 *   excluded     — nothing on it counts
 */
export const BUDGET_ROLES = ["categories", "debt_payment", "excluded"] as const;
export type BudgetRole = (typeof BUDGET_ROLES)[number];

export const BUDGET_ROLE_LABELS: Record<BudgetRole, string> = {
  categories: "By category",
  debt_payment: "As a debt payment",
  excluded: "Not counted",
};

/**
 * The role an account gets when the user has not chosen one: linked to any
 * loan = a debt payment (every loan is repaid on a schedule, standard or
 * balloon), else by category. The loan's label never decides it (GH #479: it
 * used to be a fixed type list, so a loan an assistant saved as "auto" or
 * "student" was budgeted by category). `linkedLoans` = the labels of the
 * loans linked to the account; only how many there are matters.
 */
export function automaticBudgetRole(linkedLoans: readonly string[]): BudgetRole {
  return linkedLoans.length > 0 ? "debt_payment" : "categories";
}

export function isBudgetRole(v: unknown): v is BudgetRole {
  return typeof v === "string" && (BUDGET_ROLES as readonly string[]).includes(v);
}

export function resolveBudgetRole(stored: string | null | undefined, linkedLoanTypes: readonly string[]): BudgetRole {
  return isBudgetRole(stored) ? stored : automaticBudgetRole(linkedLoanTypes);
}
