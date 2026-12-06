/**
 * Category attributes (GH #496): pure, client-safe tree rules and the report
 * roll-up. No db, no crypto: the store, the REST routes, the Reports page and
 * MCP all share these.
 *
 * An attribute is a named tree; its values nest freely; a category has at most
 * one value per attribute. A value's total is the signed sum of its own
 * categories plus its children's totals (income positive, spending negative),
 * so a value that mixes both shows its net. Categories without a value in the
 * attribute go under "Not set", so the tree always adds up to the total.
 */

export const MAX_ATTRIBUTES_PER_USER = 20;
export const MAX_VALUES_PER_USER = 500;
export const MAX_NAME_LENGTH = 80;
export const NOT_SET_LABEL = "Not set";

export interface AttributeValue {
  id: number;
  attributeId: number;
  parentId: number | null;
  /** null when this key can't decrypt the name. */
  name: string | null;
  sortOrder: number;
}

export interface Attribute {
  id: number;
  name: string | null;
  sortOrder: number;
  values: AttributeValue[];
}

export interface Assignment {
  categoryId: number;
  attributeId: number;
  /** null when `hidden`. */
  valueId: number | null;
  /** "Hide from reports": left out of reports grouped by this attribute. */
  hidden?: boolean;
}

/**
 * One attribute's assignments split into category → value, and the set of
 * categories hidden from reports grouped by it.
 */
export function assignmentsFor(
  assignments: Assignment[],
  attributeId: number,
): { byCategory: Map<number, number>; hidden: Set<number> } {
  const byCategory = new Map<number, number>();
  const hidden = new Set<number>();
  for (const a of assignments) {
    if (a.attributeId !== attributeId) continue;
    if (a.hidden) hidden.add(a.categoryId);
    else if (a.valueId != null) byCategory.set(a.categoryId, a.valueId);
  }
  return { byCategory, hidden };
}

/** True when moving `valueId` under `newParentId` would put it inside itself. */
export function wouldCreateCycle(
  values: Pick<AttributeValue, "id" | "parentId">[],
  valueId: number,
  newParentId: number | null,
): boolean {
  if (newParentId == null) return false;
  const parentOf = new Map(values.map((v) => [v.id, v.parentId]));
  let cur: number | null | undefined = newParentId;
  const seen = new Set<number>();
  while (cur != null) {
    if (cur === valueId) return true;
    if (seen.has(cur)) return true; // already broken; refuse rather than loop
    seen.add(cur);
    cur = parentOf.get(cur);
  }
  return false;
}

/** "Home › Utilities › Phone" for each value of one attribute. */
export function valuePaths(values: AttributeValue[]): Map<number, string> {
  const byId = new Map(values.map((v) => [v.id, v]));
  const out = new Map<number, string>();
  const pathOf = (id: number, depth = 0): string => {
    const cached = out.get(id);
    if (cached !== undefined) return cached;
    const v = byId.get(id);
    if (!v || depth > 64) return "";
    const own = v.name ?? "(unreadable)";
    const p = v.parentId != null && byId.has(v.parentId) ? `${pathOf(v.parentId, depth + 1)} › ${own}` : own;
    out.set(id, p);
    return p;
  };
  for (const v of values) pathOf(v.id);
  return out;
}

