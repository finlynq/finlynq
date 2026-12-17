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
    expect(q).toMatch(/EXISTS \(SELECT 1 FROM transaction_splits ts WHERE ts\.transaction_id = \$\{transactions\.id\} AND ts\.category_id IN/);
    expect(q).toContain("conditions.push(inCategoriesOrSplits([filters.categoryId]))");
    expect(q).toContain("conditions.push(inCategoriesOrSplits(ids))");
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
