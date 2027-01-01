/**
 * A backup must restore into ANY account, at any size (GH #550, GH #551).
 *
 * Every account has its own random key, so a backup is only portable when the
 * export writes readable text and the restore encrypts it again under the
 * destination's key. Names were the gap: accounts, categories, holdings,
 * loans, goals and subscriptions keep them in `*_ct` / `*_lookup` columns the
 * export passed straight through, so a restore into a new account (or into
 * the same one after a password reset) showed blank names.
 *
 * The same round trip pins the links a restore has to renumber: a transaction
 * to its holding, a loan to its interest category, a rule to its accounts and
 * categories, and the saved account lists in settings.
 *
 * Size: one INSERT holds at most 65,535 values in Postgres and a very long
 * VALUES list overflows the stack while Drizzle builds it, so rows go in
 * batches. Still one database transaction.
 *
 * These tests run the real export route into the real restore route.
 *
 * DB-gated (real Postgres): runs in CI's `finlynq_test` lane.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";

const auth = vi.hoisted(() => ({ userId: "", dek: null as Buffer | null }));
vi.mock("@/lib/auth/require-auth", () => ({
  requireAuth: vi.fn(async () => ({
    authenticated: true,
    context: { userId: auth.userId, method: "passphrase", mfaVerified: false, dek: auth.dek, sessionId: "s1" },
  })),
}));
vi.mock("@/lib/auth/require-encryption", () => ({
  requireEncryption: vi.fn(async () => ({ ok: true, userId: auth.userId, dek: auth.dek, sessionId: "s1" })),
}));
vi.mock("@/lib/server-logger", async (importOriginal) => ({
  // The rest stays real: a query over 2 s goes through the slow-query logger.
  ...(await importOriginal<typeof import("@/lib/server-logger")>()),
  logServerError: vi.fn(async () => {}),
}));

import {
  TEST_DEK,
  bootstrapTestDb,
  resetTestDb,
  shutdownTestDb,
  createTestUser,
  createAccount,
  createCategory,
  createHolding,
  recordTransaction,
} from "./helpers/portfolio-fixtures";
import { PORTABLE_SECTIONS, portableTextFields } from "@/lib/backup/portable";
import { NAMED_ENCRYPTED_FIELDS, buildNameFields, decryptName, nameLookup } from "@/lib/crypto/encrypted-columns";
import { USER_ENCRYPTED_COLUMNS } from "@/lib/crypto/user-encrypted-registry";
import { encryptField, generateDEK, tryDecryptField } from "@/lib/crypto/envelope";
import { decryptRuleFields, encryptRuleFields } from "@/lib/rules/crypto";
import { db, schema } from "@/db";
import { POST } from "@/app/api/data/import/route";
import { GET } from "@/app/api/data/export/route";

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

const DEK_A = TEST_DEK;

type Backup = { version: string; data: Record<string, Record<string, unknown>[]> };

function as(userId: string, dek: Buffer) {
  auth.userId = userId;
  auth.dek = dek;
}

async function exportBackup(userId: string, dek: Buffer): Promise<Backup> {
  as(userId, dek);
  const res = await GET(new NextRequest("http://localhost:3000/api/data/export"));
  expect(res.status).toBe(200);
  return (await res.json()) as Backup;
}

async function restore(userId: string, dek: Buffer, backup: unknown, confirm = true) {
  as(userId, dek);
  const res = await POST(
    new NextRequest("http://localhost:3000/api/data/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ backup, confirm }),
    }),
  );
  return { status: res.status, body: await res.json() };
}

/** An account with one of everything that carries a name, a note or a link. */
async function seedSource(userId: string) {
  const enc = (v: string) => encryptField(DEK_A, v);
  const chequing = await createAccount({ userId, name: "Example checking", currency: "CAD", type: "A", isInvestment: false });
  await db
    .update(schema.accounts)
    .set({ ...buildNameFields(DEK_A, { alias: "1234" }), note: enc("joint account") })
    .where(eq(schema.accounts.id, chequing));
  const broker = await createAccount({ userId, name: "Example broker", currency: "USD" });
  const broker2 = await createAccount({ userId, name: "Second broker", currency: "USD" });
  const loanAcct = await createAccount({ userId, name: "Car loan account", currency: "CAD", type: "L", isInvestment: false });
  const groceries = await createCategory({ userId, name: "Groceries", type: "E" });
  const interest = await createCategory({ userId, name: "Loan interest", type: "E" });
  await db.update(schema.categories).set({ note: enc("weekly shop") }).where(eq(schema.categories.id, groceries));

  const fund = await createHolding({ userId, accountId: broker, name: "Example fund", symbol: "EXF", currency: "USD" });
  const cash = await createHolding({ userId, accountId: broker, name: "Cash USD", symbol: null, currency: "USD" });
  await recordTransaction({ userId, accountId: chequing, categoryId: groceries, currency: "CAD", amount: -12.5, date: "2026-01-05", payee: enc("Grocer") ?? "" });
  await recordTransaction({ userId, accountId: broker, currency: "USD", amount: 100, quantity: 10, portfolioHoldingId: fund, date: "2026-01-06" });
  await recordTransaction({ userId, accountId: broker, currency: "USD", amount: 5, portfolioHoldingId: cash, relatedHoldingId: fund, date: "2026-01-07" });
  // The same position also held in a second account: visible there only
  // through a holding_accounts row.
  await db.insert(schema.holdingAccounts).values({ holdingId: fund, accountId: broker2, userId, qty: 0, costBasis: 0, isPrimary: false });
  await recordTransaction({ userId, accountId: broker2, currency: "USD", amount: 50, quantity: 4, portfolioHoldingId: fund, date: "2026-01-08" });

  await db.insert(schema.loans).values({
    userId, type: "auto", accountId: loanAcct, currency: "CAD", principal: 1000, annualRate: 5, termMonths: 12,
    startDate: "2026-01-01", interestCategoryId: interest, note: enc("dealer plan"),
    ...buildNameFields(DEK_A, { name: "Car loan" }),
  } as typeof schema.loans.$inferInsert);
  await db.insert(schema.goals).values({
    userId, type: "savings", targetAmount: 500, currency: "CAD", note: enc("by summer"),
    ...buildNameFields(DEK_A, { name: "Trip" }),
  } as typeof schema.goals.$inferInsert);
  await db.insert(schema.subscriptions).values({
    userId, amount: 9, currency: "CAD", frequency: "monthly", categoryId: groceries, nextDate: "2026-02-01", notes: enc("family plan"),
    ...buildNameFields(DEK_A, { name: "Streaming" }),
  } as typeof schema.subscriptions.$inferInsert);
  const rule = encryptRuleFields(DEK_A, {
    name: "Groceries rule",
    conditions: { all: [{ field: "payee", op: "contains", value: "grocer" }, { field: "account", op: "is", accountId: chequing }] },
    actions: [{ kind: "set_category", categoryId: groceries }, { kind: "set_tags", tags: "food" }],
  } as Parameters<typeof encryptRuleFields>[1]);
  await db.insert(schema.transactionRules).values({ userId, name: rule.name!, conditions: rule.conditions, actions: rule.actions, createdAt: "2026-01-01" });

  await db.insert(schema.settings).values([
    { userId, key: "reconcile_hidden_accounts", value: JSON.stringify([chequing]) },
    { userId, key: "connector:simplefin:mapping", value: JSON.stringify({ accountMap: { ext1: chequing, gone: 999999 }, categoryMap: { c1: groceries }, transferCategoryId: groceries, openingBalanceCategoryId: null, lastSyncedAt: null }) },
    { userId, key: "connector:simplefin:credentials", value: enc('{"accessUrl":"x"}')! },
    { userId, key: `auto_sweep_cursor:${chequing}`, value: "2026-01-05|x" },
    { userId, key: "display_currency", value: "CAD" },
  ]);
  // A statement that came through the import queue: a batch, a bank row that
  // remembers the staged import, and the balance it reported.
  const staged = randomUUID();
  await db.insert(schema.stagedImports).values({ id: staged, userId, source: "upload", boundAccountId: chequing, expiresAt: new Date("2030-01-01") } as typeof schema.stagedImports.$inferInsert);
  const [batch] = await db
    .insert(schema.bankUploadBatches)
    .values({ userId, accountId: chequing, source: "upload", mode: "detailed", stagedImportId: staged, filename: enc("jan.csv"), encryptionTier: "user" } as typeof schema.bankUploadBatches.$inferInsert)
    .returning({ id: schema.bankUploadBatches.id });
  await db.insert(schema.bankTransactions).values({
    userId, accountId: chequing, date: "2026-01-05", amount: -12.5, currency: "CAD", payee: enc("Grocer"), importHash: "h1", source: "import",
    encryptionTier: "user", sourceFilenames: [enc("jan.csv")!], uploadBatchId: batch.id, originalStagedImportId: staged,
  } as unknown as typeof schema.bankTransactions.$inferInsert);
  await db.insert(schema.bankDailyBalances).values({
    userId, accountId: chequing, date: "2026-01-31", balance: 87.5, currency: "CAD", source: "csv_column", sourceFilenames: [enc("jan.csv")!], uploadBatchId: batch.id,
  } as unknown as typeof schema.bankDailyBalances.$inferInsert);
  return { chequing, broker, broker2, groceries, interest, fund, cash };
}