/** Values in tree order (parents before children, siblings by sortOrder, name). */
export function orderedValues(values: AttributeValue[]): { value: AttributeValue; depth: number }[] {
  const kids = new Map<number | null, AttributeValue[]>();
  const ids = new Set(values.map((v) => v.id));
  for (const v of values) {
    const key = v.parentId != null && ids.has(v.parentId) ? v.parentId : null;
    const list = kids.get(key) ?? [];
    list.push(v);
    kids.set(key, list);
  }
  for (const list of kids.values()) list.sort(compareSiblings);
  const out: { value: AttributeValue; depth: number }[] = [];
  const seen = new Set<number>();
  const walk = (parent: number | null, depth: number) => {
    for (const v of kids.get(parent) ?? []) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      out.push({ value: v, depth });
      walk(v.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function compareSiblings(a: { sortOrder: number; name: string | null; id: number }, b: typeof a): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const n = (a.name ?? "").localeCompare(b.name ?? "");
  return n !== 0 ? n : a.id - b.id;
}

/** Trimmed name, or an error message. */
export function checkName(raw: unknown, what: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return { ok: false, error: `Give the ${what} a name.` };
  if (name.length > MAX_NAME_LENGTH) return { ok: false, error: `Keep the ${what} name under ${MAX_NAME_LENGTH} characters.` };
  return { ok: true, name };
}

// ── Report roll-up ──────────────────────────────────────────────────────────

/** One category's amount for the period, signed (income +, spending -). */
export interface CategoryAmount {
  categoryId: number | null;
  name: string;
  amount: number;
}

export interface RollupCategory {
  categoryId: number | null;
  name: string;
  amount: number;
}

export interface RollupNode {
  /** Value id, or null for the "Not set" bucket. */
  valueId: number | null;
  name: string;
  inflow: number;
  outflow: number;
  net: number;
  children: RollupNode[];
  categories: RollupCategory[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Roll category amounts up one attribute's tree. Returns the top-level nodes
 * (empty ones dropped) with "Not set" last when it holds anything. Inflow is
 * the sum of positive category amounts, outflow of negative ones (kept
 * negative), net their sum; node totals include their children.
 */
export function buildAttributeRollup(
  values: AttributeValue[],
  assignmentByCategory: Map<number, number>,
  amounts: CategoryAmount[],
  /** Categories set to "Hide from reports" in this attribute: left out. */
  hidden: ReadonlySet<number> = new Set(),
): RollupNode[] {
  const valueIds = new Set(values.map((v) => v.id));
  const own = new Map<number, RollupCategory[]>();
  const notSet: RollupCategory[] = [];
  for (const a of amounts) {
    if (!a.amount) continue;
    if (a.categoryId != null && hidden.has(a.categoryId)) continue;
    const vid = a.categoryId != null ? assignmentByCategory.get(a.categoryId) : undefined;
    const row = { categoryId: a.categoryId, name: a.name, amount: a.amount };
    if (vid != null && valueIds.has(vid)) {
      const list = own.get(vid) ?? [];
      list.push(row);
      own.set(vid, list);
    } else {
      notSet.push(row);
    }
  }

  const kids = new Map<number | null, AttributeValue[]>();
  for (const v of values) {
    const key = v.parentId != null && valueIds.has(v.parentId) ? v.parentId : null;
    const list = kids.get(key) ?? [];
    list.push(v);
    kids.set(key, list);
  }
  for (const list of kids.values()) list.sort(compareSiblings);

  const sortCats = (list: RollupCategory[]) =>
    [...list].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.name.localeCompare(b.name));

  const seen = new Set<number>();
  const build = (v: AttributeValue): RollupNode | null => {
    if (seen.has(v.id)) return null;
    seen.add(v.id);
    const children = (kids.get(v.id) ?? []).map(build).filter((n): n is RollupNode => n !== null);
    const cats = sortCats(own.get(v.id) ?? []);
    let inflow = 0;
    let outflow = 0;
    for (const c of cats) {
      if (c.amount > 0) inflow += c.amount;
      else outflow += c.amount;
    }
    for (const ch of children) { inflow += ch.inflow; outflow += ch.outflow; }
    if (cats.length === 0 && children.length === 0) return null;
    return {
      valueId: v.id,
      name: v.name ?? "(unreadable)",
      inflow: round2(inflow),
      outflow: round2(outflow),
      net: round2(inflow + outflow),
      children,
      categories: cats,
    };
  };

  const top = (kids.get(null) ?? []).map(build).filter((n): n is RollupNode => n !== null);
  if (notSet.length > 0) {
    let inflow = 0;
    let outflow = 0;
    for (const c of notSet) {
      if (c.amount > 0) inflow += c.amount;
      else outflow += c.amount;
    }
    top.push({
      valueId: null,
      name: NOT_SET_LABEL,
      inflow: round2(inflow),
      outflow: round2(outflow),
      net: round2(inflow + outflow),
      children: [],
      categories: sortCats(notSet),
    });
  }
  return top;
}

/** Totals over a set of top-level nodes (equals the sum of all amounts). */
export function rollupTotals(nodes: RollupNode[]): { inflow: number; outflow: number; net: number } {
  let inflow = 0;
  let outflow = 0;
  for (const n of nodes) { inflow += n.inflow; outflow += n.outflow; }
  return { inflow: round2(inflow), outflow: round2(outflow), net: round2(inflow + outflow) };
}

/** Saved-report / Group by key for an attribute. */
export function attributeGroupKey(attributeId: number): `attr:${number}` {
  return `attr:${attributeId}`;
}

/** Attribute id from a Group by key, or null. */
export function parseAttributeGroupKey(key: string | null | undefined): number | null {
  const m = /^attr:(\d+)$/.exec(key ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// ── Report tables: the same rows as the category tables, nested by value ────

export interface GroupableItem {
  categoryId?: number | null;
  total: number;
  periods: Record<string, number>;
}

export interface AttributeGroupNode<T extends GroupableItem> {
  /** Stable key for open/closed state ("v12/v14", "notset"). */
  key: string;
  valueId: number | null;
  name: string;
  total: number;
  periods: Record<string, number>;
  children: AttributeGroupNode<T>[];
  items: T[];
}

/**
 * Nest report rows (one per category, with per-period amounts) under one
 * attribute's values. A node's total and periods include its children. Same
 * numbers as the category tables, only grouped differently. Largest first,
 * "Not set" last, empty values dropped.
 */
export function groupItemsByAttribute<T extends GroupableItem>(
  values: AttributeValue[],
  assignmentByCategory: Map<number, number>,
  items: T[],
  /** Categories set to "Hide from reports" in this attribute: left out. */
  hidden: ReadonlySet<number> = new Set(),
): AttributeGroupNode<T>[] {
  const valueIds = new Set(values.map((v) => v.id));
  const own = new Map<number, T[]>();
  const notSet: T[] = [];
  for (const it of items) {
    if (it.categoryId != null && hidden.has(it.categoryId)) continue;
    const vid = it.categoryId != null ? assignmentByCategory.get(it.categoryId) : undefined;
    if (vid != null && valueIds.has(vid)) {
      const list = own.get(vid) ?? [];
      list.push(it);
      own.set(vid, list);
    } else {
      notSet.push(it);
    }
  }
  const kids = new Map<number | null, AttributeValue[]>();
  for (const v of values) {
    const key = v.parentId != null && valueIds.has(v.parentId) ? v.parentId : null;
    const list = kids.get(key) ?? [];
    list.push(v);
    kids.set(key, list);
  }
  const addPeriods = (into: Record<string, number>, from: Record<string, number>) => {
    for (const [k, n] of Object.entries(from)) into[k] = round2((into[k] ?? 0) + n);
  };
  const byTotal = (a: { total: number }, b: { total: number }) => b.total - a.total;
  const seen = new Set<number>();
  const build = (v: AttributeValue, path: string): AttributeGroupNode<T> | null => {
    if (seen.has(v.id)) return null;
    seen.add(v.id);
    const key = path ? `${path}/v${v.id}` : `v${v.id}`;
    const children = (kids.get(v.id) ?? [])
      .map((c) => build(c, key))
      .filter((n): n is AttributeGroupNode<T> => n !== null)
      .sort(byTotal);
    const its = [...(own.get(v.id) ?? [])].sort(byTotal);
    if (its.length === 0 && children.length === 0) return null;
    const periods: Record<string, number> = {};
    let total = 0;
    for (const it of its) { total += it.total; addPeriods(periods, it.periods); }
    for (const c of children) { total += c.total; addPeriods(periods, c.periods); }
    return { key, valueId: v.id, name: v.name ?? "(unreadable)", total: round2(total), periods, children, items: its };
  };
  const top = (kids.get(null) ?? [])
    .map((v) => build(v, ""))
    .filter((n): n is AttributeGroupNode<T> => n !== null)
    .sort(byTotal);
  if (notSet.length > 0) {
    const periods: Record<string, number> = {};
    let total = 0;
    for (const it of notSet) { total += it.total; addPeriods(periods, it.periods); }
    top.push({ key: "notset", valueId: null, name: NOT_SET_LABEL, total: round2(total), periods, children: [], items: [...notSet].sort(byTotal) });
  }
  return top;
}

/** Name of the top-level value a category falls under ("Not set" if none). */
export function topLevelValueName(
  values: AttributeValue[],
  assignmentByCategory: Map<number, number>,
  categoryId: number | null | undefined,
): string {
  const vid = categoryId != null ? assignmentByCategory.get(categoryId) : undefined;
  const byId = new Map(values.map((v) => [v.id, v]));
  let cur = vid != null ? byId.get(vid) : undefined;
  let guard = 0;
  while (cur && cur.parentId != null && byId.has(cur.parentId) && guard++ < 64) cur = byId.get(cur.parentId);
  return cur ? cur.name ?? "(unreadable)" : NOT_SET_LABEL;
}
