/**
 * Budget built on a category attribute (GH #509, plan/budget-attribute-rollups.md)
 * against a real database.
 *
 * One USD user in October 2026, attribute "Needs":
 *   Essential (expense side)   ← Groceries (E) 300, Rent (E) 1,000, Refunds (I) 40
 *     └ Utilities              ← Power (E) 120
 *   Earnings (income side)     ← Salary (I) 5,000
 *   Coffee (E) 50 is Not set, Gifts (E) 25 is Hidden → Not in this budget.
 *
 * DB-gated (real Postgres): runs in CI's `finlynq_test` lane.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "drizzle-orm";
import {
  TEST_DEK,
  bootstrapTestDb,
  resetTestDb,
  shutdownTestDb,
  createTestUser,
  createAccount,
  createCategory,
  recordTransaction,
} from "./helpers/portfolio-fixtures";
import { db, schema } from "@/db";
import { loadBudgetMonth } from "@/lib/budgets/load-month";
import { runBudgetFill, setBudgetCell, updateLineSettings } from "@/lib/budgets/write";
import {
  attributeBudgetImpact,
  budgetAfterAttributeDeleted,
  getBudgetStructure,
  setBudgetStructure,
} from "@/lib/budgets/structure-server";
import { readFileSync } from "node:fs";
import { addValue, assignCategories, createAttribute } from "@/lib/category-attributes/store";
import { loadForecastInputs } from "@/lib/forecast/inputs";

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

const M = "2026-10";

describeDb("budget built on a category attribute", () => {
  let userId = "";
  const ids = {} as Record<string, number>;

  beforeAll(async () => {
    await bootstrapTestDb();
  });
  afterAll(async () => {
    await shutdownTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    await db.execute(sql`DELETE FROM budget_value_amounts`);
    await db.execute(sql`DELETE FROM budget_group_amounts`);
    userId = await createTestUser();
    await db.insert(schema.settings).values({ userId, key: "display_currency", value: "USD" });
    ids.chequing = await createAccount({ userId, name: "Chequing", currency: "USD", type: "A", isInvestment: false });
    for (const [k, name, type] of [
      ["groceries", "Groceries", "E"],
      ["rent", "Rent", "E"],
      ["refunds", "Refunds", "I"],
      ["power", "Power", "E"],
      ["salary", "Salary", "I"],
      ["coffee", "Coffee", "E"],
      ["gifts", "Gifts", "E"],
    ] as const) {
      ids[k] = await createCategory({ userId, name, type });
    }
    ids.attr = (await createAttribute(userId, TEST_DEK, "Needs")).id;
    ids.essential = (await addValue(userId, TEST_DEK, ids.attr, "Essential", null)).id;
    ids.utilities = (await addValue(userId, TEST_DEK, ids.attr, "Utilities", ids.essential)).id;
    ids.earnings = (await addValue(userId, TEST_DEK, ids.attr, "Earnings", null)).id;
    await assignCategories(userId, ids.attr, [
      { categoryId: ids.groceries, valueId: ids.essential },
      { categoryId: ids.rent, valueId: ids.essential },
      { categoryId: ids.refunds, valueId: ids.essential },
      { categoryId: ids.power, valueId: ids.utilities },
      { categoryId: ids.salary, valueId: ids.earnings },
      { categoryId: ids.gifts, valueId: "hidden" },
    ]);
    const tx = (date: string, categoryId: number, amount: number) =>
      recordTransaction({ userId, accountId: ids.chequing, date, categoryId, currency: "USD", amount });
    await tx(`${M}-01`, ids.salary, 5000);
    await tx(`${M}-03`, ids.groceries, -300);
    await tx(`${M}-04`, ids.rent, -1000);
    await tx(`${M}-05`, ids.refunds, 40);
    await tx(`${M}-06`, ids.power, -120);
    await tx(`${M}-07`, ids.coffee, -50);
    await tx(`${M}-08`, ids.gifts, -25);
    await setBudgetCell(userId, "USD", `c:${ids.groceries}`, M, 400);
    await setBudgetCell(userId, "USD", `c:${ids.rent}`, M, 1000);
    await setBudgetCell(userId, "USD", `c:${ids.salary}`, M, 5000);
  });

  it("defaults to groups and stays unchanged until switched", async () => {
    expect(await getBudgetStructure(userId)).toEqual({ kind: "groups" });
    const month = await loadBudgetMonth(userId, TEST_DEK, M);
    expect(month.structure.kind).toBe("groups");
    expect(month.tree).toBeNull();
    expect(month.summary.notInBudget).toBe(0);
  });

  it("builds the tree with Not in this budget and nets refunds against spending", async () => {
    await setBudgetStructure(userId, { kind: "attribute", attributeId: ids.attr });
    // A top-level value counts as spending until its side says otherwise.
    const before = await loadBudgetMonth(userId, TEST_DEK, M);
    expect(before.tree!.spending.map((n) => n.name)).toEqual(["Earnings", "Essential"]);
    await updateLineSettings(userId, "USD", { valueId: ids.earnings }, { side: "income" }, M);
    await expect(updateLineSettings(userId, "USD", { valueId: ids.utilities }, { side: "income" }, M)).rejects.toThrow(/top-level/);
    const month = await loadBudgetMonth(userId, TEST_DEK, M);
    expect(month.structure).toMatchObject({ kind: "attribute", attributeId: ids.attr });
    const tree = month.tree!;
    expect(tree.spending.map((n) => n.name)).toEqual(["Essential"]);
    expect(tree.income.map((n) => n.name)).toEqual(["Earnings"]);
    const essential = tree.spending[0];
    // 300 + 1000 + 120 − 40 refunds.
    expect(essential.actual).toBe(1380);
    expect(essential.canBeLine).toBe(true);
    expect(tree.notInBudget.actual).toBe(75);
    expect(tree.notInBudget.categories.map((c) => [c.name, c.reason])).toEqual([
      ["Coffee", "not_set"],
      ["Gifts", "hidden"],
    ]);
    // Cash flow counts the unbudgeted spending: 5040 received − 1420 spent − 75.
    expect(month.summary.netCashFlow).toBe(round2(5040 - 1420 - 75));
    // Income categories inside an expense branch stay income lines, never "overspent".
    const refunds = month.income.flatMap((g) => g.lines).find((l) => l.categoryId === ids.refunds);
    expect(refunds).toBeTruthy();
  });

  it("budgets a value as one line: category budgets move into it, one line per branch", async () => {
    await setBudgetStructure(userId, { kind: "attribute", attributeId: ids.attr });
    await setBudgetCell(userId, "USD", `c:${ids.refunds}`, M, 40);
    const res = await updateLineSettings(userId, "USD", { valueId: ids.essential }, { byGroup: true }, M);
    // Groceries + Rent move; Refunds (income, the other direction) keeps its budget.
    expect(res.movedBudgets).toBe(2);
    const kept = await db.execute(sql`SELECT amount FROM budgets WHERE user_id = ${userId} AND category_id = ${ids.refunds} AND month = ${M}`);
    expect(((kept as unknown as { rows?: unknown[] }).rows ?? (kept as unknown as unknown[])).length).toBe(1);
    await expect(updateLineSettings(userId, "USD", { valueId: ids.utilities }, { byGroup: true }, M)).rejects.toThrow(/above this one/);
    const month = await loadBudgetMonth(userId, TEST_DEK, M);
    const line = month.spending.find((g) => g.key === `v:${ids.essential}`)!;
    expect(line.byGroup).toBe(true);
    expect(line.budgeted).toBe(1400);
    expect(line.actual).toBe(1380);
    expect(line.left).toBe(20);
    // Refunds now count inside the value line, not as an income line.
    expect(month.income.flatMap((g) => g.lines).some((l) => l.categoryId === ids.refunds)).toBe(false);
    await setBudgetCell(userId, "USD", `v:${ids.essential}`, M, 1300);
    const after = await loadBudgetMonth(userId, TEST_DEK, M);
    expect(after.spending.find((g) => g.key === `v:${ids.essential}`)!.status).toBe("over");
  });

  it("warns before editing the attribute the budget is built on, and only that one", async () => {
    expect(await attributeBudgetImpact(userId, { attributeId: ids.attr }, "assign")).toBeNull();
    await setBudgetStructure(userId, { kind: "attribute", attributeId: ids.attr });
    expect(await attributeBudgetImpact(userId, { attributeId: ids.attr }, "assign")).toMatch(/built on this attribute/);
    expect(await attributeBudgetImpact(userId, { valueId: ids.utilities }, "delete_value")).toMatch(/deletes its line/);
    await budgetAfterAttributeDeleted(userId, ids.attr);
    expect(await getBudgetStructure(userId)).toEqual({ kind: "leaf" });
    // The gates test the confirm VALUE: zod drops an absent optional key, so a
    // key-presence check never fires (found on dev).
    const route = readFileSync("src/app/api/category-attributes/route.ts", "utf8");
    const mcp = readFileSync("mcp-server/tools/category-attributes.ts", "utf8");
    expect(route).not.toContain('"confirmBudget" in body');
    expect(mcp).not.toContain('"confirm_budget_impact" in input');
  });

  it("refuses a value line outside the attribute structure, and group lines outside groups", async () => {
    await expect(setBudgetCell(userId, "USD", `v:${ids.essential}`, M, 10)).rejects.toThrow(/isn't built on/);
    await setBudgetStructure(userId, { kind: "leaf" });
    await expect(updateLineSettings(userId, "USD", { group: "Food" }, { byGroup: true }, M)).rejects.toThrow(/category groups/);
  });

  it("leaf structure views by an attribute without value lines", async () => {
    await setBudgetStructure(userId, { kind: "leaf" });
    await updateLineSettings(userId, "USD", { valueId: ids.earnings }, { side: "income" }, M);
    await expect(updateLineSettings(userId, "USD", { valueId: ids.essential }, { byGroup: true }, M)).rejects.toThrow(/isn't built on/);
    const month = await loadBudgetMonth(userId, TEST_DEK, M, null, { viewAttributeId: ids.attr });
    expect(month.structure.kind).toBe("leaf");
    expect(month.tree?.asStructure).toBe(false);
    const essential = month.tree!.spending[0];
    expect(essential.canBeLine).toBe(false);
    expect(essential.budgeted).toBe(1400);
    // The leaf budget's own totals don't depend on the view.
    expect(month.summary.notInBudget).toBe(0);
  });

  it("fill and forecast follow the structure; forecast keeps a Not in this budget line", async () => {
    await setBudgetStructure(userId, { kind: "attribute", attributeId: ids.attr });
    await updateLineSettings(userId, "USD", { valueId: ids.essential }, { byGroup: true }, M);
    const preview = await runBudgetFill(userId, TEST_DEK, {
      months: ["2027-01"],
      source: { kind: "fixed", amount: 100 },
      overwrite: true,
      scope: { kind: "all" },
      section: "spending",
      preview: true,
    });
    expect(preview.rows.map((r) => r.key)).toContain(`v:${ids.essential}`);
    expect(preview.rows.map((r) => r.key)).not.toContain(`c:${ids.groceries}`);
    const inputs = await loadForecastInputs(userId, TEST_DEK, {});
    const keys = inputs.lines.map((l) => l.key);
    expect(keys).toContain(`v:${ids.essential}`);
    expect(keys).toContain("nib");
    expect(keys).not.toContain(`c:${ids.rent}`);
  });
});

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
