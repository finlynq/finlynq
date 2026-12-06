/**
 * GH #492 — a "skip this row" rule action, and deleted bank rows that a bank
 * feed can't bring back.
 *
 * Static half: every reader of LIVE bank rows filters `ignored_at`, the import
 * dedup does NOT (that is the tombstone), the two bank-row delete surfaces set
 * the row aside instead of erasing it, and the five user-facing transaction
 * delete surfaces ask for Auto-pilot bank rows to be set aside.
 *
 * DB half (needs a `*_test` DATABASE_URL): the real chain.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { Action, defaultActionForKind } from "@/lib/rules/schema";
import { computePureActionPatch } from "@/lib/rules/execute";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("skip_row action (pure)", () => {
  it("parses, has a default, and patches nothing on a transaction", () => {
    expect(Action.parse({ kind: "skip_row" })).toEqual({ kind: "skip_row" });
    expect(defaultActionForKind("skip_row")).toEqual({ kind: "skip_row" });
    expect(computePureActionPatch([{ kind: "skip_row" }])).toEqual({});
  });
});

describe("set-aside wiring (static)", () => {
  it("live bank-row readers skip set-aside rows", () => {
    expect(read("src/lib/reconcile/unrecorded-rows.ts")).toMatch(/ignoredAt\} IS NULL/);
    expect(read("src/lib/reconcile/bank-ledger-pool.ts")).toMatch(/isNull\(schema\.bankTransactions\.ignoredAt\)/);
    expect(read("src/lib/import/advance-by-mode.ts")).toMatch(/isNull\(schema\.bankTransactions\.ignoredAt\)/);
    expect(read("src/lib/reconcile/match-engine.ts")).toMatch(/isNull\(schema\.bankTransactions\.ignoredAt\)/);
  });

  it("the import dedup still sees set-aside rows (otherwise a sync re-creates them)", () => {
    for (const f of ["src/lib/bank-ledger.ts", "src/lib/import/stage-statement-file.ts", "src/lib/import-hash.ts"]) {
      expect(read(f), f).not.toMatch(/ignored_?at/i);
    }
  });

  it("deleting a bank row sets it aside instead of erasing it", () => {
    const web = read("src/app/api/bank-transactions/[bankId]/route.ts");
    expect(web).not.toMatch(/\.delete\(schema\.bankTransactions\)/);
    expect(web).toMatch(/setBankRowsAside\(db, userId, \[bankId\], "deleted", \{ unlink: true \}\)/);
    const mcp = read("mcp-server/tools/reconcile.ts");
    expect(mcp).not.toMatch(/DELETE FROM bank_transactions/);
    expect(mcp).toMatch(/setBankRowsAside\(db, userId, \[bankTransactionId\], "deleted", \{ unlink: true \}\)/);
  });

  it("the five user-facing transaction deletes set Auto-pilot bank rows aside; edit-as-replace does not", () => {
    const sites: Array<[string, number]> = [
      ["src/app/api/transactions/route.ts", 1],
      ["src/app/api/transactions/bulk/route.ts", 1],
      ["mcp-server/tools/transactions.ts", 2],
      ["mcp-server/register-core-tools.ts", 1],
    ];
    for (const [f, n] of sites) {
      expect((read(f).match(/setAsideAutoBankRows: true/g) ?? []).length, f).toBe(n);
    }
    expect(read("src/app/api/portfolio/operations/_helpers.ts")).not.toMatch(/setAsideAutoBankRows/);
  });

  it("a skip rule runs as soon as rows reach the bank ledger, in every mode", () => {
    expect(read("src/lib/import/send-to-bank-ledger.ts")).toMatch(/applySkipRules: true/);
  });
});

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

type Row = Record<string, unknown>;

describeDb("set-aside bank rows (DB)", () => {
  let fx: typeof import("./helpers/portfolio-fixtures");
  let db: typeof import("@/db").db;
  let userId = "";
  let acct = 0;
  let dining = 0;

  async function rows(q: ReturnType<typeof sql>): Promise<Row[]> {
    const r = await db.execute(q);
    return (r as unknown as { rows?: Row[] }).rows ?? (r as unknown as Row[]);
  }

  beforeAll(async () => {
    fx = await import("./helpers/portfolio-fixtures");
    db = (await import("@/db")).db;
    await fx.bootstrapTestDb();
  });
  afterAll(async () => {
    await fx.shutdownTestDb();
  });
  beforeEach(async () => {
    await fx.resetTestDb();
    for (const t of ["staged_transactions", "staged_imports", "transaction_bank_links", "bank_transactions", "bank_upload_batches", "transaction_rules"]) {
      await db.execute(sql.raw(`DELETE FROM ${t}`));
    }
    userId = await fx.createTestUser();
    acct = await fx.createAccount({ userId, name: "Example Card", currency: "USD", type: "L", isInvestment: false });
    dining = await fx.createCategory({ userId, name: "Dining", type: "E" });
  });

  async function setMode(mode: "auto" | "manual") {
    await db.execute(sql`UPDATE accounts SET mode = ${mode} WHERE id = ${acct}`);
  }

  async function addRule(conditions: unknown, actions: unknown, priority = 0) {
    const { encryptRuleFields } = await import("@/lib/rules/crypto");
    const enc = encryptRuleFields(fx.TEST_DEK, {
      name: "rule",
      conditions: conditions as never,
      actions: actions as never,
    });
    await db.execute(sql`
      INSERT INTO transaction_rules (user_id, name, conditions, actions, priority, is_active, created_at)
      VALUES (${userId}, ${enc.name}, ${JSON.stringify(enc.conditions)}::jsonb, ${JSON.stringify(enc.actions)}::jsonb, ${priority}, true, NOW()::text)
    `);
  }

  /** Stage the same two-row feed and send it to the bank ledger. */
  async function sync() {
    const { writeStagedImport } = await import("@/lib/import/stage-statement-file");
    const { sendStagedRowsToBankLedger } = await import("@/lib/import/send-to-bank-ledger");
    const staged = await writeStagedImport(
      {
        rows: [
          { date: "2026-01-15", amount: 0, payee: "0090200396480653001513", fitId: "REF-1", account: "Example Card", currency: "USD" },
          { date: "2026-01-16", amount: -24.1, payee: "Example Diner", fitId: "DIN-1", account: "Example Card", currency: "USD" },
        ] as never,
        errors: [],
        format: "csv",
        anchors: [],
      } as never,
      {
        userId,
        dek: fx.TEST_DEK,
        accountId: acct,
        fileName: "feed",
        knobs: { skipHeaderRows: 0, skipFooterRows: 0, dateFormatOverride: null, defaultCurrency: null },
        boundAccountCurrency: "USD",
        source: "connector",
      } as never,
    );
    const sent = await sendStagedRowsToBankLedger({ userId, dek: fx.TEST_DEK, stagedImportId: staged.stagedImportId });
    return sent;
  }

  async function bankRows() {
    return rows(sql`
      SELECT id, fit_id, ignored_at IS NOT NULL AS set_aside, ignored_reason
        FROM bank_transactions WHERE user_id = ${userId} ORDER BY fit_id
    `);
  }

  async function unrecordedCount() {
    const { unrecordedBankRowSql } = await import("@/lib/reconcile/unrecorded-rows");
    const { schema } = await import("@/db");
    const r = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.bankTransactions)
      .where(sql`${schema.bankTransactions.userId} = ${userId} AND ${unrecordedBankRowSql()}`);
    return Number(r[0].n);
  }

  it("a skip rule sets the matching row aside on arrival (manual mode too) and a re-sync doesn't add it back", async () => {
    await setMode("manual");
    await addRule({ all: [{ field: "amount", op: "eq", value: 0 }] }, [{ kind: "skip_row" }]);
    const first = await sync();
    expect(first.ok && first.skippedByRule).toBe(1);
    let b = await bankRows();
    expect(b.map((r) => [r.fit_id, r.set_aside, r.ignored_reason])).toEqual([
      ["DIN-1", false, null],
      ["REF-1", true, "rule"],
    ]);
    expect(await unrecordedCount()).toBe(1);

    await sync();
    b = await bankRows();
    expect(b).toHaveLength(2);
    expect(b.find((r) => r.fit_id === "REF-1")?.set_aside).toBe(true);
  });

  it("Auto-pilot: a skip rule wins over nothing, records nothing, and the old backlog clears through the sweep", async () => {
    await setMode("auto");
    await sync();
    // Rule added after the rows arrived: the rules pass (as the sweep runs it) sets it aside.
    await addRule({ all: [{ field: "amount", op: "eq", value: 0 }] }, [{ kind: "skip_row" }]);
    const { applyRulesToBankRows } = await import("@/lib/reconcile/match-engine");
    const ids = (await bankRows()).map((r) => String(r.id));
    const res = await applyRulesToBankRows(userId, ids, fx.TEST_DEK, { autoMaterialize: true, categorizeOnly: true });
    expect(res.perRow.filter((p) => p.skipReason === "skipped_by_rule")).toHaveLength(1);
    expect(res.materialized).toBe(0);
    expect((await rows(sql`SELECT id FROM transactions WHERE user_id = ${userId}`))).toHaveLength(0);
    expect((await bankRows()).find((r) => r.fit_id === "REF-1")?.ignored_reason).toBe("rule");
  });

  it("deleting an Auto-pilot transaction sets its bank row aside so the next rules pass doesn't record it again", async () => {
    await setMode("auto");
    await sync();
    await addRule({ all: [{ field: "payee", op: "contains", value: "Diner" }] }, [{ kind: "set_category", categoryId: dining }]);
    const { applyRulesToBankRows } = await import("@/lib/reconcile/match-engine");
    const ids = (await bankRows()).map((r) => String(r.id));
    expect((await applyRulesToBankRows(userId, ids, fx.TEST_DEK, { autoMaterialize: true })).materialized).toBe(1);
    const tx = await rows(sql`SELECT id FROM transactions WHERE user_id = ${userId}`);

    const { deleteTransactionsCascade } = await import("@/lib/transactions/delete-cascade");
    const out = await deleteTransactionsCascade(userId, [Number(tx[0].id)], { setAsideAutoBankRows: true });
    expect(out.ok && out.bankRowsSetAside).toBe(1);
    expect((await bankRows()).find((r) => r.fit_id === "DIN-1")?.ignored_reason).toBe("deleted");

    expect((await applyRulesToBankRows(userId, ids, fx.TEST_DEK, { autoMaterialize: true })).materialized).toBe(0);
    expect(await rows(sql`SELECT id FROM transactions WHERE user_id = ${userId}`)).toHaveLength(0);
  });

  it("on a Manual account the bank row goes back to waiting instead", async () => {
    await setMode("manual");
    await sync();
    const { materializeBankRowAsTransaction } = await import("@/lib/reconcile/materialize-transaction");
    const diner = (await bankRows()).find((r) => r.fit_id === "DIN-1")!;
    const m = await materializeBankRowAsTransaction({ userId, dek: fx.TEST_DEK, bankTransactionId: String(diner.id), categoryId: dining });
    expect(m.ok).toBe(true);
    const tx = await rows(sql`SELECT id FROM transactions WHERE user_id = ${userId}`);
    const { deleteTransactionsCascade } = await import("@/lib/transactions/delete-cascade");
    const out = await deleteTransactionsCascade(userId, [Number(tx[0].id)], { setAsideAutoBankRows: true });
    expect(out.ok && out.bankRowsSetAside).toBe(0);
    expect((await bankRows()).find((r) => r.fit_id === "DIN-1")?.set_aside).toBe(false);
  });

  it("setting a bank row aside with unlink keeps the transaction and drops only its lineage", async () => {
    await setMode("manual");
    await sync();
    const { materializeBankRowAsTransaction } = await import("@/lib/reconcile/materialize-transaction");
    const diner = (await bankRows()).find((r) => r.fit_id === "DIN-1")!;
    await materializeBankRowAsTransaction({ userId, dek: fx.TEST_DEK, bankTransactionId: String(diner.id), categoryId: dining });
    const { setBankRowsAside } = await import("@/lib/reconcile/set-aside-bank-rows");
    expect(await setBankRowsAside(db, userId, [String(diner.id)], "deleted", { unlink: true })).toEqual([String(diner.id)]);
    const tx = await rows(sql`SELECT bank_transaction_id FROM transactions WHERE user_id = ${userId}`);
    expect(tx).toHaveLength(1);
    expect(tx[0].bank_transaction_id).toBeNull();
    expect(await rows(sql`SELECT 1 FROM transaction_bank_links WHERE user_id = ${userId}`)).toHaveLength(0);
    // And a later sync does not create it again.
    await sync();
    expect(await bankRows()).toHaveLength(2);
  });
});
