/** Feedback #37 follow-up: the Transactions CSV export writes split parts. */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { splitExportLines } from "@/lib/transactions/split-export";

describe("splitExportLines", () => {
  const base = { id: 1, amount: -100, categoryId: 9, categoryName: "Shopping", payee: "Store" };

  it("leaves an unsplit row alone", () => {
    expect(splitExportLines(base)).toEqual([base]);
  });

  it("writes one line per split and the remainder under the parent's category", () => {
    const lines = splitExportLines({
      ...base,
      splits: [
        { categoryId: 1, categoryName: "Dining", amount: -20 },
        { categoryId: 2, categoryName: "Fitness", amount: -50 },
        { categoryId: 3, categoryName: "Zero", amount: 0 },
      ],
    });
    expect(lines.map((l) => [l.categoryName, l.amount, l.payee])).toEqual([
      ["Dining", -20, "Store"],
      ["Fitness", -50, "Store"],
      ["Shopping", -30, "Store"],
    ]);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(-100);
  });

  it("adds no remainder line when the splits cover the amount", () => {
    const lines = splitExportLines({ ...base, splits: [{ categoryId: 1, categoryName: "Dining", amount: -100 }] });
    expect(lines).toHaveLength(1);
  });

  it("is what the Transactions export uses, from a client-safe module", () => {
    const ws = fs.readFileSync(path.join(__dirname, "../src/app/(app)/transactions/_components/transactions-workspace.tsx"), "utf8");
    expect(ws).toMatch(/flatMap\(\(t\) => splitExportLines\(t\)\)/);
    const mod = fs.readFileSync(path.join(__dirname, "../src/lib/transactions/split-export.ts"), "utf8");
    expect(mod).not.toMatch(/@\/db|drizzle/);
  });
});
