/**
 * GH #493: credit limit on cards and credit lines. One optional amount per
 * liability account (`accounts.credit_limit`, account currency); available
 * credit and % used are worked out from the balance, never stored.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { creditUsage, creditUsedLabel, parseCreditLimit } from "@/lib/accounts/credit-limit";

describe("creditUsage", () => {
  it("works out available credit and the share used", () => {
    // The issue's example: limit 5,000, 1,250 owed (stored negative).
    expect(creditUsage({ type: "L", balance: -1250, creditLimit: 5000 })).toEqual({
      limit: 5000,
      owed: 1250,
      available: 3750,
      used: 0.25,
      level: "ok",
    });
  });

  it("changes level at 30% and 90%", () => {
    const level = (owed: number) => creditUsage({ type: "L", balance: -owed, creditLimit: 1000 })?.level;
    expect([level(299), level(300), level(899), level(900), level(1200)]).toEqual([
      "ok",
      "high",
      "high",
      "near_limit",
      "near_limit",
    ]);
  });

  it("over the limit: available is negative, used is above 1", () => {
    expect(creditUsage({ type: "L", balance: -1100, creditLimit: 1000 })).toMatchObject({ available: -100, used: 1.1 });
  });

  it("an overpaid card has more available than its limit and 0% used", () => {
    expect(creditUsage({ type: "L", balance: 6.16, creditLimit: 1000 })).toMatchObject({
      owed: -6.16,
      available: 1006.16,
      used: 0,
      level: "ok",
    });
  });

  it("is nothing without a limit, or on an asset account", () => {
    expect(creditUsage({ type: "L", balance: -5 })).toBeNull();
    expect(creditUsage({ type: "L", balance: -5, creditLimit: null })).toBeNull();
    expect(creditUsage({ type: "L", balance: -5, creditLimit: 0 })).toBeNull();
    expect(creditUsage({ type: "A", balance: 500, creditLimit: 1000 })).toBeNull();
  });
});

describe("creditUsedLabel", () => {
  it("never reads as unused or full when it isn't", () => {
    expect(creditUsedLabel(0)).toBe("0%");
    expect(creditUsedLabel(0.002)).toBe("<1%");
    expect(creditUsedLabel(0.25)).toBe("25%");
    expect(creditUsedLabel(0.998)).toBe("99%");
    expect(creditUsedLabel(1)).toBe("100%");
    expect(creditUsedLabel(1.1)).toBe("110%");
  });
});

describe("parseCreditLimit", () => {
  it("empty clears it, an amount above 0 sets it, anything else is refused", () => {
    expect(parseCreditLimit("  ")).toEqual({ value: null });
    expect(parseCreditLimit("5000.50")).toEqual({ value: 5000.5 });
    for (const bad of ["0", "-5", "abc", "1e13"]) expect(parseCreditLimit(bad)).toHaveProperty("error");
  });
});

describe("wiring", () => {
  const read = (p: string) => readFileSync(p, "utf8");

  it("is written by the API, the dialog and MCP, and shown on both account pages", () => {
    const route = read("src/app/api/accounts/route.ts");
    expect(route.match(/creditLimit: creditLimitSchema/g)).toHaveLength(2);
    expect(read("src/app/(app)/accounts/_components/account-dialog.tsx")).toMatch(/creditLimit: form\.type === "L"/);
    expect(read("src/app/(app)/accounts/page.tsx")).toMatch(/<CreditUsageBar\s+variant="row"/);
    expect(read("src/app/(app)/accounts/[id]/page.tsx")).toMatch(/<CreditUsageBar\s+variant="card"/);
    expect(read("mcp-server/tools/accounts.ts").match(/credit_limit: z\.number\(\)\.positive\(\)/g)).toHaveLength(2);
    expect(read("mcp-server/tools/reads.ts")).toMatch(/creditUsage\(\{/);
  });

  it("the balance query returns it (the Accounts list reads /api/dashboard)", () => {
    const q = read("src/lib/queries.ts");
    const body = q.slice(q.indexOf("export async function getAccountBalances"), q.indexOf("export async function getMonthlySpending"));
    expect(body.match(/accounts\.creditLimit/g)).toHaveLength(2);
  });
});
