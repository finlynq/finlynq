/**
 * GH #544: changing an existing category's type or group. The built-in
 * Transfer and Opening Balance categories keep type R (transfers find theirs by
 * name + type, so another type would break every new transfer), a change that
 * touches existing data is announced first, and it is the same on the web, the
 * HTTP MCP tool and stdio.
 *
 * The DB part needs a scratch `*_test` database (see
 * tests/helpers/portfolio-fixtures.ts) and is skipped without one.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";

process.env.PF_JWT_SECRET = process.env.PF_JWT_SECRET ?? "test-jwt-secret-for-vitest-32chars!!";
process.env.PF_PEPPER = process.env.PF_PEPPER ?? "test-pepper-32chars-for-vitest-only!!";
process.env.PF_STAGING_KEY = process.env.PF_STAGING_KEY ?? "test-staging-key-32chars-for-vitest!";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth/require-auth", async () => {
  const { TEST_DEK } = await import("./helpers/portfolio-fixtures");
  return {
    requireAuth: vi.fn(async () => ({
      authenticated: true,
      context: { userId: session.userId, method: "passphrase", mfaVerified: false, dek: TEST_DEK, sessionId: "s" },
    })),
  };
});

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { sql } from "drizzle-orm";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import { categoryTypeChangeRefusal, describeCategoryTypeImpact } from "@/lib/categories/category-change";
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
import { createMockRequest, parseResponse } from "./helpers/api-test-utils";

const named = (name: string, type: string) => ({ type, nameLookup: nameLookup(TEST_DEK, name) });

describe("categoryTypeChangeRefusal", () => {
  it("keeps the built-in transfer categories as transfers", () => {
    expect(categoryTypeChangeRefusal(named("Transfer", "R"), "E", TEST_DEK)).toMatch(/"Transfer" has to stay a transfer/);
    expect(categoryTypeChangeRefusal(named("Opening Balance", "R"), "I", TEST_DEK)).toMatch(/opening balances/);
  });
  it("allows every other change", () => {
    expect(categoryTypeChangeRefusal(named("Balance Adjustment", "R"), "E", TEST_DEK)).toBeNull();
    expect(categoryTypeChangeRefusal(named("Dividends", "I"), "R", TEST_DEK)).toBeNull();
    expect(categoryTypeChangeRefusal(named("Transfer", "E"), "R", TEST_DEK)).toBeNull();
  });
  it("without the key, refuses only a change away from transfer", () => {
    expect(categoryTypeChangeRefusal({ type: "R", nameLookup: null }, "E", null)).toMatch(/unlocked/);
    expect(categoryTypeChangeRefusal({ type: "I", nameLookup: null }, "R", null)).toBeNull();
  });
});

describe("describeCategoryTypeImpact", () => {
  const impact = { transactions: 12, amount: 1234.56, currency: "USD", budgeted: true };
  it("says how many transactions, how much, and what happens to them", () => {
    const text = describeCategoryTypeImpact(impact, "R")!;
    expect(text).toContain("12 existing transactions ($1,234.56)");
    expect(text).toContain("no longer count them as income or expenses");
    expect(text).toContain("budget is no longer used");
  });
  it("is silent when nothing exists yet", () => {
    expect(describeCategoryTypeImpact({ ...impact, transactions: 0, budgeted: false }, "R")).toBeNull();
  });
});

describe("stdio update_category", () => {
  const src = readFileSync(path.resolve(__dirname, "../mcp-server/register-core-tools.ts"), "utf8");
  const start = src.indexOf('"update_category",');
  const handler = src.slice(start, src.indexOf("server.tool(", start));
  it("uses the shared refusal and impact, and drops the transaction cache", () => {
    expect(handler).toMatch(/categoryTypeChangeRefusal\(\{ type: before\.type, nameLookup: null \}, type, null\)/);
    expect(handler).toMatch(/describeCategoryTypeImpact/);
    expect(handler).toMatch(/categoryGroupBudgetImpact/);
    expect(handler).toMatch(/invalidateUserTxCache\(userId\)/);
    expect(handler).toMatch(/WHERE id = \? AND user_id = \?/);
  });
});

const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "");

describe.skipIf(!HAS_TEST_DB)("against a database", () => {
  let accountId: number;
  type Handler = (args: unknown, extra: unknown) => Promise<{ content: { text: string }[] }>;
  let manage: Handler;
  const call = async (args: Record<string, unknown>) => (await manage(args, { requestId: 1 })).content[0].text;

  beforeAll(async () => {
    await bootstrapTestDb();
  }, 60_000);
  afterAll(async () => {
    await shutdownTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    session.userId = await createTestUser();
    accountId = await createAccount({ userId: session.userId, name: "Chequing", currency: "USD", isInvestment: false });
    const { registerPgTools } = await import("../mcp-server/register-tools-pg");
    const { db } = await import("@/db");
    const server = new McpServer({ name: "t", version: "0.0.0" });
    registerPgTools(server, db as never, session.userId, TEST_DEK);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    manage = (server as any)._registeredTools.manage_categories.handler as Handler;
  });

  async function read(id: number) {
    const { db } = await import("@/db");
    const res = (await db.execute(sql`SELECT type, "group" FROM categories WHERE id = ${id}`)) as unknown as {
      rows: { type: string; group: string }[];
    };
    return res.rows[0];
  }
  const put = async (body: unknown) => {
    const { PUT } = await import("@/app/api/categories/route");
    return parseResponse(await PUT(createMockRequest("http://localhost:3000/api/categories", { method: "PUT", body })));
  };

  it("counts a split part in the impact, and only this category's part of the amount", async () => {
    const dividends = await createCategory({ userId: session.userId, name: "Dividends", type: "I" });
    const other = await createCategory({ userId: session.userId, name: "Other", type: "I" });
    await recordTransaction({ userId: session.userId, accountId, categoryId: dividends, currency: "USD", amount: 100 });
    const split = await recordTransaction({ userId: session.userId, accountId, categoryId: other, currency: "USD", amount: 50 });
    const { db } = await import("@/db");
    await db.execute(sql`INSERT INTO transaction_splits (transaction_id, category_id, amount) VALUES (${split}, ${dividends}, 20), (${split}, ${other}, 30)`);

    const { GET } = await import("@/app/api/categories/type-impact/route");
    const ask = (id: number) => GET(createMockRequest(`http://localhost:3000/api/categories/type-impact?id=${id}`));
    const { status, data } = await parseResponse(await ask(dividends));
    expect(status).toBe(200);
    expect(data).toMatchObject({ data: { transactions: 2, amount: 120, currency: "USD", budgeted: false } });
    expect((await ask(999_999)).status).toBe(404);
  });

  it("web: changes the type, refuses the built-in Transfer, 404s on an unknown id", async () => {
    const dividends = await createCategory({ userId: session.userId, name: "Dividends", type: "I" });
    const transfer = await createCategory({ userId: session.userId, name: "Transfer", type: "R" });
    expect((await put({ id: dividends, type: "R" })).status).toBe(200);
    expect((await read(dividends)).type).toBe("R");
    expect((await put({ id: transfer, type: "E" })).status).toBe(409);
    expect((await read(transfer)).type).toBe("R");
    // Renaming it is not a type change.
    expect((await put({ id: transfer, type: "R", name: "Transfer" })).status).toBe(200);
    expect((await put({ id: 999_999, type: "E" })).status).toBe(404);
    expect((await put({ id: 999_999, name: "Nope" })).status).toBe(404);
  });

  it("MCP: asks first when transactions exist, then changes; an unused category changes at once", async () => {
    const used = await createCategory({ userId: session.userId, name: "Dividends", type: "I" });
    const unused = await createCategory({ userId: session.userId, name: "Gifts", type: "I" });
    await recordTransaction({ userId: session.userId, accountId, categoryId: used, currency: "USD", amount: 25 });

    const asked = await call({ op: "update", id: used, type: "R" });
    expect(asked).toMatch(/1 existing transaction \(\$25\.00\).*confirm_impact: true/);
    expect((await read(used)).type).toBe("I");

    expect(JSON.parse(await call({ op: "update", id: used, type: "R", confirm_impact: true }))).toMatchObject({
      success: true,
      data: { before: { type: "I" }, after: { type: "R" } },
    });
    expect((await read(used)).type).toBe("R");

    expect(JSON.parse(await call({ op: "update", name: "Gifts", type: "E" })).success).toBe(true);
    expect((await read(unused)).type).toBe("E");
  });

  it("MCP: sets and clears the group, and never touches another field", async () => {
    const id = await createCategory({ userId: session.userId, name: "Groceries", type: "E" });
    await call({ op: "update", id, group: " Food " });
    expect(await read(id)).toEqual({ type: "E", group: "Food" });
    await call({ op: "update", id, group: null });
    expect(await read(id)).toEqual({ type: "E", group: "" });
    expect(await call({ op: "update", id })).toMatch(/Nothing to update/);
  });

  it("MCP: a group the budget has as one line needs a yes", async () => {
    const id = await createCategory({ userId: session.userId, name: "Groceries", type: "E" });
    const { db } = await import("@/db");
    await db.execute(sql`INSERT INTO budget_line_settings (user_id, group_name, by_group) VALUES (${session.userId}, 'Food', true)`);
    expect(await call({ op: "update", id, group: "Food" })).toMatch(/"Food" as one line.*confirm_impact: true/);
    await call({ op: "update", id, group: "Food", confirm_impact: true });
    expect((await read(id)).group).toBe("Food");
  });

  it("web: lists the groups the budget has as one line, and moves a category", async () => {
    const id = await createCategory({ userId: session.userId, name: "Groceries", type: "E" });
    const { db } = await import("@/db");
    await db.execute(sql`INSERT INTO budget_line_settings (user_id, group_name, by_group) VALUES (${session.userId}, 'Food', true), (${session.userId}, 'Home', false)`);
    const stranger = await createTestUser();
    await db.execute(sql`INSERT INTO budget_line_settings (user_id, group_name, by_group) VALUES (${stranger}, 'Theirs', true)`);
    const { GET } = await import("@/app/api/categories/group-budget-lines/route");
    const lines = async () => (await parseResponse(await GET(createMockRequest("http://localhost:3000/api/categories/group-budget-lines")))).data;
    expect(await lines()).toMatchObject({ data: ["Food"] });
    expect((await put({ id, group: "Food" })).status).toBe(200);
    expect(await read(id)).toEqual({ type: "E", group: "Food" });
    expect((await put({ id, group: "" })).status).toBe(200);
    expect((await read(id)).group).toBe("");
    // A budget built on single categories has no group lines.
    await db.execute(sql`INSERT INTO settings (user_id, key, value) VALUES (${session.userId}, 'budget_structure', 'leaf')`);
    expect(await lines()).toMatchObject({ data: [] });
  });

  it("MCP: refuses the built-in Transfer even when confirmed, and another user's category", async () => {
    const transfer = await createCategory({ userId: session.userId, name: "Transfer", type: "R" });
    expect(await call({ op: "update", id: transfer, type: "E", confirm_impact: true })).toMatch(/has to stay a transfer/);
    const stranger = await createTestUser();
    const theirs = await createCategory({ userId: stranger, name: "Theirs", type: "E" });
    expect(await call({ op: "update", id: theirs, type: "I", confirm_impact: true })).toMatch(/not found/);
    expect((await read(theirs)).type).toBe("E");
  });
});
