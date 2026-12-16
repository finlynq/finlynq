/**
 * GH #524 — find transactions by amount: the search box matches "42.50" /
 * "$42.50", and the Amount column's "=" filter finds +42.50 and -42.50.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { amountMatches, parseSearchAmount, rowAmountMatches } from "@/lib/transactions/amount-match";
import { filterTextRows, type TextFilterRow } from "@/lib/transactions/search-match";

const read = (p: string) => readFileSync(path.join(path.resolve(__dirname, ".."), p), "utf8");

describe("parseSearchAmount", () => {
  it("reads the ways people type an amount", () => {
    expect(parseSearchAmount("42.50")).toBe(42.5);
    expect(parseSearchAmount("42.5")).toBe(42.5);
    expect(parseSearchAmount("$42.50")).toBe(42.5);
    expect(parseSearchAmount(" $ 42.50 ")).toBe(42.5);
    expect(parseSearchAmount("-42.50")).toBe(-42.5);
    expect(parseSearchAmount("-$42.50")).toBe(-42.5);
    expect(parseSearchAmount("$-42.50")).toBe(-42.5);
    expect(parseSearchAmount("1,234.56")).toBe(1234.56);
    expect(parseSearchAmount("1234")).toBe(1234);
    expect(parseSearchAmount("€12")).toBe(12);
  });

  it("refuses text that isn't an amount", () => {
    for (const t of ["", "coffee", "42.50 coffee", "1,23", "12,3456", "--42", "4.2.1", "$", ".50", null, undefined]) {
      expect(parseSearchAmount(t as string)).toBeNull();
    }
  });
});

describe("amountMatches", () => {
  it("matches the size of the amount, in or out", () => {
    expect(amountMatches(42.5, 42.5)).toBe(true);
    expect(amountMatches(-42.5, 42.5)).toBe(true);
    expect(amountMatches(-42.49999999, 42.5)).toBe(true); // double precision
    expect(amountMatches(42.51, 42.5)).toBe(false);
    expect(amountMatches(null, 42.5)).toBe(false);
  });

  it("keeps the sign when the minus is typed", () => {
    expect(amountMatches(-42.5, -42.5)).toBe(true);
    expect(amountMatches(42.5, -42.5)).toBe(false);
  });

  it("counts the entered amount (what a foreign-currency row shows)", () => {
    expect(rowAmountMatches({ amount: -58.12, enteredAmount: -42.5 }, 42.5)).toBe(true);
    expect(rowAmountMatches({ amount: -58.12, enteredAmount: null }, 42.5)).toBe(false);
  });
});

describe("search box", () => {
  const row = (id: number, payee: string, amount: number, enteredAmount: number | null = null): TextFilterRow => ({
    id, payee, note: null, tags: null, accountName: null, accountAlias: null, portfolioHolding: null, amount, enteredAmount,
  });
  const rows = [
    row(1, "Corner Cafe", -42.5),
    row(2, "Refund", 42.5),
    row(3, "Groceries", -12.99),
    row(4, "Invoice 42.50", -100),
    row(5, "Hotel", -61.3, -42.5),
  ];

  it("finds amounts in or out, plus text matches", () => {
    expect(filterTextRows(rows, { search: "42.50" }).map((r) => r.id)).toEqual([1, 2, 4, 5]);
    expect(filterTextRows(rows, { search: "$42.50" }).map((r) => r.id)).toEqual([1, 2, 5]);
    expect(filterTextRows(rows, { search: "-42.50" }).map((r) => r.id)).toEqual([1, 5]);
  });

  it("text searches are unchanged", () => {
    expect(filterTextRows(rows, { search: "cafe" }).map((r) => r.id)).toEqual([1]);
  });
});

describe("wiring", () => {
  it("the Amount = filter uses the same tolerant, sign-free rule in SQL", () => {
    const src = read("src/lib/queries.ts");
    expect(src).toMatch(/abs\(abs\(\$\{col\}\) - \$\{x\}\) < \$\{tol\}/);
    expect(src).toMatch(/or\(near\(transactions\.amount\), near\(transactions\.enteredAmount\)\)/);
  });

  it("the search scan reads both amounts", () => {
    expect(read("src/lib/transactions/search-scan.ts")).toMatch(/amount: r\.amount,\s*\n\s*enteredAmount: r\.enteredAmount,/);
  });
});
