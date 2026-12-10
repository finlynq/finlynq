/**
 * The month's budget arranged by a category attribute (GH #509,
 * plan/budget-attribute-rollups.md). Pure: the loader supplies every number
 * in the display currency.
 *
 * Two uses:
 *  - the attribute IS the budget structure (`linesAllowed`): a value budgeted
 *    as one line has its own budget and its categories have none; the other
 *    categories keep their own lines;
 *  - a VIEW of a leaf budget (`linesAllowed` false): every category keeps its
 *    own line and the values only add them up.
 *
 * Directions: a value line, and every roll-up, counts in its branch's side
 * (an expense branch counts spending positive and money received negative).
 * A category's own line counts in the category's own direction (spending for
 * E, received for I); roll-ups net it with its sign. Categories Not set or
 * Hidden in the attribute are listed apart, with their net spending.
 */
import { categoryKey, valueKey } from "./lines";
import type { BudgetGroup, BudgetLine, LinePlan, MonthCategoryInput } from "./month";
import type { RolloverNegative } from "./carryover";
import type { BudgetSide } from "./structure";
import { indexValues, placeCategory, signFor, type AttributeTreeLike } from "./units";

export interface BudgetTreeNode {
  key: string;
  kind: "value" | "category";
  id: number;
  name: string;
  /** The side of the branch the node sits in. */
  side: BudgetSide;
  /** Categories: their own type. */
  type?: "E" | "I";
  /** Has a budget of its own (a value line, or a category's own line). */
  isLine: boolean;
  /** Inside a value line (no budget of its own). */
  inLine: boolean;
  /** A value that could be budgeted as one line (nothing above or below it is). */
  canBeLine: boolean;
  /** The node's own rules, when it is a line that has any. */
  plan?: LinePlan | null;
  budgeted: number | null;
  actual: number;
  carriedIn: number | null;
  left: number | null;
  rollover: boolean;
  rolloverNegative: RolloverNegative;
  average3: number;
  upcoming: number;
  status: BudgetLine["status"];
  children: BudgetTreeNode[];
}

export interface NotInBudgetRow {
  categoryId: number;
  name: string;
  type: "E" | "I";
  /** Net spending: money out positive, money in negative. */
  actual: number;
  reason: "not_set" | "hidden";
}

export interface BudgetTree {
  attributeId: number;
  attributeName: string;
  /** The attribute is the budget structure (values can be lines). */
  asStructure: boolean;
  income: BudgetTreeNode[];
  spending: BudgetTreeNode[];
  notInBudget: { actual: number; categories: NotInBudgetRow[] };
}

export interface AttributeMonthInput {
  attribute: Omit<AttributeTreeLike, "valueSettings"> & {
    id: number;
    name: string;
    valueSettings: ReadonlyMap<number, { asLine: boolean; side: BudgetSide; rollover: boolean; rolloverNegative: RolloverNegative }>;
  };
  linesAllowed: boolean;
  /** Categories that are not excluded (excluded ones are listed by the caller). */
  categories: readonly MonthCategoryInput[];
  coveredByLoan?: ReadonlySet<number>;
  budgets: ReadonlyMap<number, number>;
  valueBudgets: ReadonlyMap<number, number>;
  /** Spending positive for E, received positive for I. */
  actuals: ReadonlyMap<number, number>;
  averages: ReadonlyMap<number, number>;
  carry: ReadonlyMap<string, { carriedIn: number; left: number }>;
  upcoming: ReadonlyMap<number, number>;
  plans?: ReadonlyMap<string, LinePlan>;
}

