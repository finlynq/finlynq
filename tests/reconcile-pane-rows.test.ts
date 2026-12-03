/**
 * The reconcile page's two panes (2026-12-02, owner request): a transfer names
 * the account on the other side, matched rows sit level, and Edit opens the
 * same thing it opens on the Transactions page.
 *
 * The account lookup is DB-gated (real Postgres).
 */
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { orderBankRows, reconcilePayee } from "@/lib/reconcile/pane-rows";
import { loadTransferAccountNames } from "@/lib/reconcile/transfer-accounts";
import { loadEditTarget, type EditableTransaction } from "@/lib/transactions/edit-target";
import { buildNameFields } from "@/lib/crypto/encrypted-columns";
import {
  bootstrapTestDb,
  resetTestDb,
  shutdownTestDb,
  createTestUser,
  createAccount,
  createCategory,
  recordTransaction,
} from "./helpers/portfolio-fixtures";

describe("reconcilePayee", () => {
  it("names the other account of a transfer, from this account's side", () => {
    expect(reconcilePayee({ payee: "", amount: -200, transferAccountName: "Savings" })).toBe("To Savings");
    expect(reconcilePayee({ payee: null, amount: 200, transferAccountName: "Savings" })).toBe("From Savings");
  });

  it("keeps a payee, adding the account only when it isn't already named", () => {
    expect(reconcilePayee({ payee: "Transfer to Car Lease", amount: -5, transferAccountName: "car lease" })).toBe(
      "Transfer to Car Lease",
    );
    expect(reconcilePayee({ payee: "Payment", amount: -5, transferAccountName: "Visa" })).toBe("Payment (to Visa)");
  });

  it("leaves everything else as it was", () => {
    expect(reconcilePayee({ payee: "Coffee Shop", amount: -5 })).toBe("Coffee Shop");
    expect(reconcilePayee({ payee: " ", amount: -5, transferAccountName: null })).toBeNull();
  });
});

describe("orderBankRows", () => {
  it("newest first, then in the order of the matched transactions, unmatched last", () => {
    const rows = [
      { id: "a", date: "2026-11-12" },
      { id: "b", date: "2026-11-12" },
      { id: "c", date: "2026-11-12" },
      { id: "d", date: "2026-11-20" },
    ];
    const tx: Record<string, number> = { b: 11, c: 10, d: 1 };
    expect(orderBankRows(rows, [1, 10, 11], (id) => tx[id]).map((r) => r.id)).toEqual(["d", "c", "b", "a"]);
  });
});

describe("loadEditTarget", () => {
  afterEach(() => vi.unstubAllGlobals());

  const tx = (over: Partial<EditableTransaction> = {}) =>
    ({ id: 7, accountId: 1, amount: 50, linkId: null, kind: null, ...over }) as EditableTransaction;
  const siblings = (rows: unknown[]) =>
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ data: rows }) })));

  it("opens an ordinary transaction in the dialog", async () => {
    const target = await loadEditTarget(tx());
    expect(target).toMatchObject({ kind: "dialog", state: { kind: "transaction-edit", tx: { id: 7 } } });
  });

  it("opens a transfer as a pair, the negative side as the source", async () => {
    siblings([{ id: 8, accountId: 2, amount: -50, currency: "USD" }]);
    const target = await loadEditTarget(tx({ linkId: "L" }));
    expect(target).toMatchObject({
      kind: "dialog",
      state: { kind: "transfer-edit", debit: { id: 8 }, credit: { id: 7 }, linkId: "L" },
    });
  });

  it("a group that isn't a clean pair stays a single transaction with its siblings", async () => {
    siblings([
      { id: 8, accountId: 2, amount: -25 },
      { id: 9, accountId: 3, amount: -25 },
    ]);
    const target = await loadEditTarget(tx({ linkId: "L" }));
    expect(target).toMatchObject({ state: { kind: "transaction-edit", linkedSiblings: [{ id: 8 }, { id: 9 }] } });
  });

  it("sends portfolio entries to their own form", async () => {
    expect(await loadEditTarget(tx({ kind: "sell_cash_leg" }))).toEqual({
      kind: "page",
      href: "/portfolio/new?op=sell&editId=7",
    });
  });
});

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const describeDb = /\/[^/]*_test([?#]|$)/.test(DB_URL) ? describe : describe.skip;

describeDb("loadTransferAccountNames", () => {
  const dek = randomBytes(32);
  let userId = "";
  let chequing = 0;
  let savings = 0;
  let visa = 0;
  let category = 0;

  beforeAll(bootstrapTestDb);
  afterAll(shutdownTestDb);
  beforeEach(async () => {
    await resetTestDb();
    userId = await createTestUser();
    const account = async (name: string) => {
      const id = await createAccount({ userId, name, currency: "USD", type: "A", isInvestment: false });
      await db
        .update(schema.accounts)
        .set(buildNameFields(dek, { name }))
        .where(eq(schema.accounts.id, id));
      return id;
    };
    chequing = await account("Chequing");
    savings = await account("Savings");
    visa = await account("Visa");
    category = await createCategory({ userId, name: "Transfer", type: "R" });
  });

  const linked = async (linkId: string, accounts: number[]) => {
    const ids: number[] = [];
    for (const accountId of accounts) {
      ids.push(
        await recordTransaction({
          userId, accountId, date: "2026-11-27", categoryId: category, currency: "USD", amount: 10,
        }),
      );
    }
    await db.update(schema.transactions).set({ linkId }).where(inArray(schema.transactions.id, ids));
  };

  it("names the single other account, and nothing when there are several or none", async () => {
    await linked("pair", [chequing, savings]);
    await linked("multi", [chequing, savings, visa]);
    await linked("same", [chequing, chequing]);
    const ids = ["pair", "multi", "same", "pair"];
    expect([...(await loadTransferAccountNames(userId, dek, chequing, ids))]).toEqual([["pair", "Savings"]]);
    expect([...(await loadTransferAccountNames(userId, dek, savings, ["pair", "multi"]))]).toEqual([["pair", "Chequing"]]);
  });

  it("never reads another user's accounts, and needs the key to name one", async () => {
    await linked("pair", [chequing, savings]);
    const other = await createTestUser();
    expect((await loadTransferAccountNames(other, dek, chequing, ["pair"])).size).toBe(0);
    expect((await loadTransferAccountNames(userId, null, chequing, ["pair"])).size).toBe(0);
    expect((await loadTransferAccountNames(userId, dek, chequing, [])).size).toBe(0);
  });
});
