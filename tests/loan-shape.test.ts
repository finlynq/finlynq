/**
 * GH #479 loans redesign: a free label, and `repayment` (standard | balloon)
 * plus the interest/payment fields deciding how a loan works. One write rule
 * (`resolveLoanShape`) for REST and MCP; budgets no longer read the label.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  normalizeLoanLabel,
  resolveLoanRepayment,
  resolveLoanShape,
  residualForRepayment,
  type LoanShapeExisting,
} from "@/lib/loans/loan-shape";
import { buildLoanSchedule, loanScheduleExtras, termPeriods } from "@/lib/loan-calculator";
import { automaticBudgetRole } from "@/lib/budgets/lines";

describe("labels", () => {
  it("keeps what people type and reads the old keys as words", () => {
    expect(normalizeLoanLabel("  Dad's   loan ")).toBe("Dad's loan");
    expect(normalizeLoanLabel("auto")).toBe("Car loan");
    expect(normalizeLoanLabel("student_loan")).toBe("Student loan");
    expect(normalizeLoanLabel("Student Loan")).toBe("Student loan");
    expect(normalizeLoanLabel("personal")).toBe("Personal loan");
    expect(normalizeLoanLabel("credit_card")).toBe("Credit card");
    expect(normalizeLoanLabel("")).toBe("Loan");
    expect(normalizeLoanLabel(null)).toBe("Loan");
    expect(normalizeLoanLabel("x".repeat(80))).toHaveLength(60);
  });

  it("the migration maps the old keys exactly as normalizeLoanLabel does", () => {
    const sql = readFileSync("scripts/migrations/20261129_loans_repayment_and_label.sql", "utf8");
    const caseBlock = sql.slice(sql.indexOf("UPDATE loans SET type = CASE"), sql.indexOf("ELSE type END"));
    const pairs = [...caseBlock.matchAll(/WHEN '([a-z]+)' THEN '([^']+)'/g)];
    expect(pairs.length).toBeGreaterThanOrEqual(13);
    for (const [, key, label] of pairs) expect(normalizeLoanLabel(key), key).toBe(label);
  });
});

describe("repayment", () => {
  it("is explicit, else a residual or the old lease type means balloon", () => {
    expect(resolveLoanRepayment({ repayment: "standard", residualValue: 500 })).toBe("standard");
    expect(resolveLoanRepayment({ residualValue: 500 })).toBe("balloon");
    expect(resolveLoanRepayment({ type: "lease" })).toBe("balloon");
    expect(resolveLoanRepayment({ type: "Mortgage" })).toBe("standard");
  });

  it("a standard loan never keeps an end payment", () => {
    expect(residualForRepayment("standard", 8000)).toBeNull();
    expect(residualForRepayment("balloon", 8000)).toBe(8000);
  });
});

describe("resolveLoanShape (REST + MCP write rule)", () => {
  const existing: LoanShapeExisting = {
    type: "Car lease",
    repayment: "balloon",
    residualValue: 14000,
    paymentCount: null,
    termMonths: 48,
    paymentFrequency: "monthly",
  };

  it("create: label from label or the older type, default Loan", () => {
    const a = resolveLoanShape({ label: "Car loan", termMonths: 60 });
    expect(a.ok && a.shape.label).toBe("Car loan");
    const b = resolveLoanShape({ type: "auto", termMonths: 60 });
    expect(b.ok && b.shape.label).toBe("Car loan");
    const c = resolveLoanShape({ termMonths: 60 });
    expect(c.ok && c.shape.label).toBe("Loan");
  });

  it("refuses a balloon with no end payment", () => {
    const r = resolveLoanShape({ repayment: "balloon", termMonths: 48 });
    expect(r.ok).toBe(false);
  });

  it("an exact payment count also stores the matching whole term", () => {
    const r = resolveLoanShape({ paymentCount: 101, paymentFrequency: "weekly" });
    expect(r.ok && r.shape).toMatchObject({ paymentCount: 101, termMonths: 23 });
  });

  it("update: switching to standard clears the residual; no label means unchanged", () => {
    const r = resolveLoanShape({ repayment: "standard" }, existing);
    expect(r.ok && r.shape).toMatchObject({ label: undefined, repayment: "standard", residualValue: null });
  });

  it("update from an older client that only sends residualValue", () => {
    const zero = resolveLoanShape({ residualValue: 0 }, existing);
    expect(zero.ok && zero.shape.repayment).toBe("standard");
    const untouched = resolveLoanShape({ label: "Lease" }, existing);
    expect(untouched.ok && untouched.shape).toMatchObject({ repayment: "balloon", residualValue: 14000 });
  });

  it("update: a term in months drops a stored count; a frequency change keeps the count", () => {
    const withCount = { ...existing, paymentCount: 100, termMonths: 23, paymentFrequency: "weekly" };
    const t = resolveLoanShape({ termMonths: 36 }, withCount);
    expect(t.ok && t.shape).toMatchObject({ termMonths: 36, paymentCount: null });
    const f = resolveLoanShape({ paymentFrequency: "biweekly" }, withCount);
    expect(f.ok && f.shape).toMatchObject({ termMonths: 46, paymentCount: undefined });
  });
});

describe("exact payment counts in the calculator", () => {
  it("101 weekly payments are 101, never rounded through months", () => {
    const base = { principal: 10000, annualRate: 6, startDate: "2026-01-01", paymentFrequency: "weekly" as const };
    expect(buildLoanSchedule({ ...base, termMonths: 23, paymentCount: 101 }).schedule).toHaveLength(101);
    // Through months alone, 23 months weekly is 100 payments.
    expect(buildLoanSchedule({ ...base, termMonths: 23 }).schedule).toHaveLength(100);
    expect(termPeriods({ termMonths: 60, paymentCount: null }, 12)).toBe(60);
    expect(termPeriods({ termMonths: null, paymentCount: null }, 12)).toBeNull();
  });

  it("the count reaches every schedule build through loanScheduleExtras", () => {
    expect(loanScheduleExtras({ payment_count: "101" }).paymentCount).toBe(101);
    expect(loanScheduleExtras({ paymentCount: null }).paymentCount).toBeNull();
  });
});

describe("budgets no longer read the label", () => {
  it("any loan-linked account is a debt payment", () => {
    expect(automaticBudgetRole(["Car loan"])).toBe("debt_payment");
    expect(automaticBudgetRole(["anything at all"])).toBe("debt_payment");
    expect(automaticBudgetRole([])).toBe("categories");
  });
});

describe("wiring", () => {
  it("REST and MCP both write through resolveLoanShape", () => {
    expect(readFileSync("src/app/api/loans/route.ts", "utf8").match(/resolveLoanShape\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(readFileSync("mcp-server/tools/loans.ts", "utf8").match(/resolveLoanShape\(/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("the schema declares the new columns and checks", () => {
    const schema = readFileSync("src/db/schema-pg.ts", "utf8");
    expect(schema).toMatch(/repayment: text\("repayment"\)\.notNull\(\)\.default\("standard"\)/);
    expect(schema).toMatch(/paymentCount: integer\("payment_count"\)/);
    expect(schema).toContain('check("loans_repayment_check"');
  });

  it("the web form offers no fixed type list and no credit card", () => {
    const page = readFileSync("src/app/(app)/loans/page.tsx", "utf8");
    expect(page).not.toContain('value="credit_card"');
    expect(page).toContain("<LoanForm");
  });
});