export interface AttributeMonthResult {
  tree: BudgetTree;
  /** The lines flattened into the page/MCP/phone groups: spending lines and income lines, grouped by top-level value. */
  spending: BudgetGroup[];
  income: BudgetGroup[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A tree node as a budget line (its own figures, in its own direction). */
export function treeNodeLine(n: BudgetTreeNode): BudgetLine {
  return {
    plan: n.plan ?? null,
    key: n.key as BudgetLine["key"],
    categoryId: n.kind === "category" ? n.id : null,
    name: n.name,
    budgeted: n.budgeted,
    actual: n.actual,
    carriedIn: n.carriedIn,
    left: n.left,
    rollover: n.rollover,
    rolloverNegative: n.rolloverNegative,
    average3: n.average3,
    upcoming: n.upcoming,
    status: n.status,
  };
}

/** The direction a line's own budget counts in: a category's type, a value line's side. */
export function lineDirection(n: Pick<BudgetTreeNode, "kind" | "type" | "side">): BudgetSide {
  return n.kind === "category" ? (n.type === "I" ? "income" : "expense") : n.side;
}

function spendingStatus(budgeted: number | null, left: number | null, upcoming: number, rollover: boolean): BudgetLine["status"] {
  if (budgeted == null && !rollover) return "unbudgeted";
  if (left == null) return "unbudgeted";
  if (left < -0.005) return "over";
  if (upcoming > 0 && upcoming > left + 0.005) return "warn";
  return "ok";
}

function incomeStatus(budgeted: number | null, actual: number): BudgetLine["status"] {
  return budgeted == null ? "unbudgeted" : actual >= budgeted - 0.005 ? "received" : "expected";
}

export function buildAttributeMonth(input: AttributeMonthInput): AttributeMonthResult {
  const attr = input.attribute;
  const idx = indexValues(attr, input.linesAllowed);
  const notInBudget: NotInBudgetRow[] = [];
  const catsByValue = new Map<number, MonthCategoryInput[]>();

  for (const c of input.categories) {
    if (
      input.coveredByLoan?.has(c.id) &&
      Math.abs(input.actuals.get(c.id) ?? 0) < 0.005 &&
      !input.budgets.has(c.id) &&
      !c.rollover
    ) {
      continue;
    }
    const p = placeCategory(c, attr, idx);
    if (p.kind === "not_in_budget") {
      const a = input.actuals.get(c.id) ?? 0;
      notInBudget.push({ categoryId: c.id, name: c.name, type: c.type, actual: round2(c.type === "E" ? a : -a), reason: p.reason });
      continue;
    }
    catsByValue.set(p.valueId, [...(catsByValue.get(p.valueId) ?? []), c]);
  }

  // Values with a line anywhere below them (for canBeLine).
  const lineBelow = new Set<number>();
  for (const id of idx.lines) {
    let parent = idx.byId.get(id)?.parentId ?? null;
    while (parent != null && idx.byId.has(parent)) {
      lineBelow.add(parent);
      parent = idx.byId.get(parent)?.parentId ?? null;
    }
  }

  const categoryNode = (c: MonthCategoryInput, side: BudgetSide, inLine: boolean): BudgetTreeNode => {
    const key = categoryKey(c.id);
    const actual = round2(input.actuals.get(c.id) ?? 0);
    const average3 = round2(input.averages.get(c.id) ?? 0);
    const upcoming = c.type === "E" ? round2(input.upcoming.get(c.id) ?? 0) : 0;
    const base = {
      key, kind: "category" as const, id: c.id, name: c.name, side, type: c.type, canBeLine: false,
      rolloverNegative: c.rolloverNegative, average3, upcoming, children: [] as BudgetTreeNode[],
    };
    if (inLine) {
      return { ...base, isLine: false, inLine: true, budgeted: null, actual, carriedIn: null, left: null, rollover: false, status: "ok" };
    }
    const budgeted = input.budgets.get(c.id) ?? null;
    if (c.type === "I") {
      return {
        ...base, isLine: true, inLine: false, plan: input.plans?.get(key) ?? null, budgeted, actual, carriedIn: null,
        left: budgeted == null ? null : round2(budgeted - actual), rollover: false, status: incomeStatus(budgeted, actual),
      };
    }
    const carriedIn = c.rollover ? round2(input.carry.get(key)?.carriedIn ?? 0) : null;
    const left = budgeted == null && !c.rollover ? null : round2((carriedIn ?? 0) + (budgeted ?? 0) - actual);
    return {
      ...base, isLine: true, inLine: false, plan: input.plans?.get(key) ?? null, budgeted, actual, carriedIn, left,
      rollover: c.rollover, status: spendingStatus(budgeted, left, upcoming, c.rollover),
    };
  };

  /** A node's figures in its branch's direction (a category line counts with its sign). */
  const signed = (n: BudgetTreeNode, side: BudgetSide) => (n.kind === "category" ? signFor(n.type!, side) : 1);

  const valueNode = (id: number, inLineAbove: boolean): BudgetTreeNode => {
    const v = idx.byId.get(id)!;
    const side = idx.side.get(id) ?? "expense";
    const isLine = idx.lines.has(id);
    const inLine = inLineAbove;
    const childValues = (idx.children.get(id) ?? []).map((cid) => valueNode(cid, inLine || isLine));
    const childCats = (catsByValue.get(id) ?? [])
      .map((c) => categoryNode(c, side, inLine || isLine))
      .sort((a, b) => a.name.localeCompare(b.name));
    const children = [...childValues, ...childCats];
    const sum = (f: (n: BudgetTreeNode) => number) => round2(children.reduce((s, n) => s + signed(n, side) * f(n), 0));
    const actual = sum((n) => n.actual);
    const average3 = sum((n) => n.average3);
    const upcoming = side === "expense" ? round2(children.reduce((s, n) => s + (signed(n, side) > 0 ? n.upcoming : 0), 0)) : 0;
    const key = valueKey(id);
    const settings = attr.valueSettings.get(id);
    const base = {
      key, kind: "value" as const, id, name: v.name, side, isLine, inLine,
      canBeLine: input.linesAllowed && !inLine && !isLine && !lineBelow.has(id),
      rolloverNegative: settings?.rolloverNegative ?? ("carry" as RolloverNegative), average3, upcoming, children,
    };
    if (isLine) {
      const budgeted = input.valueBudgets.get(id) ?? null;
      const rollover = side === "expense" && !!settings?.rollover;
      const carriedIn = rollover ? round2(input.carry.get(key)?.carriedIn ?? 0) : null;
      const left = budgeted == null && !rollover ? null : round2((carriedIn ?? 0) + (budgeted ?? 0) - actual);
      return {
        ...base, plan: input.plans?.get(key) ?? null, budgeted, actual, carriedIn, left, rollover,
        status: side === "expense" ? spendingStatus(budgeted, left, upcoming, rollover) : incomeStatus(budgeted, actual),
      };
    }
    if (inLine) {
      return { ...base, budgeted: null, actual, carriedIn: null, left: null, rollover: false, status: "ok" };
    }
    // A container: what its lines below add up to.
    const withBudget = children.filter((n) => n.budgeted != null);
    const withLeft = children.filter((n) => n.left != null);
    const withCarry = children.filter((n) => n.carriedIn != null);
    const budgeted = withBudget.length ? round2(withBudget.reduce((s, n) => s + signed(n, side) * (n.budgeted ?? 0), 0)) : null;
    const left = withLeft.length ? round2(withLeft.reduce((s, n) => s + signed(n, side) * (n.left ?? 0), 0)) : null;
    const carriedIn = withCarry.length ? round2(withCarry.reduce((s, n) => s + signed(n, side) * (n.carriedIn ?? 0), 0)) : null;
    return {
      ...base, budgeted, actual, carriedIn, left, rollover: false,
      status: side === "expense" && left != null && left < -0.005 ? "over" : "ok",
    };
  };

  const tops = (idx.children.get(null) ?? []).map((id) => valueNode(id, false));
  const income = tops.filter((n) => n.side === "income");
  const spending = tops.filter((n) => n.side === "expense");
  notInBudget.sort((a, b) => a.name.localeCompare(b.name));
  const tree: BudgetTree = {
    attributeId: attr.id,
    attributeName: attr.name,
    asStructure: input.linesAllowed,
    income,
    spending,
    notInBudget: { actual: round2(notInBudget.reduce((s, r) => s + r.actual, 0)), categories: notInBudget },
  };

  // ── Flattened groups (the lines, by type, under their top-level value) ──
  const toLine = treeNodeLine;
  const spendingGroups: BudgetGroup[] = [];
  const incomeGroups: BudgetGroup[] = [];
  const categoriesUnder = (n: BudgetTreeNode): BudgetTreeNode[] =>
    n.kind === "category" ? [n] : n.children.flatMap(categoriesUnder);
  for (const top of tops) {
    if (top.isLine) {
      // The whole branch is one line: one group budgeted as one line.
      (top.side === "income" ? incomeGroups : spendingGroups).push({
        plan: top.plan ?? null,
        key: top.key as BudgetGroup["key"],
        name: top.name,
        byGroup: true,
        rollover: top.rollover,
        rolloverNegative: top.rolloverNegative,
        budgeted: top.budgeted,
        actual: top.actual,
        carriedIn: top.carriedIn,
        left: top.left,
        upcoming: top.upcoming,
        average3: top.average3,
        status: top.status,
        lines: categoriesUnder(top).map(toLine),
      });
      continue;
    }
    // The lines below this top-level value, split by type.
    const lines: BudgetTreeNode[] = [];
    const collect = (n: BudgetTreeNode) => {
      if (n.isLine) lines.push(n);
      else n.children.forEach(collect);
    };
    top.children.forEach(collect);
    for (const type of ["expense", "income"] as const) {
      const mine = lines.filter((n) => (n.kind === "value" ? n.side : n.type === "I" ? "income" : "expense") === type);
      if (!mine.length) continue;
      const ls = mine.map(toLine);
      const withBudget = ls.filter((l) => l.budgeted != null);
      const withLeft = ls.filter((l) => l.left != null);
      const withCarry = ls.filter((l) => l.carriedIn != null);
      const left = withLeft.length ? round2(withLeft.reduce((s, l) => s + (l.left ?? 0), 0)) : null;
      (type === "income" ? incomeGroups : spendingGroups).push({
        key: `n:${top.id}` as BudgetGroup["key"],
        name: top.name,
        byGroup: false,
        rollover: false,
        rolloverNegative: "carry",
        budgeted: withBudget.length ? round2(withBudget.reduce((s, l) => s + (l.budgeted ?? 0), 0)) : null,
        actual: round2(ls.reduce((s, l) => s + l.actual, 0)),
        carriedIn: withCarry.length ? round2(withCarry.reduce((s, l) => s + (l.carriedIn ?? 0), 0)) : null,
        left,
        upcoming: round2(ls.reduce((s, l) => s + l.upcoming, 0)),
        average3: round2(ls.reduce((s, l) => s + l.average3, 0)),
        status: type === "expense" && left != null && left < -0.005 ? "over" : "ok",
        lines: ls,
      });
    }
  }
  return { tree, spending: spendingGroups, income: incomeGroups };
}
