/**
 * Which budget line each category counts in, under the user's budget
 * structure (structure.ts). Pure. ONE rule for the month model's attribute
 * view, the Fill action and the forecast's lines (GH #509,
 * plan/budget-attribute-rollups.md), so they can never disagree.
 *
 *  groups     - a category's own line, or its expense group's when the group is
 *               budgeted as one line.
 *  leaf       - always the category's own line.
 *  attribute  - the value budgeted as one line above the category (the
 *               top-most on its path; one per branch), else the category's own
 *               line. Not set / Hidden categories are not in this budget.
 *
 * Signs: a line counts money in its own direction. A value line on the
 * expense side counts spending positive and money received negative; on the
 * income side the reverse. A category's own line always counts in the
 * category's own direction (spending for E, received for I).
 * Categories left out of the budget (their own or their group's setting)
 * count nowhere.
 */
import { categoryKey, groupKey, OTHER_GROUP_NAME, valueKey } from "./lines";
import type { MonthCategoryInput, MonthGroupSetting } from "./month";
import type { BudgetSide, BudgetStructure } from "./structure";

export interface AttributeTreeLike {
  values: ReadonlyArray<{ id: number; parentId: number | null; name: string }>;
  assignment: ReadonlyMap<number, number | "hidden">;
  valueSettings: ReadonlyMap<number, { asLine: boolean; side: BudgetSide }>;
}

export interface ValueIndex {
  byId: Map<number, { id: number; parentId: number | null; name: string }>;
  /** Child value ids per parent (null = top level), sorted by name. */
  children: Map<number | null, number[]>;
  /** Value → its top-level ancestor (itself when top level). */
  top: Map<number, number>;
  /** Value → the side its branch counts on. */
  side: Map<number, BudgetSide>;
  /** Values that are budget lines (the top-most flagged value on each path). */
  lines: Set<number>;
  /** Value → the line covering it (itself or an ancestor), when there is one. */
  lineOf: Map<number, number>;
}

/** Index an attribute's tree. With `linesAllowed` false no value is a line (a view, not the structure). */
export function indexValues(attr: AttributeTreeLike, linesAllowed: boolean): ValueIndex {
  const byId = new Map(attr.values.map((v) => [v.id, v]));
  const children = new Map<number | null, number[]>();
  for (const v of attr.values) {
    // A parent that is gone (should not happen) puts the value at the top.
    const parent = v.parentId != null && byId.has(v.parentId) ? v.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), v.id]);
  }
  for (const ids of children.values()) ids.sort((a, b) => (byId.get(a)!.name ?? "").localeCompare(byId.get(b)!.name ?? "") || a - b);
  const top = new Map<number, number>();
  const side = new Map<number, BudgetSide>();
  const lines = new Set<number>();
  const lineOf = new Map<number, number>();
  const seen = new Set<number>();
  const walk = (id: number, topId: number, covering: number | null) => {
    if (seen.has(id)) return; // a cycle (refused on write) can't loop here
    seen.add(id);
    top.set(id, topId);
    side.set(id, attr.valueSettings.get(topId)?.side ?? "expense");
    let cover = covering;
    if (cover == null && linesAllowed && attr.valueSettings.get(id)?.asLine) {
      lines.add(id);
      cover = id;
    }
    if (cover != null) lineOf.set(id, cover);
    for (const c of children.get(id) ?? []) walk(c, topId, cover);
  };
  for (const id of children.get(null) ?? []) walk(id, id, null);
  return { byId, children, top, side, lines, lineOf };
}

/** +1 when a category's money runs in the line's direction, -1 when against it. */
export function signFor(type: "E" | "I", side: BudgetSide): 1 | -1 {
  return (type === "E") === (side === "expense") ? 1 : -1;
}

export type Placement =
  | { kind: "not_in_budget"; reason: "not_set" | "hidden" }
  | { kind: "value_line"; valueId: number; lineValueId: number; side: BudgetSide; sign: 1 | -1 }
  | { kind: "leaf"; valueId: number; side: BudgetSide; sign: 1 | -1 };

