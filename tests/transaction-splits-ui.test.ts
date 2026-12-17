/**
 * Split transactions, web side (owner report 2026-12-17, feedback #37):
 *  - filtering Transactions by a category also finds transactions whose
 *    SPLIT rows use it (Reports already counted them);
 *  - a split row has category, amount, note and tags, never an account
 *    (it belongs to the transaction's account), in both web editors;
 *  - the Edit Transaction editor keeps split tags on re-save (the splits POST
 *    replaces every row, and it used to be sent without tags);
 *  - a saved split can be removed from the Edit Transaction dialog.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("category filter", () => {
  it("matches the transaction's category or one of its split rows", () => {
    const q = read("src/lib/queries.ts");
    expect(q).toContain("conditions.push(txHasFlowWhere(txFlowCols, inCategoriesCond([filters.categoryId])))");
    expect(q).not.toMatch(/inArray\(transactions\.categoryId|notInArray\(transactions\.categoryId/);
  });
});

describe("Edit Transaction split editor", () => {
  const dlg = read("src/components/transactions/transaction-dialog.tsx");
  it("loads and re-sends split tags", () => {
    expect(dlg).toMatch(/tags: r\.tags \?\? "",/);
    expect(dlg).toMatch(/note: r\.note,\s*tags: r\.tags,/);
  });
  it("can remove a saved split, and checks the response", () => {
    expect(dlg).toMatch(/if \(removeSplitsOnSave && editId\)/);
    expect(dlg).toMatch(/method: "DELETE" \}\);\s*if \(!delRes\.ok\)/);
    expect(dlg).toContain('tr("removeSplits")');
  });
  it("has no per-split account", () => {
    const iface = dlg.slice(dlg.indexOf("interface SplitRow {"), dlg.indexOf("interface TransferFormState"));
    expect(iface).not.toMatch(/accountId/);
  });
});

describe("Split dialog (row button)", () => {
  const sd = read("src/app/(app)/transactions/_components/split-dialog.tsx");
  it("has no account column and checks the clear response", () => {
    expect(sd).not.toMatch(/accountId|columns\.account/);
    expect(sd).toMatch(/method: "DELETE" \}\);\s*if \(!res\.ok\)/);
  });
});

describe("Split (N) in the list and the filtered part (matchedSplitAmount)", () => {
  // Pure function; importing the module does not touch the database.
  const load = () => import("@/lib/transactions/split-summary");
  const splits = [
    { categoryId: 10, categoryName: "Debt interest", amount: -20000 },
    { categoryId: 20, categoryName: "Energy", amount: -80000 },
  ];
  const parent = { amount: -100000, categoryId: 30 };

  it("is null without a category filter", async () => {
    const { matchedSplitAmount } = await load();
    expect(matchedSplitAmount(parent, splits, { sets: [] })).toBeNull();
  });

  it("is the split's part for the filtered category", async () => {
    const { matchedSplitAmount } = await load();
    expect(matchedSplitAmount(parent, splits, { sets: [{ ids: [10], includeNone: false }] })).toBe(-20000);
    expect(matchedSplitAmount(parent, splits, { sets: [{ ids: [10, 20], includeNone: false }] })).toBe(-100000);
  });

  it("counts a remainder under the parent's category, like the flows view", async () => {
    const { matchedSplitAmount } = await load();
    const partial = [splits[0]];
    expect(matchedSplitAmount(parent, partial, { sets: [{ ids: [30], includeNone: false }] })).toBe(-80000);
    // Fully split: the parent's own category holds nothing.
    expect(matchedSplitAmount(parent, splits, { sets: [{ ids: [30], includeNone: false }] })).toBe(0);
  });

  it("needs every filter to match (top picker AND column)", async () => {
    const { matchedSplitAmount } = await load();
    expect(
      matchedSplitAmount(parent, splits, {
        sets: [
          { ids: [10, 20], includeNone: false },
          { ids: [20], includeNone: false },
        ],
      }),
    ).toBe(-80000);
  });

  it("the list route returns split rows and the part; views use them, no per-row fetch", () => {
    const route = read("src/app/api/transactions/route.ts");
    expect(route).toContain("loadSplitSummaries(");
    expect(route).toContain("sets: [topCategory, columnCategories]");
    const badge = read("src/app/(app)/transactions/_components/split-badge.tsx");
    expect(badge).not.toMatch(/fetch\(/);
    for (const f of [
      "src/app/(app)/transactions/_components/transaction-table.tsx",
      "src/app/(app)/transactions/_components/transactions-by-day.tsx",
    ]) {
      const src = read(f);
      expect(src).toMatch(/<SplitBadge splits=\{t\.splits\}/);
      expect(src).toContain('tr("table.splitPartOf"');
    }
  });

  it("By day totals count only the filtered categories' parts", () => {
    const dt = read("src/lib/transactions/day-totals.ts");
    expect(dt).toContain("...flowCategoryConditions(filters)");
  });
});

describe("category-flow SQL (one rule for the list, the 'is not' filter and MCP search)", () => {
  const render = async (fragment: unknown) => {
    const { PgDialect } = await import("drizzle-orm/pg-core");
    return new PgDialect().sqlToQuery(fragment as never);
  };
  const cols = async () => {
    const { sql } = await import("drizzle-orm");
    return { id: sql.raw("t.id"), categoryId: sql.raw("t.category_id"), amount: sql.raw("t.amount") };
  };

  it("unsplit rows test their own category; split rows test non-zero parts and a remainder", async () => {
    const m = await import("@/lib/transactions/category-flow-sql");
    const q = await render(m.txHasFlowWhere(await cols(), m.inCategoriesCond([7, 9])));
    expect(q.sql).toContain("WHEN NOT EXISTS (SELECT 1 FROM transaction_splits fs0 WHERE fs0.transaction_id = t.id)");
    expect(q.sql).toContain("THEN t.category_id IN ($1, $2)");
    expect(q.sql).toContain("fs1.amount <> 0 AND fs1.category_id IN ($3, $4)");
    expect(q.sql).toMatch(/>= 0\.005\s+AND t\.category_id IN \(\$5, \$6\)/);
    expect(q.params).toEqual([7, 9, 7, 9, 7, 9]);
  });

  it("'is not' keeps uncategorized money unless (Blank) is excluded too", async () => {
    const m = await import("@/lib/transactions/category-flow-sql");
    const keep = await render(m.notInCategoriesCond([5])(await (async () => (await import("drizzle-orm")).sql.raw("c"))()));
    expect(keep.sql).toBe("(c IS NULL OR c NOT IN ($1))");
    const drop = await render(m.notInCategoriesCond([5], true)((await import("drizzle-orm")).sql.raw("c")));
    expect(drop.sql).toBe("(c IS NOT NULL AND c NOT IN ($1))");
    const blank = await render(m.inCategoriesCond([], true)((await import("drizzle-orm")).sql.raw("c")));
    expect(blank.sql).toBe("c IS NULL");
  });

  it("the part shown under an 'is not' filter leaves the excluded split out", async () => {
    const { matchedSplitAmount } = await import("@/lib/transactions/split-summary");
    const splits = [
      { categoryId: 10, categoryName: "Debt interest", amount: -20000 },
      { categoryId: 20, categoryName: "Energy", amount: -80000 },
    ];
    expect(
      matchedSplitAmount({ amount: -100000, categoryId: 30 }, splits, { sets: [], exclude: { ids: [10], includeNone: false } }),
    ).toBe(-80000);
  });

  it("MCP search_transactions uses the same rule and returns the parts", () => {
    const r = read("mcp-server/tools/reads.ts");
    expect(r).toContain("txHasFlowWhere(txCols, notInCategoriesCond(exclude_category_ids))");
    expect(r).toMatch(/txHasFlowWhere\(txCols, inCategoriesCond\(sql`SELECT cl\.id FROM categories cl/);
    expect(r).not.toContain("c.name_lookup = ${categoryLookup}");
    expect(r).toContain("category_amount: categoryAmount");
  });
});
