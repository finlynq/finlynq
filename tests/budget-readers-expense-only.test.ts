/**
 * Every reader that compares spending with a budget reads the month model
 * (`loadBudgetMonth` + `spendingUnits`), never the raw `budgets` rows (GH #509
 * phase 1). The month model keeps income budgets out of "spending" (Budget v2:
 * earning more than expected is never "overspent"), counts a category group or
 * attribute value budgeted as one line as one budget, includes rollover, and
 * leaves out accounts that count as debt payments or not at all.
 * PURE source reads: this pins the wiring itself.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const READERS = [
  "src/lib/spotlight.ts",
  "src/app/api/notifications/route.ts",
  "src/lib/weekly-recap.ts",
  "src/lib/chat-engine.ts",
  "src/lib/financial-health.ts",
  "mcp-server/tools/reads.ts",
];

describe("budget readers compare spending budgets only", () => {
  for (const file of READERS) {
    it(`${file} reads budgets from the month model`, () => {
      const src = read(file);
      expect(src).toMatch(/loadBudgetMonth\(/);
      expect(src).toMatch(/spendingUnits\(/);
      // No raw budget-vs-spending query left behind.
      expect(src).not.toMatch(/FROM budgets b/);
      expect(src).not.toMatch(/\.from\((schema\.)?budgets\)/);
    });
  }

  it("spendingUnits reads spending lines only (income budgets are never overspent)", () => {
    const src = read("src/lib/budgets/month-units.ts");
    expect(src).toMatch(/month\.spending/);
    expect(src).not.toMatch(/month\.income/);
  });

  it("the phone app's per-category list leaves income budgets out", () => {
    expect(read("src/app/api/budgets/route.ts")).toMatch(/filter\(\(b\) => b\.categoryType !== "I"\)/);
  });
});