/** Where a category sits in an attribute's budget. */
export function placeCategory(c: { id: number; type: "E" | "I" }, attr: AttributeTreeLike, idx: ValueIndex): Placement {
  const a = attr.assignment.get(c.id);
  if (a === "hidden") return { kind: "not_in_budget", reason: "hidden" };
  if (a == null || !idx.byId.has(a)) return { kind: "not_in_budget", reason: "not_set" };
  const side = idx.side.get(a) ?? "expense";
  const sign = signFor(c.type, side);
  const line = idx.lineOf.get(a);
  return line != null ? { kind: "value_line", valueId: a, lineValueId: line, side, sign } : { kind: "leaf", valueId: a, side, sign };
}

export interface BudgetUnit {
  key: string;
  name: string;
  type: "income" | "expense";
  /** What the unit sits under: its category group, or its top-level attribute value. */
  section: string;
}

export interface UnitsResult {
  units: BudgetUnit[];
  /** Category id → its line and the sign its money counts with. */
  unitOf: Map<number, { key: string; sign: 1 | -1 }>;
  /** Categories Not set / Hidden in the budget's attribute (attribute structure only). */
  notInBudget: number[];
}

export interface UnitsInput {
  structure: BudgetStructure;
  categories: readonly MonthCategoryInput[];
  groupSettings: ReadonlyMap<string, MonthGroupSetting>;
  /** Required for the attribute structure. */
  attribute?: AttributeTreeLike | null;
}

export function budgetUnits(input: UnitsInput): UnitsResult {
  const units: BudgetUnit[] = [];
  const seen = new Set<string>();
  const unitOf = new Map<number, { key: string; sign: 1 | -1 }>();
  const notInBudget: number[] = [];
  const add = (u: BudgetUnit) => {
    if (seen.has(u.key)) return;
    seen.add(u.key);
    units.push(u);
  };
  const attr = input.structure.kind === "attribute" ? input.attribute ?? null : null;
  const idx = attr ? indexValues(attr, true) : null;
  for (const c of input.categories) {
    const gs = c.type === "E" ? input.groupSettings.get(c.group) : undefined;
    if (c.excluded || gs?.excluded) continue;
    if (attr && idx) {
      const p = placeCategory(c, attr, idx);
      if (p.kind === "not_in_budget") {
        notInBudget.push(c.id);
        continue;
      }
      const section = idx.byId.get(idx.top.get(p.valueId)!)?.name ?? "";
      if (p.kind === "value_line") {
        const key = valueKey(p.lineValueId);
        add({ key, name: idx.byId.get(p.lineValueId)?.name ?? key, type: p.side, section });
        unitOf.set(c.id, { key, sign: p.sign });
      } else {
        // A category's own line counts in its own direction everywhere; only
        // roll-ups net it against its branch's side.
        const key = categoryKey(c.id);
        add({ key, name: c.name, type: c.type === "I" ? "income" : "expense", section });
        unitOf.set(c.id, { key, sign: 1 });
      }
      continue;
    }
    if (input.structure.kind === "groups" && c.type === "E" && gs?.byGroup) {
      const key = groupKey(c.group);
      add({ key, name: c.group || OTHER_GROUP_NAME, type: "expense", section: c.group });
      unitOf.set(c.id, { key, sign: 1 });
      continue;
    }
    const key = categoryKey(c.id);
    add({ key, name: c.name, type: c.type === "I" ? "income" : "expense", section: c.group });
    unitOf.set(c.id, { key, sign: 1 });
  }
  return { units, unitOf, notInBudget };
}

/** Per unit and month: the categories' months summed with their signs. */
export function sumByUnit(
  unitOf: ReadonlyMap<number, { key: string; sign: 1 | -1 }>,
  byCategory: ReadonlyMap<number, Record<string, number>>,
): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const [catId, byMonth] of byCategory) {
    const u = unitOf.get(catId);
    if (!u) continue;
    const t = out.get(u.key) ?? {};
    for (const [m, v] of Object.entries(byMonth)) t[m] = Math.round(((t[m] ?? 0) + u.sign * v) * 100) / 100;
    out.set(u.key, t);
  }
  return out;
}