/** Everything a person would read after the restore, decrypted with `dek`. */
async function readable(userId: string, dek: Buffer) {
  const own = <T extends { userId: unknown }>(t: T) => eq(t.userId as never, userId);
  const name = (r: { nameCt: string | null }) => decryptName(r.nameCt, dek, null);
  const text = (v: string | null) => (v == null ? null : tryDecryptField(dek, v));
  const accounts = await db.select().from(schema.accounts).where(own(schema.accounts)).orderBy(asc(schema.accounts.id));
  const categories = await db.select().from(schema.categories).where(own(schema.categories)).orderBy(asc(schema.categories.id));
  const holdings = await db.select().from(schema.portfolioHoldings).where(own(schema.portfolioHoldings)).orderBy(asc(schema.portfolioHoldings.id));
  const loans = await db.select().from(schema.loans).where(own(schema.loans));
  const goals = await db.select().from(schema.goals).where(own(schema.goals));
  const subs = await db.select().from(schema.subscriptions).where(own(schema.subscriptions));
  const rules = await db.select().from(schema.transactionRules).where(own(schema.transactionRules));
  const txs = await db.select().from(schema.transactions).where(own(schema.transactions)).orderBy(asc(schema.transactions.date));
  const bankRows = await db.select().from(schema.bankTransactions).where(own(schema.bankTransactions));
  const balances = await db.select().from(schema.bankDailyBalances).where(own(schema.bankDailyBalances));
  const batches = await db.select().from(schema.bankUploadBatches).where(own(schema.bankUploadBatches));
  const batchFile = new Map(batches.map((b) => [b.id, text(b.filename)]));
  const pairs = await db.select().from(schema.holdingAccounts).where(own(schema.holdingAccounts));
  const settings = await db.select().from(schema.settings).where(own(schema.settings));
  const acctName = new Map(accounts.map((a) => [a.id, name(a)]));
  const catName = new Map(categories.map((c) => [c.id, name(c)]));
  const holdName = new Map(holdings.map((h) => [h.id, name(h)]));
  return {
    raw: { accounts, categories, holdings, loans, goals, subs, rules, txs, settings },
    accounts: accounts.map((a) => ({ name: name(a), alias: decryptName(a.aliasCt, dek, null), note: a.note ? text(a.note) : "" })),
    categories: categories.map((c) => ({ name: name(c), note: c.note ? text(c.note) : "" })),
    holdings: holdings.map((h) => ({ name: name(h), symbol: decryptName(h.symbolCt, dek, null) })),
    loans: loans.map((l) => ({ name: name(l), note: text(l.note), interest: catName.get(l.interestCategoryId ?? -1) ?? null })),
    goals: goals.map((g) => ({ name: name(g), note: text(g.note) })),
    subs: subs.map((s) => ({ name: name(s), notes: text(s.notes) })),
    rules: rules.map((r) => {
      const d = decryptRuleFields(dek, { name: r.name, conditions: r.conditions as never, actions: r.actions as never });
      return { name: d.name, conditions: d.conditions, actions: d.actions, isActive: r.isActive };
    }),
    txs: txs.map((t) => ({
      account: acctName.get(t.accountId ?? -1), payee: t.payee ? text(t.payee) : "",
      holding: holdName.get(t.portfolioHoldingId ?? -1) ?? null, related: holdName.get(t.relatedHoldingId ?? -1) ?? null,
    })),
    bank: bankRows.map((b) => ({ account: acctName.get(b.accountId ?? -1), payee: text(b.payee), files: b.sourceFilenames?.map(text), batch: batchFile.get(b.uploadBatchId ?? "") })),
    balances: balances.map((b) => ({ account: acctName.get(b.accountId), balance: b.balance, files: b.sourceFilenames?.map(text), batch: batchFile.get(b.uploadBatchId ?? "") })),
    pairs: pairs.map((p) => `${holdName.get(p.holdingId)} @ ${acctName.get(p.accountId)}`).sort(),
    settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  };
}

