/**
 * What the budget is built on (GH #509, plan/budget-attribute-rollups.md).
 * Pure (client-safe). Stored per user as `settings.budget_structure`.
 *
 *  groups     - today's model (the default, and every existing user): category
 *               lines, or an expense group budgeted as one line.
 *  leaf       - category lines only; the page can VIEW the budget rolled up by
 *               category group or by any attribute. Group lines are ignored
 *               (kept, so switching back restores them).
 *  attribute  - lines are values of ONE attribute budgeted as one line, plus
 *               the categories not under such a value. Categories Not set or
 *               Hidden in the attribute are "not in this budget".
 *
 * The forecast's lines follow the same setting.
 */
export type BudgetStructure =
  | { kind: "groups" }
  | { kind: "leaf" }
  | { kind: "attribute"; attributeId: number };

export const BUDGET_STRUCTURE_KEY = "budget_structure";
export const DEFAULT_BUDGET_STRUCTURE: BudgetStructure = { kind: "groups" };

export function parseBudgetStructure(raw: string | null | undefined): BudgetStructure {
  if (raw === "leaf") return { kind: "leaf" };
  if (raw && raw.startsWith("attr:")) {
    const id = Number(raw.slice(5));
    if (Number.isInteger(id) && id > 0) return { kind: "attribute", attributeId: id };
  }
  return DEFAULT_BUDGET_STRUCTURE;
}

export function formatBudgetStructure(s: BudgetStructure): string {
  return s.kind === "attribute" ? `attr:${s.attributeId}` : s.kind;
}

export function sameStructure(a: BudgetStructure, b: BudgetStructure): boolean {
  return formatBudgetStructure(a) === formatBudgetStructure(b);
}

/** Whether category groups can be budgeted as one line under this structure. */
export const groupLinesAllowed = (s: BudgetStructure): boolean => s.kind === "groups";

/** The side a top-level attribute value counts on (stored NULL = expense). */
export type BudgetSide = "income" | "expense";
export const sideOf = (stored: string | null | undefined): BudgetSide => (stored === "income" ? "income" : "expense");
