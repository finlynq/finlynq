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
 * The sections added later (attributes, budget extras, scenarios, views, icons,
 * securities, lots, email rules) are compared as a whole: `resolved` writes each
 * link as the name it points at, so a wrong or dropped one shows as a
 * difference. A file without those sections leaves the account its own.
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
vi.setConfig({ testTimeout: 30_000 });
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
import { encryptEmailRuleFields } from "@/lib/email-rules/crypto";
import { MORE_SECTIONS } from "@/lib/backup/more-sections";
import { decryptRuleFields, encryptRuleFields } from "@/lib/rules/crypto";
import { db, schema } from "@/db";
import { POST } from "@/app/api/data/import/route";
import { GET } from "@/app/api/data/export/route";

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

const DEK_A = TEST_DEK;

type Backup = { version: string; data: Record<string, Record<string, unknown>[]> };

function as(userId: string, dek: Buffer | null) {
  auth.userId = userId;
  auth.dek = dek;
}

async function exportBackup(userId: string, dek: Buffer | null): Promise<Backup> {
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

const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** One of everything beyond the ledger, with links between them. */
async function seedMore(userId: string, ids: Awaited<ReturnType<typeof seedSource>>) {
  const { chequing, broker, broker2, groceries, interest, fund, cash } = ids;
  const enc = (v: string) => encryptField(DEK_A, v)!;
  const json = (v: unknown) => enc(JSON.stringify(v));
  const named = (name: string) => buildNameFields(DEK_A, { name }) as { nameCt: string; nameLookup: string };
  const idOf = async (rows: PromiseLike<{ id: number }[]>) => (await rows)[0].id;

  const purpose = await idOf(db.insert(schema.categoryAttributes).values({ userId, ...named("Purpose") }).returning());
  // The child is the older row: only its parent link says who goes first.
  const housing = await idOf(db.insert(schema.categoryAttributeValues).values({ userId, attributeId: purpose, ...named("Housing") }).returning());
  const needs = await idOf(db.insert(schema.categoryAttributeValues).values({ userId, attributeId: purpose, ...named("Needs") }).returning());
  await db.update(schema.categoryAttributeValues).set({ parentId: needs }).where(eq(schema.categoryAttributeValues.id, housing));
  await db.insert(schema.categoryAttributeAssignments).values([
    { userId, categoryId: groceries, attributeId: purpose, valueId: housing },
    { userId, categoryId: interest, attributeId: purpose, valueId: null, hidden: true },
  ]);

  await db.insert(schema.budgetGroupAmounts).values({ userId, groupName: "Living", month: "2026-02", amount: 900, currency: "CAD" });
  await db.insert(schema.budgetValueAmounts).values({ userId, attributeValueId: housing, month: "2026-02", amount: 700, currency: "CAD", override: true });
  await db.insert(schema.budgetLineSettings).values([
    { userId, categoryId: groceries, rollover: true, rolloverNegative: "reset" },
    { userId, attributeValueId: needs, budgetSide: "expense" },
    { userId, groupName: "Living", excluded: true },
  ]);
  await db.insert(schema.budgetCarryoverSets).values({ userId, categoryId: groceries, month: "2026-02", amount: 40, currency: "CAD" });
  await db.insert(schema.budgetRules).values({ userId, attributeValueId: housing, amount: 700, currency: "CAD", startMonth: "2026-02" });

  const doc = (parent: unknown) => ({
    parent,
    lines: [{ key: `c:${groceries}`, monthly: 5 }, { key: `v:${housing}` }, { key: "g:Living" }],
    events: [
      // A label is the user's text, also when it looks like a key.
      { id: "e1", label: `c:${groceries}`, accountId: chequing, loanKey: `debt:${chequing}`, stopLineKeys: [`n:${needs}`, "nib"] },
      { id: "e2", label: "None", loanKey: "debt:0", accountId: null },
    ],
  });
  const variant = await idOf(db.insert(schema.forecastScenarios).values({ userId, ...named("Variant"), docCt: json(doc({ type: "builtin" })) }).returning());
  const plan = await idOf(db.insert(schema.forecastScenarios).values({ userId, ...named("Plan"), docCt: json(doc({ type: "builtin" })), version: 3 }).returning());
  await db.update(schema.forecastScenarios).set({ parentId: plan, docCt: json(doc({ type: "scenario", id: plan })) }).where(eq(schema.forecastScenarios.id, variant));
  await db.insert(schema.forecastSnapshots).values({
    userId, scenarioId: plan, ...named("January"), resultCt: json({ lines: [{ key: `c:${groceries}`, total: 12 }], warnings: [{ ref: `debt:${chequing}` }] }),
    configCt: json(doc({ type: "builtin" })), resultSchemaVersion: 1, engineVersion: 2, inputsAsOf: new Date("2026-01-31T00:00:00Z"),
  });

  await db.insert(schema.savedViews).values([
    { userId, kind: "report", ...named("By purpose"), configCt: json({ groupBy: `attr:${purpose}`, accountIds: [chequing, broker] }) },
    {
      userId, kind: "transactions", isDefault: true, ...named("Shop"),
      configCt: json({
        accountId: String(chequing), categoryId: "none",
        colFilters: [{ columnId: "category", type: "enum", values: [String(groceries), ""] }, { columnId: "payee", type: "text", value: "7" }],
      }),
    },
  ]);
  await db.insert(schema.payees).values({ userId, ...named("Grocer"), useCount: 4, lastCategoryId: groceries });
  await db.insert(schema.payeeLogos).values({ userId, ...named("Grocer"), imageCt: enc(PNG_1PX), domainCt: enc("example.com"), source: "domain" });
  await db.insert(schema.accountLogos).values({ userId, accountId: chequing, imageCt: enc(PNG_1PX), source: "upload" });
  const dismissed = buildNameFields(DEK_A, { payee: "Gym" }) as { payeeCt: string; payeeLookup: string };
  await db.insert(schema.subscriptionDismissals).values({ userId, ...dismissed });
  await db.insert(schema.emailImportRules).values(
    encryptEmailRuleFields(DEK_A, {
      userId, name: "Card alerts", conditions: { all: [{ field: "subject", op: "contains", value: "purchase" }] },
      accountId: chequing, categoryId: groceries, transferDestAccountId: broker, payeeOverride: "Card",
    } as never) as typeof schema.emailImportRules.$inferInsert,
  );

  const security = buildNameFields(DEK_A, { name: "Example fund", symbol: "EXF", isin: "US0000000000" }) as Record<string, string>;
  const exf = await idOf(
    db.insert(schema.securities).values({
      userId, ...security, clusterKey: `eq:${security.symbolLookup}`, assetType: "stock", currency: "USD", priceSource: "manual",
    }).returning(),
  );
  await db.insert(schema.customSecurityPrices).values({ userId, securityId: exf, date: "2026-01-10", price: 11.5, currency: "USD" });
  await db.update(schema.portfolioHoldings).set({ securityId: exf }).where(eq(schema.portfolioHoldings.id, fund));

  const usd = await idOf(
    db.insert(schema.securities).values({ userId, ...buildNameFields(DEK_A, { name: "Cash USD" }), clusterKey: "cash#USD", assetType: "cash", currency: "USD", isCash: true }).returning(),
  );
  await db.update(schema.portfolioHoldings).set({ securityId: usd }).where(eq(schema.portfolioHoldings.id, cash));

  // 10 shares, then 5 more, then 5 sold: by hand from the SECOND purchase.
  const [first] = await db.select().from(schema.transactions).where(and(eq(schema.transactions.userId, userId), eq(schema.transactions.date, "2026-01-06")));
  await recordTransaction({ userId, accountId: broker, currency: "USD", amount: 60, quantity: 5, portfolioHoldingId: fund, date: "2026-01-09" });
  await recordTransaction({ userId, accountId: broker, currency: "USD", amount: -70, quantity: -5, portfolioHoldingId: fund, date: "2026-01-10" });
  const txOn = async (date: string) =>
    (await db.select().from(schema.transactions).where(and(eq(schema.transactions.userId, userId), eq(schema.transactions.date, date))))[0];
  const second = await txOn("2026-01-09");
  const sale = await txOn("2026-01-10");
  const lot = { userId, holdingId: fund, accountId: broker, currency: "USD", origin: "buy", source: "manual" };
  await db.insert(schema.holdingLots).values({ ...lot, openTxId: first.id, openDate: first.date, qtyOriginal: 10, qtyRemaining: 10, costPerShare: 10 });
  const picked = await idOf(
    db.insert(schema.holdingLots).values({ ...lot, openTxId: second.id, openDate: second.date, qtyOriginal: 5, qtyRemaining: 0, costPerShare: 12, status: "closed" }).returning(),
  );
  await db.insert(schema.holdingLotClosures).values({
    userId, lotId: picked, closeTxId: sale.id, closeDate: sale.date, qtyClosed: 5, proceedsPerShare: 14, costPerShare: 12, realizedGain: 10,
    currency: "USD", daysHeld: 1, closeKind: "sell", source: "manual",
  });
  await db.insert(schema.portfolioLotsStatus).values({ userId, enabled: true });
  // A position from before lots were recorded.
  const bond = await createHolding({ userId, accountId: broker2, name: "Example bond", symbol: "EXB", currency: "USD" });
  await recordTransaction({ userId, accountId: broker2, currency: "USD", amount: 70, quantity: 7, portfolioHoldingId: bond, date: "2026-01-11" });
  const exb = buildNameFields(DEK_A, { name: "Example bond", symbol: "EXB" }) as Record<string, string>;
  const bondSecurity = await idOf(
    db.insert(schema.securities).values({ userId, ...exb, clusterKey: `eq:${exb.symbolLookup}`, assetType: "stock", currency: "USD" }).returning(),
  );
  await db.update(schema.portfolioHoldings).set({ securityId: bondSecurity }).where(eq(schema.portfolioHoldings.id, bond));

  await db.insert(schema.transactionReconciliationFlags).values({ id: randomUUID(), userId, transactionId: first.id, flagKind: "missing_from_statement", note: "ask the bank" });
  await db.insert(schema.txCurrencyAudit).values({ userId, transactionId: first.id, accountCurrency: "USD", recordedCurrency: "CAD", recordedAmount: 100 });

  await db.insert(schema.settings).values([
    { userId, key: "budget_structure", value: `attr:${purpose}` },
    { userId, key: "tx_table_filters", value: JSON.stringify({ filters: [{ columnId: "account", type: "enum", values: [String(chequing)] }] }) },
    { userId, key: "dropdown_order", value: JSON.stringify({ lists: { category: [nameLookup(DEK_A, "Groceries")], account: [broker, chequing], holding: [fund] } }) },
    { userId, key: "payees_backfilled", value: "2026-01-01" },
    { userId, key: "api_key", value: "hash-of-a-key" },
    { userId, key: "import_email", value: `import-${userId}@example.com` },
  ]);
}

/**
 * The added sections of a file with every id written as the name it points at.
 * Works on the file, not with the code under test: links are found by their
 * shape anywhere in a row.
 */
function resolved(data: Backup["data"]) {
  const names = (section: string, label = (r: Record<string, unknown>) => String(r.name)) =>
    new Map((data[section] ?? []).map((r) => [String(r.id), label(r)]));
  const accounts = names("accounts");
  const categories = names("categories");
  const holdings = names("portfolioHoldings");
  const transactions = names("transactions", (r) => `${r.date} ${r.amount}`);
  const attributes = names("categoryAttributes");
  const values = names("categoryAttributeValues");
  const scenarios = names("forecastScenarios");
  const securities = names("securities");
  const lots = names("holdingLots", (r) => `lot of ${transactions.get(String(r.openTxId))}`);
  const byKey: Record<string, Map<string, string>> = {
    accountId: accounts, accountIds: accounts, transferDestAccountId: accounts, account: accounts,
    categoryId: categories, lastCategoryId: categories, category: categories,
    holdingId: holdings, holding: holdings, openTxId: transactions, closeTxId: transactions, transactionId: transactions,
    attributeId: attributes, valueId: values, attributeValueId: values, scenarioId: scenarios, securityId: securities, lotId: lots,
  };
  const at = (map: Map<string, string>, id: unknown) => map.get(String(id)) ?? `?${String(id)}`;
  const walk = (v: unknown, key: string, section: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key, section));
    if (v != null && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.type === "scenario") return { ...o, id: at(scenarios, o.id) };
      const filter = typeof o.columnId === "string" ? byKey[o.columnId] : undefined;
      return Object.fromEntries(
        Object.entries(o).map(([k, x]) => [k, filter && k === "values" ? (x as string[]).map((id) => (id ? at(filter, id) : id)) : walk(x, k, section)]),
      );
    }
    if (v == null || v === "" || v === "none") return v;
    if (key === "parentId") return at(section === "forecastScenarios" ? scenarios : values, v);
    if (byKey[key]) return at(byKey[key], v);
    if (key === "label" || typeof v !== "string") return key === "label" ? "label" : v;
    return v
      .replace(/^attr:(\d+)$/, (_, id) => `attr:${at(attributes, id)}`)
      .replace(/^c:(\d+)$/, (_, id) => `c:${at(categories, id)}`)
      .replace(/^[vn]:(\d+)$/, (m, id) => `${m[0]}:${at(values, id)}`)
      .replace(/^debt:([1-9]\d*)$/, (_, id) => `debt:${at(accounts, id)}`);
  };
  const out: Record<string, unknown[]> = {};
  for (const { key } of MORE_SECTIONS) {
    out[key] = data[key]
      .map(({ id: _id, userId: _u, ...row }) => walk(row, "", key))
      .map((row) => JSON.stringify(row))
      .sort()
      .map((row) => JSON.parse(row));
  }
  const settings = new Map(data.settings.map((s) => [s.key, String(s.value)]));
  const order = JSON.parse(settings.get("dropdown_order") ?? "{}")?.lists;
  out.settings = [
    walk(settings.get("budget_structure"), "", ""),
    walk(JSON.parse(settings.get("tx_table_filters") ?? "null"), "", ""),
    order && { ...(walk(order, "", "") as object), category: order.category.map((c: string) => at(categories, c.replace("id:", ""))) },
  ];
  return out;
}

