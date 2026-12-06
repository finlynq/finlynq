/**
 * GH #496 category attributes: the pure tree rules + roll-up, static wiring,
 * and (DB-gated) the store and the MCP tools.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  assignmentsFor,
  buildAttributeRollup,
  groupItemsByAttribute,
  orderedValues,
  topLevelValueName,
  parseAttributeGroupKey,
  rollupTotals,
  valuePaths,
  wouldCreateCycle,
  type AttributeValue,
} from "@/lib/category-attributes/tree";
import { reportViewConfigSchema } from "@/lib/saved-views/config";
import { registerPgTools } from "../mcp-server/register-tools-pg";

const v = (id: number, name: string, parentId: number | null = null): AttributeValue => ({
  id, attributeId: 1, parentId, name, sortOrder: 0,
});

// Life area: Home > Utilities > Phone, Food, Rental property
const VALUES = [v(1, "Home"), v(2, "Utilities", 1), v(3, "Phone", 2), v(4, "Food"), v(5, "Rental property")];
const AMOUNTS = [
  { categoryId: 10, name: "Salary", amount: 6000 },
  { categoryId: 11, name: "Rent received", amount: 1200 },
  { categoryId: 12, name: "Rent", amount: -1800 },
  { categoryId: 13, name: "Utilities", amount: -180 },
  { categoryId: 14, name: "Phone", amount: -60 },
  { categoryId: 15, name: "Groceries", amount: -650 },
  { categoryId: 16, name: "Property repairs", amount: -300 },
];
const ASSIGNED = new Map([[11, 5], [12, 1], [13, 2], [14, 3], [15, 4], [16, 5]]);

describe("buildAttributeRollup", () => {
  const nodes = buildAttributeRollup(VALUES, ASSIGNED, AMOUNTS);

  it("adds up to the same total as the categories", () => {
    const sum = AMOUNTS.reduce((s, a) => s + a.amount, 0);
    expect(rollupTotals(nodes)).toEqual({ inflow: 7200, outflow: -2990, net: sum });
  });

  it("a parent's total includes its own categories and its children", () => {
    const home = nodes.find((n) => n.name === "Home")!;
    expect(home.net).toBe(-2040);
    expect(home.categories.map((c) => c.name)).toEqual(["Rent"]);
    const utilities = home.children[0];
    expect(utilities.net).toBe(-240);
    expect(utilities.categories.map((c) => c.name)).toEqual(["Utilities"]);
    expect(utilities.children[0]).toMatchObject({ name: "Phone", net: -60 });
  });

  it("a value mixing income and spending shows in, out and net", () => {
    expect(nodes.find((n) => n.name === "Rental property")).toMatchObject({ inflow: 1200, outflow: -300, net: 900 });
  });

  it("unassigned categories go under Not set, last", () => {
    const last = nodes[nodes.length - 1];
    expect(last).toMatchObject({ valueId: null, name: "Not set", net: 6000 });
  });

  it("drops empty values and ignores an assignment to a value not in this attribute", () => {
    const n = buildAttributeRollup([...VALUES, v(6, "Empty")], new Map([[15, 99]]), AMOUNTS.slice(5, 6));
    expect(n.map((x) => x.name)).toEqual(["Not set"]);
  });
});

describe("groupItemsByAttribute (report tables)", () => {
  const items = AMOUNTS.map((a) => ({
    categoryId: a.categoryId,
    name: a.name,
    total: a.amount,
    periods: { "2026-01": a.amount / 2, "2026-02": a.amount / 2 },
  }));
  const nodes = groupItemsByAttribute(VALUES, ASSIGNED, items);

  it("keeps period columns and adds children into their parent", () => {
    const home = nodes.find((n) => n.name === "Home")!;
    expect(home.total).toBe(-2040);
    expect(home.periods).toEqual({ "2026-01": -1020, "2026-02": -1020 });
    expect(home.children[0]).toMatchObject({ name: "Utilities", total: -240, key: `v1/v2` });
    expect(home.children[0].children[0]).toMatchObject({ name: "Phone", total: -60 });
  });

  it("every category appears once and the periods add up", () => {
    const all: string[] = [];
    const walk = (list: typeof nodes) => list.forEach((n) => { n.items.forEach((i) => all.push(i.name)); walk(n.children); });
    walk(nodes);
    expect(all.sort()).toEqual(AMOUNTS.map((a) => a.name).sort());
    const jan = nodes.reduce((s, n) => s + (n.periods["2026-01"] ?? 0), 0);
    expect(jan).toBeCloseTo(AMOUNTS.reduce((s, a) => s + a.amount, 0) / 2, 6);
    expect(nodes[nodes.length - 1].name).toBe("Not set");
  });

  it("names the top-level value for the Cash Flow chart", () => {
    expect(topLevelValueName(VALUES, ASSIGNED, 14)).toBe("Home");
    expect(topLevelValueName(VALUES, ASSIGNED, 10)).toBe("Not set");
  });
});

describe("Hide from reports", () => {
  it("hidden categories are left out of the roll-up and the table, not put under Not set", () => {
    const hidden = new Set([10, 12]);
    const nodes = buildAttributeRollup(VALUES, ASSIGNED, AMOUNTS, hidden);
    expect(nodes.find((n) => n.name === "Not set")).toBeUndefined();
    expect(nodes.find((n) => n.name === "Home")!.net).toBe(-240);
    const items = AMOUNTS.map((x) => ({ categoryId: x.categoryId, name: x.name, total: x.amount, periods: {} }));
    const grouped = groupItemsByAttribute(VALUES, ASSIGNED, items, hidden);
    expect(grouped.map((n) => n.name)).not.toContain("Not set");
  });

  it("assignmentsFor splits values from hidden categories", () => {
    const r = assignmentsFor([
      { categoryId: 1, attributeId: 7, valueId: 3 },
      { categoryId: 2, attributeId: 7, valueId: null, hidden: true },
      { categoryId: 3, attributeId: 8, valueId: 4 },
    ], 7);
    expect([...r.byCategory]).toEqual([[1, 3]]);
    expect([...r.hidden]).toEqual([2]);
  });
});

describe("Reports keep the sign of spending (refunds reduce it)", () => {
  it("no spending total or row takes an absolute value", () => {
    const strip = (f: string) => readFileSync(f, "utf8").replace(/\/\/.*$/gm, "");
    const trends = strip("src/app/api/reports/trends/route.ts");
    expect(trends).not.toMatch(/Math\.abs\(val\)/);
    expect(trends).not.toMatch(/Math\.abs\(converted\)/);
    const yoy = strip("src/app/api/reports/yoy/route.ts");
    expect(yoy).not.toMatch(/Math\.abs/);
    const stmt = strip("src/app/api/reports/route.ts");
    expect(stmt).not.toMatch(/Math\.abs\(r\.total\)\)/);
    expect(stmt).not.toMatch(/s \+ Math\.abs\(r\.total\)/);
  });
});

describe("tree rules", () => {
  it("refuses a move under itself or a descendant", () => {
    expect(wouldCreateCycle(VALUES, 1, 3)).toBe(true);
    expect(wouldCreateCycle(VALUES, 2, 2)).toBe(true);
    expect(wouldCreateCycle(VALUES, 3, 4)).toBe(false);
    expect(wouldCreateCycle(VALUES, 3, null)).toBe(false);
  });

  it("paths and order follow the tree", () => {
    expect(valuePaths(VALUES).get(3)).toBe("Home › Utilities › Phone");
    expect(orderedValues(VALUES).map((r) => `${r.depth}:${r.value.name}`)).toEqual([
      "0:Food", "0:Home", "1:Utilities", "2:Phone", "0:Rental property",
    ]);
  });

  it("Group by keys", () => {
    expect(parseAttributeGroupKey("attr:12")).toBe(12);
    expect(parseAttributeGroupKey("category")).toBeNull();
    expect(parseAttributeGroupKey("attr:x")).toBeNull();
  });

  it("saved reports accept an attribute Group by", () => {
    const base = { tab: "income", date: { kind: "preset", preset: "ytd" }, period: "monthly" };
    expect(reportViewConfigSchema.safeParse({ ...base, groupBy: "attr:3" }).success).toBe(true);
    expect(reportViewConfigSchema.safeParse({ ...base, groupBy: "attr:" }).success).toBe(false);
  });
});

describe("wiring", () => {
  it("Clear All Data deletes all three tables before categories", () => {
    const src = readFileSync("src/lib/auth/queries.ts", "utf8");
    const at = (s: string) => src.indexOf(s);
    expect(at("s.categoryAttributeAssignments")).toBeGreaterThan(-1);
    expect(at("s.categoryAttributeAssignments")).toBeLessThan(at("s.categoryAttributeValues"));
    expect(at("s.categoryAttributeValues")).toBeLessThan(at("tx.delete(s.categoryAttributes)"));
    expect(at("tx.delete(s.categoryAttributes)")).toBeLessThan(at("tx.delete(s.categories)"));
  });
});

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

describeDb("category attributes (DB)", () => {
  type Handler = (args: unknown, extra: unknown) => Promise<{ content: Array<{ text: string }> }>;
  let fx: typeof import("./helpers/portfolio-fixtures");
  let store: typeof import("@/lib/category-attributes/store");
  let dbMod: typeof import("@/db");
  let queries: typeof import("@/lib/auth/queries");
  let userId = "";
  let cats: { rent: number; phone: number; salary: number } = { rent: 0, phone: 0, salary: 0 };

  beforeAll(async () => {
    fx = await import("./helpers/portfolio-fixtures");
    store = await import("@/lib/category-attributes/store");
    dbMod = await import("@/db");
    queries = await import("@/lib/auth/queries");
    await fx.bootstrapTestDb();
  });
  afterAll(async () => { await fx.shutdownTestDb(); });
  beforeEach(async () => {
    await fx.resetTestDb();
    const { db } = dbMod;
    await db.execute(sql`DELETE FROM category_attribute_assignments`);
    await db.execute(sql`DELETE FROM category_attribute_values`);
    await db.execute(sql`DELETE FROM category_attributes`);
    userId = await fx.createTestUser();
    const mk = async (type: string, name: string) => {
      const r = await db.execute(sql`INSERT INTO categories (user_id, type, "group", name_ct, name_lookup)
        VALUES (${userId}, ${type}, '', ${name}, ${`${name}-${userId}`}) RETURNING id`);
      return Number((r as unknown as { rows: { id: number }[] }).rows[0].id);
    };
    cats = { rent: await mk("E", "Rent"), phone: await mk("E", "Phone"), salary: await mk("I", "Salary") };
  });

  const tools = (key: Buffer | null) => {
    const server = new McpServer({ name: "attr-test", version: "0.0.0" });
    registerPgTools(server, dbMod.db as never, userId, key as Buffer);
    const reg = (server as unknown as { _registeredTools: Record<string, { handler: Handler }> })._registeredTools;
    return async (tool: string, args: Record<string, unknown>) => {
      const t = (await reg[tool].handler(args, {})).content[0].text;
      try { return JSON.parse(t); } catch { return { success: false, text: t }; }
    };
  };

  it("builds a tree, keeps one value per attribute, encrypts names", async () => {
    const dek = fx.TEST_DEK;
    const { id: attr } = await store.createAttribute(userId, dek, "Life area");
    await expect(store.createAttribute(userId, dek, " life AREA ")).rejects.toThrow(/already have/);
    const { id: home } = await store.addValue(userId, dek, attr, "Home", null);
    const { id: util } = await store.addValue(userId, dek, attr, "Utilities", home);
    await expect(store.addValue(userId, dek, attr, "utilities", home)).rejects.toThrow(/already at this level/);
    await store.assignCategories(userId, attr, [{ categoryId: cats.phone, valueId: util }, { categoryId: cats.rent, valueId: home }]);
    await store.assignCategories(userId, attr, [{ categoryId: cats.phone, valueId: home }]);

    const snap = await store.listAttributes(userId, dek);
    expect(snap.attributes[0].name).toBe("Life area");
    expect(snap.assignments.filter((s) => s.categoryId === cats.phone)).toEqual([
      { categoryId: cats.phone, attributeId: attr, valueId: home },
    ]);
    const raw = await dbMod.db.execute(sql`SELECT name_ct FROM category_attribute_values WHERE user_id = ${userId}`);
    expect((raw as unknown as { rows: { name_ct: string }[] }).rows.every((r) => r.name_ct.startsWith("v1:"))).toBe(true);
    expect((await store.listAttributes(userId, null)).attributes[0].name).toBeNull();
  });

  it("refuses cycles and values from another attribute; delete moves children up", async () => {
    const dek = fx.TEST_DEK;
    const { id: a } = await store.createAttribute(userId, dek, "Life area");
    const { id: b } = await store.createAttribute(userId, dek, "Need vs want");
    const { id: home } = await store.addValue(userId, dek, a, "Home", null);
    const { id: util } = await store.addValue(userId, dek, a, "Utilities", home);
    const { id: phone } = await store.addValue(userId, dek, a, "Phone", util);
    const { id: essential } = await store.addValue(userId, dek, b, "Essential", null);
    await expect(store.updateValue(userId, dek, home, { parentId: phone })).rejects.toThrow(/under itself/);
    await expect(store.addValue(userId, dek, a, "X", essential)).rejects.toThrow(/another attribute/);
    await expect(store.assignCategories(userId, a, [{ categoryId: cats.rent, valueId: essential }])).rejects.toThrow(/not found/);

    await store.assignCategories(userId, a, [{ categoryId: cats.rent, valueId: util }]);
    expect(await store.deleteValue(userId, util)).toEqual({ movedUp: 1, unassigned: 1 });
    const snap = await store.listAttributes(userId, dek);
    expect(snap.attributes.find((x) => x.id === a)!.values.find((x) => x.id === phone)!.parentId).toBe(home);
    expect(snap.assignments).toEqual([]);
  });

  it("Hide from reports is stored as hidden with no value, and can be undone", async () => {
    const dek = fx.TEST_DEK;
    const { id: a } = await store.createAttribute(userId, dek, "Life area");
    const { id: home } = await store.addValue(userId, dek, a, "Home", null);
    expect(await store.assignCategories(userId, a, [
      { categoryId: cats.rent, valueId: home },
      { categoryId: cats.salary, valueId: "hidden" },
    ])).toEqual({ assigned: 1, cleared: 0, hidden: 1 });
    let snap = await store.listAttributes(userId, dek);
    expect(snap.assignments.find((x) => x.categoryId === cats.salary)).toEqual({
      categoryId: cats.salary, attributeId: a, valueId: null, hidden: true,
    });
    await store.assignCategories(userId, a, [{ categoryId: cats.salary, valueId: home }]);
    snap = await store.listAttributes(userId, dek);
    expect(snap.assignments.find((x) => x.categoryId === cats.salary)).toEqual({ categoryId: cats.salary, attributeId: a, valueId: home });
    await expect(dbMod.db.execute(sql`INSERT INTO category_attribute_assignments (user_id, category_id, attribute_id, value_id, hidden)
      VALUES (${userId}, ${cats.phone}, ${a}, ${home}, true)`)).rejects.toThrow();
  });

  it("another user can't touch it; deleting a category or Clear All Data removes its rows", async () => {
    const dek = fx.TEST_DEK;
    const { id: a } = await store.createAttribute(userId, dek, "Life area");
    const { id: home } = await store.addValue(userId, dek, a, "Home", null);
    await store.assignCategories(userId, a, [{ categoryId: cats.rent, valueId: home }]);
    const other = await fx.createTestUser();
    await expect(store.renameAttribute(other, dek, a, "Mine")).rejects.toThrow(/not found/);
    await expect(store.assignCategories(other, a, [{ categoryId: cats.rent, valueId: home }])).rejects.toThrow(/not found/);

    await dbMod.db.execute(sql`DELETE FROM categories WHERE id = ${cats.rent}`);
    expect((await store.listAttributes(userId, dek)).assignments).toEqual([]);
    await queries.clearAllUserData(userId);
    expect((await store.listAttributes(userId, dek)).attributes).toEqual([]);
  });

  it("MCP: manage, read, and the income statement rolled up an attribute", async () => {
    const call = tools(fx.TEST_DEK);
    const created = await call("manage_category_attributes", { op: "create_attribute", name: "Life area" });
    const attr = created.data.id;
    const home = (await call("manage_category_attributes", { op: "add_value", attribute_id: attr, name: "Home" })).data.id;
    const assigned = await call("manage_category_attributes", {
      op: "assign", attribute_id: attr, assignments: [{ category_id: cats.rent, value_id: home }],
    });
    expect(assigned).toMatchObject({ success: true, data: { assigned: 1 } });
    const read = await call("get_category_attributes", {});
    expect(read.data.attributes[0].values[0]).toMatchObject({ name: "Home", path: "Home", categoryIds: [cats.rent] });

    const acct = await dbMod.db.execute(sql`INSERT INTO accounts (user_id, type, "group", currency, name_ct, name_lookup)
      VALUES (${userId}, 'A', '', 'USD', 'Chq', ${`chq-${userId}`}) RETURNING id`);
    const accountId = Number((acct as unknown as { rows: { id: number }[] }).rows[0].id);
    for (const [cat, amt] of [[cats.rent, -1000], [cats.salary, 3000]] as const) {
      await dbMod.db.execute(sql`INSERT INTO transactions (user_id, date, account_id, category_id, currency, amount, source)
        VALUES (${userId}, '2026-11-02', ${accountId}, ${cat}, 'USD', ${amt}, 'manual')`);
    }
    const stmt = await call("get_income_statement", { start_date: "2026-11-01", end_date: "2026-11-30", attribute_id: attr });
    expect(stmt.data.byAttribute.totals).toEqual({ inflow: 3000, outflow: -1000, net: 2000 });
    expect(stmt.data.byAttribute.nodes.map((n: { name: string; net: number }) => [n.name, n.net])).toEqual([
      ["Home", -1000], ["Not set", 3000],
    ]);

    const locked = tools(null);
    expect((await locked("manage_category_attributes", { op: "create_attribute", name: "X" })).success).toBe(false);
  });
});