describe("what a backup makes readable", () => {
  it("covers every encrypted column and name the app registers", () => {
    const covered = new Set(PORTABLE_SECTIONS.flatMap((s) => portableTextFields(s).map((f) => `${s}.${f}`)));
    const camel = (t: string) => t.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
    for (const { table, column } of USER_ENCRYPTED_COLUMNS) expect(covered, `${table}.${column}`).toContain(`${camel(table)}.${column}`);
    for (const section of Object.keys(NAMED_ENCRYPTED_FIELDS)) expect(PORTABLE_SECTIONS).toContain(section);
  });
});

describeDb("a backup restores into any account (GH #551)", () => {
  let source = "";
  let ids: Awaited<ReturnType<typeof seedSource>>;

  beforeAll(bootstrapTestDb);
  afterAll(shutdownTestDb);
  beforeEach(async () => {
    await resetTestDb();
    await db.delete(schema.settings);
    await db.delete(schema.transactionRules);
    source = await createTestUser();
    ids = await seedSource(source);
  });

  // Each link below is renumbered or cleared in the restore route. A new one
  // passed through as it is in the file breaks every restore, or points at
  // somebody else's row. Handle it there first, then add it here.
  it("knows every link between restored tables", async () => {
    const res = await db.execute(sql`
      SELECT c.conrelid::regclass::text || '.' || a.attname AS link
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid <> 'users'::regclass`);
    const restored = new Set([
      ...Object.keys((await exportBackup(source, DEK_A)).data).map((s) => s.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`)),
      "holding_accounts",
    ]);
    const links = (res.rows as { link: string }[]).map((r) => r.link).filter((l) => restored.has(l.split(".")[0]));
    expect([...new Set(links)].sort()).toEqual([
      "bank_daily_balances.account_id", "bank_daily_balances.upload_batch_id",
      "bank_transactions.account_id", "bank_transactions.original_staged_import_id", "bank_transactions.upload_batch_id",
      "bank_upload_batches.account_id", "bank_upload_batches.staged_import_id", "bank_upload_batches.template_id",
      "budget_templates.category_id", "budgets.category_id",
      "goal_accounts.account_id", "goal_accounts.goal_id", "goals.account_id",
      "holding_accounts.account_id", "holding_accounts.holding_id",
      "loans.account_id", "loans.interest_category_id",
      "portfolio_holdings.account_id", "portfolio_holdings.security_id",
      "recurring_transactions.account_id", "recurring_transactions.category_id",
      "snapshots.account_id", "subscriptions.account_id", "subscriptions.category_id",
      "transaction_bank_links.bank_transaction_id", "transaction_bank_links.transaction_id",
      "transaction_splits.account_id", "transaction_splits.category_id", "transaction_splits.transaction_id",
      "transactions.account_id", "transactions.bank_transaction_id", "transactions.category_id",
      "transactions.portfolio_holding_id", "transactions.related_holding_id",
    ]);
  });

  it("the file holds readable names and no ciphertext outside saved credentials", async () => {
    const backup = await exportBackup(source, DEK_A);
    expect(backup.data.accounts.map((a) => a.name)).toContain("Example checking");
    expect(backup.data.portfolioHoldings.map((h) => h.symbol)).toContain("EXF");
    const { settings, ...rest } = backup.data;
    expect(JSON.stringify(rest)).not.toContain("v1:");
    expect(JSON.stringify(rest)).not.toMatch(/"(name|alias|symbol)Lookup"/);
    // Bank credentials stay encrypted in the file.
    expect(settings.find((s) => s.key === "connector:simplefin:credentials")?.value).toMatch(/^v1:/);
  });

  it("restores every name, note and link into a new account with its own key", async () => {
    const before = await readable(source, DEK_A);
    const backup = await exportBackup(source, DEK_A);
    const target = await createTestUser();
    const dekB = generateDEK();

    const res = await restore(target, dekB, backup);
    expect(res.body).toMatchObject({ success: true });

    const after = await readable(target, dekB);
    for (const part of ["accounts", "categories", "holdings", "loans", "goals", "subs", "txs", "pairs", "bank", "balances"] as const) {
      expect(after[part], part).toEqual(before[part]);
    }
    expect(after.accounts[0]).toEqual({ name: "Example checking", alias: "1234", note: "joint account" });
    expect(after.pairs).toContain("Example fund @ Second broker");
    expect(after.bank).toEqual([{ account: "Example checking", payee: "Grocer", files: ["jan.csv"], batch: "jan.csv" }]);
    expect(after.balances).toEqual([{ account: "Example checking", balance: 87.5, files: ["jan.csv"], batch: "jan.csv" }]);

    // Lookups are rebuilt under the new key, so search and "already exists" work.
    const chequing = after.raw.accounts.find((a) => decryptName(a.nameCt, dekB, null) === "Example checking")!;
    const groceries = after.raw.categories.find((c) => decryptName(c.nameCt, dekB, null) === "Groceries")!;
    expect(chequing.nameLookup).toBe(nameLookup(dekB, "Example checking"));

    // Rules point at the restored rows.
    expect(after.rules).toEqual([
      {
        name: "Groceries rule",
        isActive: true,
        conditions: { all: [{ field: "payee", op: "contains", value: "grocer" }, { field: "account", op: "is", accountId: chequing.id }] },
        actions: [{ kind: "set_category", categoryId: groceries.id }, { kind: "set_tags", tags: "food" }],
      },
    ]);
    expect(after.raw.rules[0].name).toMatch(/^v1:/);

    // Settings that hold ids are renumbered; what can't carry over is left out.
    expect(JSON.parse(after.settings.reconcile_hidden_accounts)).toEqual([chequing.id]);
    expect(JSON.parse(after.settings["connector:simplefin:mapping"])).toMatchObject({
      accountMap: { ext1: chequing.id }, categoryMap: { c1: groceries.id }, transferCategoryId: groceries.id,
    });
    expect(after.settings.display_currency).toBe("CAD");
    expect(after.settings["connector:simplefin:credentials"]).toBeUndefined();
    expect(Object.keys(after.settings).filter((k) => k.startsWith("auto_sweep_cursor:"))).toEqual([]);

    // The source is untouched.
    expect((await readable(source, DEK_A)).accounts).toEqual(before.accounts);
  });

  it("restores investments into the account they came from", async () => {
    const before = await readable(source, DEK_A);
    const res = await restore(source, DEK_A, await exportBackup(source, DEK_A));
    expect(res.body).toMatchObject({ success: true });
    const after = await readable(source, DEK_A);
    expect(after.txs).toEqual(before.txs);
    expect(after.pairs).toEqual(before.pairs);
    expect(after.raw.holdings.map((h) => h.id)).not.toContain(ids.fund);
    expect(after.settings["connector:simplefin:credentials"]).toBeDefined();
    // Purchase lots aren't in the file; they are rebuilt from the trades.
    const lots = await db.select().from(schema.holdingLots).where(eq(schema.holdingLots.userId, source));
    expect(lots.length).toBeGreaterThan(0);
  });

  it("switches off a rule whose account or category is not in the file", async () => {
    await db.update(schema.transactionRules).set({ actions: [{ kind: "set_category", categoryId: 987654 }] }).where(eq(schema.transactionRules.userId, source));
    const target = await createTestUser();
    const dekB = generateDEK();
    expect((await restore(target, dekB, await exportBackup(source, DEK_A))).status).toBe(200);
    const [rule] = (await readable(target, dekB)).rules;
    expect(rule.isActive).toBe(false);
    expect(rule.actions).toEqual([{ kind: "set_category", categoryId: 0 }]);
  });

  it("still restores an older file into the same account, and warns for another one", async () => {
    // Files written before this fix carry the stored columns as they were.
    const file = await exportBackup(source, DEK_A);
    const rows = await readable(source, DEK_A);
    const old = {
      ...file,
      data: {
        ...file.data,
        accounts: JSON.parse(JSON.stringify(rows.raw.accounts)),
        categories: JSON.parse(JSON.stringify(rows.raw.categories)),
        transactionRules: JSON.parse(JSON.stringify(rows.raw.rules)),
      },
    };

    expect((await restore(source, DEK_A, old, false)).body.unreadable).toEqual({ names: 0, texts: 0 });
    expect((await restore(source, DEK_A, old)).status).toBe(200);
    expect((await readable(source, DEK_A)).accounts).toEqual(rows.accounts);

    const target = await createTestUser();
    const dekB = generateDEK();
    const preview = await restore(target, dekB, old, false);
    // 4 account names + 1 alias + 2 category names; 2 notes and a rule's
    // name, condition text and tags.
    expect(preview.body.unreadable).toEqual({ names: 7, texts: 5 });
    expect((await restore(target, dekB, old)).status).toBe(200);
    const after = await readable(target, dekB);
    expect(after.accounts.map((a) => a.name)).toContain(`Account ${ids.chequing}`);
    expect(after.categories.map((c) => c.name)).toContain(`Category ${ids.groceries}`);
    expect(JSON.stringify(after.raw.accounts)).not.toContain(rows.raw.accounts[0].nameCt);
    // A rule that lost its text is kept switched off: run as it was, it would
    // tag transactions with ciphertext.
    expect(after.rules).toMatchObject([{ name: "Rule", isActive: false, actions: [{ kind: "set_category" }, { kind: "set_tags", tags: "" }] }]);
  });
});

describeDb("a large backup restores (GH #550)", () => {
  const ROWS = 12_000;
  let userId = "";

  beforeAll(bootstrapTestDb);
  afterAll(shutdownTestDb);
  beforeEach(async () => {
    await resetTestDb();
    userId = await createTestUser();
  });

  function bigBackup(lastCategoryId = 2, rows = ROWS) {
    const day = (i: number) => `20${String(10 + (i % 15)).padStart(2, "0")}-01-${String(1 + (i % 28)).padStart(2, "0")}`;
    return {
      version: "1.0",
      exportedAt: "2027-01-01T00:00:00.000Z",
      data: {
        accounts: [{ id: 1, type: "A", group: "", currency: "CAD", isInvestment: false, name: "Everyday" }],
        categories: [{ id: 2, type: "E", group: "", name: "Food" }],
        transactions: Array.from({ length: rows }, (_, i) => ({
          id: 10_000 + i, accountId: 1, categoryId: i === rows - 1 ? lastCategoryId : 2, date: day(i), amount: -(i + 1),
          currency: "CAD", payee: `Shop ${i}`, note: "", tags: "", quantity: null, importHash: null,
          createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z", source: "manual",
        })),
        // Two splits on every tenth transaction, including the last batch.
        transactionSplits: Array.from({ length: Math.floor(rows / 10) }, (_, i) => i * 10).flatMap((i) => [
          { id: 2 * i, transactionId: 10_000 + i, categoryId: 2, accountId: null, amount: -(i + 1) + 0.25, note: "a" },
          { id: 2 * i + 1, transactionId: 10_000 + i, categoryId: 2, accountId: null, amount: -0.25, note: "b" },
        ]),
      },
    };
  }

  it("keeps every row, and each split on its own transaction", async () => {
    const res = await restore(userId, TEST_DEK, bigBackup());
    expect(res.body).toMatchObject({ success: true });
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.transactions).where(eq(schema.transactions.userId, userId));
    expect(n).toBe(ROWS);
    // Amounts are unique per transaction, so a split on the wrong parent
    // would not add up to it.
    const wrong = await db.execute(sql`
      SELECT t.id FROM transactions t JOIN transaction_splits s ON s.transaction_id = t.id
      WHERE t.user_id = ${userId} GROUP BY t.id, t.amount
      HAVING ABS(SUM(s.amount) - t.amount) > 0.001 OR COUNT(*) <> 2`);
    expect((wrong as unknown as { rows: unknown[] }).rows).toEqual([]);
    const [{ s }] = await db.select({ s: sql<number>`count(*)::int` }).from(schema.transactionSplits);
    expect(s).toBe(ROWS / 5);
  }, 120_000);

  it("restores over an account that is already that large, and exports it", async () => {
    expect((await restore(userId, TEST_DEK, bigBackup())).status).toBe(200);
    const again = await exportBackup(userId, TEST_DEK);
    expect(again.data.transactions).toHaveLength(ROWS);
    expect(again.data.transactionSplits).toHaveLength(ROWS / 5);
    expect((await restore(userId, TEST_DEK, bigBackup(2, 5))).status).toBe(200);
    const left = await db.select({ id: schema.transactions.id }).from(schema.transactions).where(eq(schema.transactions.userId, userId));
    expect(left).toHaveLength(5);
  }, 120_000);

  it("changes nothing when a row in the last batch is rejected by the database", async () => {
    const acct = await createAccount({ userId, name: "Kept", currency: "CAD", type: "A", isInvestment: false });
    await recordTransaction({ userId, accountId: acct, currency: "CAD", amount: 1 });
    const backup = bigBackup();
    (backup.data.transactions[ROWS - 1] as Record<string, unknown>).date = null;
    const res = await restore(userId, TEST_DEK, backup);
    expect(res.status).toBe(500);
    const rows = await db.select({ amount: schema.transactions.amount }).from(schema.transactions).where(and(eq(schema.transactions.userId, userId)));
    expect(rows).toEqual([{ amount: 1 }]);
  }, 120_000);
});
