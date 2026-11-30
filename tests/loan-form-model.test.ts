/**
 * GH #479: the redesigned Add / Edit loan form's pure model. The length is
 * given in years, months or payments at the chosen frequency; or the payment
 * amount; or the user's own schedule. The summary uses the real calculator.
 */
import { describe, it, expect } from "vitest";
import {
  blankLoanForm,
  buildLoanPayload,
  lengthToTerm,
  loanFormFromLoan,
  loanFormSummary,
  paymentsSpan,
  validateLoanForm,
  type LoanFormState,
} from "@/lib/loans/form-model";
import { buildLoanSchedule } from "@/lib/loan-calculator";

const filled = (over: Partial<LoanFormState> = {}): LoanFormState => ({
  ...blankLoanForm("CAD"),
  name: "Honda Civic",
  label: "Car lease",
  principal: "32000",
  startDate: "2025-03-01",
  length: "4",
  lengthUnit: "years",
  annualRate: "4.99",
  ...over,
});

describe("length", () => {
  it("years and months store as months, payments as an exact count", () => {
    expect(lengthToTerm({ length: "5", lengthUnit: "years", paymentFrequency: "weekly" })).toEqual({ termMonths: 60, paymentCount: null });
    expect(lengthToTerm({ length: "2.5", lengthUnit: "years", paymentFrequency: "monthly" })).toEqual({ termMonths: 30, paymentCount: null });
    expect(lengthToTerm({ length: "1.3", lengthUnit: "years", paymentFrequency: "weekly" })).toEqual({ termMonths: null, paymentCount: 68 });
    expect(lengthToTerm({ length: "60", lengthUnit: "months", paymentFrequency: "monthly" })).toEqual({ termMonths: 60, paymentCount: null });
    expect(lengthToTerm({ length: "260", lengthUnit: "payments", paymentFrequency: "weekly" })).toEqual({ termMonths: null, paymentCount: 260 });
    expect(lengthToTerm({ length: "", lengthUnit: "years", paymentFrequency: "monthly" })).toEqual({ termMonths: null, paymentCount: null });
  });
});

describe("seeding from a saved loan", () => {
  const base = { principal: 20000, startDate: "2025-01-01", currency: "USD", annualRate: 6 };

  it("reads the way the loan was set up", () => {
    expect(loanFormFromLoan({ ...base, termMonths: 60 })).toMatchObject({ setBy: "length", length: "5", lengthUnit: "years" });
    expect(loanFormFromLoan({ ...base, termMonths: 45 })).toMatchObject({ setBy: "length", length: "45", lengthUnit: "months" });
    expect(loanFormFromLoan({ ...base, termMonths: 23, paymentCount: 100 })).toMatchObject({ length: "100", lengthUnit: "payments" });
    expect(loanFormFromLoan({ ...base, termMonths: null, paymentAmount: 450 })).toMatchObject({ setBy: "amount", paymentAmount: "450" });
    expect(loanFormFromLoan({ ...base, termMonths: 60, scheduleMode: "manual" })).toMatchObject({ setBy: "own" });
  });

  it("a residual means balloon, and the label comes from label or type", () => {
    expect(loanFormFromLoan({ ...base, termMonths: 48, residualValue: 9000, type: "lease" })).toMatchObject({ repayment: "balloon", endPayment: "9000", label: "lease" });
    expect(loanFormFromLoan({ ...base, termMonths: 48, label: "Car loan", type: "Car loan" }).label).toBe("Car loan");
  });
});

describe("payload", () => {
  it("a standard loan sends no end payment, whatever was typed before", () => {
    const p = buildLoanPayload(filled({ repayment: "standard", endPayment: "9000" }), null);
    expect(p).toMatchObject({ repayment: "standard", residualValue: null, termMonths: 48, paymentCount: null, paymentAmount: null, label: "Car lease" });
  });

  it("payment amount mode sends no length", () => {
    const p = buildLoanPayload(filled({ setBy: "amount", paymentAmount: "520" }), null);
    expect(p).toMatchObject({ termMonths: null, paymentCount: null, paymentAmount: 520 });
  });

  it("own schedule creates the loan with the CSV's number of payments", () => {
    const rows = [
      { date: "2025-04-01", payment: 500, interest: 100 },
      { date: "2025-05-01", payment: 500, interest: 98 },
    ];
    const p = buildLoanPayload(filled({ setBy: "own" }), rows);
    expect(p).toMatchObject({ paymentCount: 2, termMonths: null, paymentAmount: null, extraPayment: 0 });
  });
});

describe("validation", () => {
  it("names each missing field", () => {
    const e = validateLoanForm(blankLoanForm("USD"), null, false);
    expect(Object.keys(e).sort()).toEqual(["interest", "length", "name", "principal", "startDate"]);
  });

  it("a balloon needs an end payment below the amount borrowed", () => {
    expect(validateLoanForm(filled({ repayment: "balloon", endPayment: "" }), null, false).endPayment).toBeTruthy();
    expect(validateLoanForm(filled({ repayment: "balloon", endPayment: "40000" }), null, false).endPayment).toMatch(/less than/);
    expect(validateLoanForm(filled({ repayment: "balloon", endPayment: "14000" }), null, false)).toEqual({});
  });

  it("own schedule needs a CSV on a new loan, not on one that already has its own", () => {
    expect(validateLoanForm(filled({ setBy: "own" }), null, false).own).toBeTruthy();
    expect(validateLoanForm(filled({ setBy: "own" }), null, true).own).toBeUndefined();
  });
});

describe("summary", () => {
  it("matches the calculator exactly", () => {
    const s = loanFormSummary(filled({ repayment: "balloon", endPayment: "14000" }), null);
    const direct = buildLoanSchedule({ principal: 32000, annualRate: 4.99, termMonths: 48, startDate: "2025-03-01", paymentFrequency: "monthly", residualValue: 14000 });
    expect(s.kind).toBe("ok");
    if (s.kind !== "ok") return;
    expect(s.payments).toBe(48);
    expect(s.payment).toBe(direct.paymentPerPeriod);
    expect(s.endPayment).toBe(14000);
    expect(s.totalInterest).toBe(direct.totalInterest);
    expect(s.firstDate).toBe("2025-04-01");
  });

  it("says when a payment can't cover the interest", () => {
    const s = loanFormSummary(filled({ setBy: "amount", paymentAmount: "50" }), null);
    expect(s.kind).toBe("error");
  });

  it("is empty until there is enough to work it out, and counts own rows", () => {
    expect(loanFormSummary(blankLoanForm("USD"), null).kind).toBe("empty");
    expect(loanFormSummary(filled({ setBy: "own" }), [{ date: "2025-04-01", payment: 1, interest: 0 }])).toMatchObject({ kind: "own", payments: 1 });
  });

  it("spans read in years and months", () => {
    expect(paymentsSpan(228, "weekly")).toBe("4 yr 5 mo");
    expect(paymentsSpan(48, "monthly")).toBe("4 yr");
  });
});