/** A file from before these sections existed. */
function withoutMore(file: Backup): Backup {
  const added = new Set(MORE_SECTIONS.map((s) => s.key));
  return { ...file, data: Object.fromEntries(Object.entries(file.data).filter(([key]) => !added.has(key))) };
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
      "account_logos.account_id",
      "bank_daily_balances.account_id", "bank_daily_balances.upload_batch_id",
      "bank_transactions.account_id", "bank_transactions.original_staged_import_id", "bank_transactions.upload_batch_id",
      "bank_upload_batches.account_id", "bank_upload_batches.staged_import_id", "bank_upload_batches.template_id",
      "budget_carryover_sets.attribute_value_id", "budget_carryover_sets.category_id",
      "budget_line_settings.attribute_value_id", "budget_line_settings.category_id",
      "budget_rules.attribute_value_id", "budget_rules.category_id",
      "budget_templates.category_id", "budget_value_amounts.attribute_value_id", "budgets.category_id",
      "category_attribute_assignments.attribute_id", "category_attribute_assignments.category_id", "category_attribute_assignments.value_id",
      "category_attribute_values.attribute_id", "category_attribute_values.parent_id",
      "custom_security_prices.security_id",
      "email_import_rules.account_id", "email_import_rules.category_id", "email_import_rules.transfer_dest_account_id",
      "forecast_scenarios.parent_id", "forecast_snapshots.scenario_id",
      "goal_accounts.account_id", "goal_accounts.goal_id", "goals.account_id",
      "holding_accounts.account_id", "holding_accounts.holding_id",
      "holding_lot_closures.close_tx_id", "holding_lot_closures.lot_id",
      "holding_lots.account_id", "holding_lots.holding_id", "holding_lots.open_tx_id", "holding_lots.parent_lot_id",
      "loans.account_id", "loans.interest_category_id",
      "payees.last_category_id",
      "portfolio_holdings.account_id", "portfolio_holdings.security_id",
      "recurring_transactions.account_id", "recurring_transactions.category_id",
      "snapshots.account_id", "subscriptions.account_id", "subscriptions.category_id",
      "transaction_bank_links.bank_transaction_id", "transaction_bank_links.transaction_id",
      "transaction_reconciliation_flags.transaction_id",
      "transaction_splits.account_id", "transaction_splits.category_id", "transaction_splits.transaction_id",
      "transactions.account_id", "transactions.bank_transaction_id", "transactions.category_id",
      "transactions.portfolio_holding_id", "transactions.related_holding_id",
      "tx_currency_audit.transaction_id",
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
    // This account has no lots yet, so the file has none: built from the trades.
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

describeDb("a backup holds everything beyond the ledger too", () => {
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
    await seedMore(source, ids);
  });

  const rowsOf = (section: string, resolvedFile: Record<string, unknown[]>) => resolvedFile[section] as Record<string, unknown>[];

  /** One position has no lots in the source; the restore builds them, and
   *  notes that it did. */
  const lotsToCompare = (r: Record<string, unknown[]>) => ({
    ...r,
    holdingLots: rowsOf("holdingLots", r).filter((l) => l.holdingId !== "Example bond"),
    portfolioLotsStatus: rowsOf("portfolioLotsStatus", r).map((status) => status.enabled),
  });

  it("the file has every section, readable, with no keys to the account in it", async () => {
    const { data } = await exportBackup(source, DEK_A);
    for (const { key } of MORE_SECTIONS) expect(data[key]?.length, key).toBeGreaterThan(0);
    const { settings, ...rest } = data;
    expect(JSON.stringify(rest)).not.toContain("v1:");
    expect(JSON.stringify(rest)).not.toMatch(/"\w+(Lookup|Ct)"/);
    expect(data.securities[0]).toMatchObject({ name: "Example fund", symbol: "EXF", isin: "US0000000000", clusterKey: "eq" });
    expect(settings.map((s) => s.key)).not.toContain("api_key");
    expect(JSON.stringify(settings)).not.toContain(nameLookup(DEK_A, "Groceries"));
    // Nothing in the comparison below is a link it couldn't follow.
    expect(JSON.stringify(resolved(data))).not.toContain("?");
  });

  it("restores all of it into a new account with its own key", async () => {
    const file = await exportBackup(source, DEK_A);
    const before = resolved(file.data);
    const target = await createTestUser();
    const dekB = generateDEK();
    expect((await restore(target, dekB, file, false)).body.preview).toMatchObject({ budgetRules: 1, forecastScenarios: 2, holdingLots: 2, securities: 3 });
    expect((await restore(target, dekB, file)).body).toMatchObject({ success: true });

    const restored = await exportBackup(target, dekB);
    expect(lotsToCompare(resolved(restored.data))).toEqual(lotsToCompare(before));
    // The source keeps its own rows, and its address for bank emails.
    expect(resolved((await exportBackup(source, DEK_A)).data)).toEqual(before);
    expect(restored.data.settings.map((s) => s.key)).not.toContain("import_email");

    // Lookups and the security's key are built with the new key.
    const [security] = await db.select().from(schema.securities).where(and(eq(schema.securities.userId, target), eq(schema.securities.priceSource, "manual")));
    expect(security.clusterKey).toBe(`eq:${nameLookup(dekB, "EXF")}`);
    const [fund] = await db.select().from(schema.portfolioHoldings).where(and(eq(schema.portfolioHoldings.userId, target), eq(schema.portfolioHoldings.symbolLookup, nameLookup(dekB, "EXF"))));
    expect(fund.securityId).toBe(security.id);
    const [payee] = await db.select().from(schema.payees).where(eq(schema.payees.userId, target));
    expect(payee.nameLookup).toBe(nameLookup(dekB, "Grocer"));
    // A scenario starts a new history at the version it had.
    const history = await db.select().from(schema.forecastScenarioRevisions).where(eq(schema.forecastScenarioRevisions.userId, target));
    expect(history.map((h) => h.version).sort()).toEqual([1, 3]);
    // Every position has lots, also the one the file had none for.
    const lots = await db.select().from(schema.holdingLots).where(eq(schema.holdingLots.userId, target));
    expect(lots.map((l) => l.qtyOriginal).sort((a, b) => a - b)).toEqual([5, 7, 10]);
  });

  it("restores all of it into the account it came from, once", async () => {
    const file = await exportBackup(source, DEK_A);
    for (let i = 0; i < 2; i++) {
      expect((await restore(source, DEK_A, file)).body).toMatchObject({ success: true });
      const after = await exportBackup(source, DEK_A);
      expect(lotsToCompare(resolved(after.data))).toEqual(lotsToCompare(resolved(file.data)));
    }
    const own = await db.select().from(schema.settings).where(eq(schema.settings.userId, source));
    expect(own.map((s) => s.key)).toEqual(expect.arrayContaining(["api_key", "import_email"]));
  });

  it("restores a file written without the account's key into the same account", async () => {
    const before = resolved((await exportBackup(source, DEK_A)).data);
    const file = await exportBackup(source, null);
    expect((await restore(source, DEK_A, file)).body).toMatchObject({ success: true });
    expect(lotsToCompare(resolved((await exportBackup(source, DEK_A)).data))).toEqual(lotsToCompare(before));
  });

  it("keeps the account's own when an older file has none of it", async () => {
    const file = await exportBackup(source, DEK_A);
    const before = lotsToCompare(resolved(file.data)) as Record<string, unknown[]>;
    expect((await restore(source, DEK_A, withoutMore(file))).body).toMatchObject({ success: true });
    const after = lotsToCompare(resolved((await exportBackup(source, DEK_A)).data)) as Record<string, unknown[]>;
    for (const { key, whenAbsent } of MORE_SECTIONS) if (whenAbsent !== "gone") expect(after[key], key).toEqual(before[key]);
    expect(after.settings).toEqual(before.settings);
    // Lots belong to the trades: worked out again, first in first out.
    const closed = rowsOf("holdingLotClosures", after).map((c) => c.lotId);
    expect(closed).toEqual(["lot of 2026-01-06 100"]);
    // A manual price still belongs to the restored holding.
    const [security] = await db.select().from(schema.securities).where(and(eq(schema.securities.userId, source), eq(schema.securities.priceSource, "manual")));
    const linked = await db.select().from(schema.portfolioHoldings).where(eq(schema.portfolioHoldings.securityId, security.id));
    expect(linked).toHaveLength(1);
  });

  it("drops its own rows about accounts and categories an older file doesn't have", async () => {
    const other = await createTestUser();
    const dekB = generateDEK();
    const plain = withoutMore(await exportBackup(other, dekB));
    plain.data.accounts = [{ id: 1, name: "Somewhere else", type: "A", group: "", currency: "CAD" }];
    expect((await restore(source, DEK_A, plain)).body).toMatchObject({ success: true });
    const { data } = await exportBackup(source, DEK_A);
    for (const key of ["categoryAttributeAssignments", "accountLogos", "emailImportRules", "budgetCarryoverSets"]) expect(data[key], key).toEqual([]);
    // Lines by group or attribute don't need the categories.
    expect(data.budgetLineSettings).toHaveLength(2);
    expect(data.budgetGroupAmounts).toHaveLength(1);
    // A view of an account that is gone shows nothing, never everything.
    const report = data.savedViews.find((v) => v.kind === "report")!;
    expect((report.config as { accountIds: number[] }).accountIds).toEqual([2147483647, 2147483647]);
  });

  it("keeps a manual price when nobody can read the security's name", async () => {
    // Seen in real files: names encrypted under a key that no longer exists,
    // next to a holding that still has to be linked to a security.
    const lost = encryptField(generateDEK(), "EXF");
    await db.update(schema.portfolioHoldings).set({ nameCt: lost, symbolCt: lost }).where(eq(schema.portfolioHoldings.id, ids.fund));
    await db.update(schema.portfolioHoldings).set({ securityId: null }).where(eq(schema.portfolioHoldings.symbolLookup, nameLookup(DEK_A, "EXB")));
    await db
      .update(schema.securities)
      .set({ nameCt: lost, symbolCt: lost, isinCt: null, isinLookup: null })
      .where(and(eq(schema.securities.userId, source), eq(schema.securities.priceSource, "manual")));
    const file = await exportBackup(source, DEK_A);
    expect(file.data.securities.filter((s) => s.name === null)).toHaveLength(1);
    const target = await createTestUser();
    expect((await restore(target, generateDEK(), file)).body).toMatchObject({ success: true });
    const priced = await db
      .select({ holding: schema.portfolioHoldings.id, price: schema.customSecurityPrices.price })
      .from(schema.customSecurityPrices)
      .innerJoin(schema.portfolioHoldings, eq(schema.portfolioHoldings.securityId, schema.customSecurityPrices.securityId))
      .where(eq(schema.customSecurityPrices.userId, target));
    expect(priced).toMatchObject([{ price: 11.5 }]);
  });

  it("works the lots out from the trades when the file's don't fit them", async () => {
    const file = await exportBackup(source, DEK_A);
    file.data.holdingLots[0].openTxId = 987654321;
    const target = await createTestUser();
    const dekB = generateDEK();
    expect((await restore(target, dekB, file)).body).toMatchObject({ success: true });
    const lots = await db.select().from(schema.holdingLots).where(eq(schema.holdingLots.userId, target));
    expect(lots.map((l) => l.qtyRemaining).sort((a, b) => a - b)).toEqual([4, 5, 5, 7]);
  });

  it("drops a picture that is not one, and warns about text it can't read", async () => {
    const file = await exportBackup(source, null);
    const target = await createTestUser();
    const dekB = generateDEK();
    const { unreadable } = (await restore(target, dekB, file, false)).body;
    expect(unreadable.names).toBeGreaterThan(10);
    expect((await restore(target, dekB, file)).status).toBe(200);
    const unread = (await exportBackup(target, dekB)).data;
    for (const key of ["payees", "payeeLogos", "accountLogos", "savedViews", "forecastScenarios", "subscriptionDismissals"]) expect(unread[key], key).toEqual([]);
    expect(unread.categoryAttributes[0].name).toMatch(/^Attribute \d+$/);
    expect(unread.emailImportRules).toMatchObject([{ isActive: false }]);

    const readableFile = await exportBackup(source, DEK_A);
    readableFile.data.payeeLogos[0].image = Buffer.from("<svg onload=x>").toString("base64");
    expect((await restore(target, dekB, readableFile)).status).toBe(200);
    expect((await exportBackup(target, dekB)).data.payeeLogos).toEqual([]);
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
