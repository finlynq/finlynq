/**
 * GH #499 liability credit colour, GH #497 pending totals, GH #488 Reconcile
 * Create prefill + link, GH #441 "is not" category filter.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { balanceTone, TONE_NEGATIVE, TONE_POSITIVE, TONE_ZERO } from "@/lib/accounts/balance-tone";
import { balanceAfterPending, pendingSummary } from "@/lib/accounts/pending-summary";
import {
  bankRowCreateHref,
  createdTransactionIds,
  opHrefKeepingBankRow,
  parseBankRowPrefill,
} from "@/lib/reconcile/bank-row-prefill";
import { buildTransactionQuery } from "@/lib/transactions/build-query";
import { txColumnFilterSchema } from "@/lib/transactions/col-filter-schema";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("balanceTone (GH #499)", () => {
  it("a liability in credit is green, one that is owed is red", () => {
    expect(balanceTone(25, true)).toBe(TONE_POSITIVE);
    expect(balanceTone(-500, true)).toBe(TONE_NEGATIVE);
    expect(balanceTone(0, true)).toBe(TONE_ZERO); // GH #536: paid off is neutral
  });
  it("assets are unchanged", () => {
    expect(balanceTone(10, false)).toBe(TONE_POSITIVE);
    expect(balanceTone(0, false)).toBe(TONE_ZERO);
    expect(balanceTone(-1, false)).toBe(TONE_NEGATIVE);
  });
  it("the Accounts page colours rows and group totals with it", () => {
    const page = read("src/app/(app)/accounts/page.tsx");
    expect(page.match(/balanceTone\(/g)?.length).toBe(2);
    expect(page).not.toMatch(/>= 0 \? color : "text-rose-600"/);
  });
});

describe("pending charges summary (GH #497)", () => {
  const rows = [
    { amount: -5.25, currency: "USD" },
    { amount: -12.4, currency: "USD" },
    { amount: -40, currency: "usd" },
  ];
  it("counts and totals", () => {
    expect(pendingSummary(rows)).toEqual({ count: 3, totals: [{ currency: "USD", total: -57.65 }] });
  });
  it("never adds currencies together", () => {
    const s = pendingSummary([...rows, { amount: -10, currency: "CAD" }]);
    expect(s.count).toBe(4);
    expect(s.totals).toEqual([
      { currency: "USD", total: -57.65 },
      { currency: "CAD", total: -10 },
    ]);
  });
  it("balance after pending needs one total in the account's currency", () => {
    const { totals } = pendingSummary(rows);
    expect(balanceAfterPending(-500, "USD", totals)).toBe(-557.65);
    expect(balanceAfterPending(-500, "CAD", totals)).toBeNull();
    expect(balanceAfterPending(null, "USD", totals)).toBeNull();
    expect(balanceAfterPending(-500, "USD", [...totals, { currency: "CAD", total: -1 }])).toBeNull();
  });
});

describe("Reconcile Create on an investment bank row (GH #488)", () => {
  const BANK = "3f2c1a52-6d1e-4c9a-9a57-0d1f6c1f0a11";
  it("the link carries the row id and account, never the payee or amount", () => {
    const href = bankRowCreateHref(BANK, 12);
    expect(href).toBe(`/portfolio/new?fromBankTransactionId=${BANK}&account=12`);
  });
  it("the chooser keeps both, and a deposit seeds the destination side", () => {
    const cur = new URLSearchParams(`fromBankTransactionId=${BANK}&account=12`);
    expect(opHrefKeepingBankRow("income-expense", cur)).toBe(
      `/portfolio/new?op=income-expense&fromBankTransactionId=${BANK}&account=12`,
    );
    expect(opHrefKeepingBankRow("deposit", cur)).toContain("accountField=dest");
    expect(opHrefKeepingBankRow("buy", new URLSearchParams())).toBe("/portfolio/new?op=buy");
  });
  it("stored details are used only for the same bank row and only when well formed", () => {
    const good = { bankId: BANK, accountId: 12, date: "2026-01-15", amount: -0.5, currency: "USD", payee: "Asset Fee" };
    expect(parseBankRowPrefill(JSON.stringify(good), BANK)).toEqual(good);
    expect(parseBankRowPrefill(JSON.stringify(good), "another-id")).toBeNull();
    expect(parseBankRowPrefill(JSON.stringify({ ...good, amount: "x" }), BANK)).toBeNull();
    expect(parseBankRowPrefill("not json", BANK)).toBeNull();
    expect(parseBankRowPrefill(null, BANK)).toBeNull();
  });
  it("tries the single entry, then cash legs, then the rest", () => {
    expect(createdTransactionIds({ txId: 7, kind: "portfolio_income" })).toEqual([7]);
    expect(createdTransactionIds({ stockLegTxId: 1, cashLegTxId: 2, tradeLinkId: "x" })).toEqual([2, 1]);
    expect(createdTransactionIds({ sourceTxId: 3, destTxId: 4 })).toEqual([4, 3]);
    expect(createdTransactionIds(null)).toEqual([]);
    expect(createdTransactionIds({ txId: "9" })).toEqual([]);
  });
  it("Reconcile, the chooser and the five forms are wired", () => {
    expect(read("src/components/inbox/inbox-reconcile-tab.tsx")).toMatch(/stashBankRowPrefill\(/);
    expect(read("src/app/(app)/portfolio/new/page.tsx")).toMatch(/opHrefKeepingBankRow\(/);
    for (const f of ["IncomeExpense", "Buy", "Sell", "Deposit", "Withdrawal"]) {
      const src = read(`src/components/portfolio/forms/${f}Form.tsx`);
      expect(src, f).toMatch(/useBankRowPrefill\(/);
      expect(src, f).toMatch(/bankRow\.finish\(res\)/);
    }
  });
});

describe('"is not" category filter (GH #441)', () => {
  const base = { startDate: "", endDate: "", accountId: "", categoryId: "", search: "", portfolioHolding: "", tag: "" };
  it("sends excludeCategoryIds instead of categoryIds", () => {
    const run = (exclude?: boolean) =>
      buildTransactionQuery(
        base as never,
        { columnId: null, direction: null } as never,
        [{ type: "enum", columnId: "category", values: ["12", "34"], ...(exclude ? { exclude } : {}) }] as never,
        [],
        { limit: 50, page: 0 },
      );
    const off = run();
    expect(off.get("categoryIds")).toBe("12,34");
    expect(off.get("excludeCategoryIds")).toBeNull();
    const on = run(true);
    expect(on.get("excludeCategoryIds")).toBe("12,34");
    expect(on.get("categoryIds")).toBeNull();
  });
  it("the saved filter shape accepts it", () => {
    const f = { type: "enum", columnId: "category", values: ["12"], exclude: true };
    expect(txColumnFilterSchema.parse(f)).toEqual(f);
  });
  it("uncategorized rows stay unless (Blank) is excluded too", () => {
    const q = read("src/lib/queries.ts");
    // Keeps uncategorized rows unless "(Blank)" is excluded; split parts count (feedback #37).
    expect(q).toContain("notInCategoriesCond(excluded, filters?.excludeCategoryNone ?? false)");
    expect(q).toContain("if (excluded.length > 0 || filters?.excludeCategoryNone)");
    expect(read("src/app/api/transactions/route.ts")).toMatch(/parseCategoryFilter\(params\.get\("excludeCategoryIds"\)\)/);
    expect(read("mcp-server/tools/reads.ts")).toMatch(/exclude_category_ids/);
  });
});
