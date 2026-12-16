/**
 * The Add / Edit loan form (2026-11-29, GH #479 redesign). Pure and
 * browser-safe: form state, seeding from a loan, validation, the payload sent
 * to /api/loans, and the live summary under the form (built with the real
 * calculator, so it shows exactly what will be saved).
 *
 * The form asks for the length the way people know it ("5 years", "60
 * months", "260 payments") at the chosen frequency, or the payment amount, or
 * the user's own schedule (a CSV). A length in payments is stored exactly as
 * `paymentCount`; years and months as `termMonths`.
 */
import {
  buildLoanSchedule,
  LoanValidationError,
  PERIODS_PER_YEAR,
  type ManualScheduleRow,
  type PaymentFrequency,
} from "@/lib/loan-calculator";
import { normalizeLoanLabel, type LoanRepayment } from "@/lib/loans/loan-shape";

export type LoanSetBy = "length" | "amount" | "own";
export type LoanLengthUnit = "years" | "months" | "payments";
export type LoanInterestMethod = "rate" | "flat" | "total";

export type LoanFormState = {
  name: string;
  label: string;
  accountId: string;
  currency: string;
  repayment: LoanRepayment;
  principal: string;
  startDate: string;
  paymentFrequency: PaymentFrequency;
  endPayment: string;
  setBy: LoanSetBy;
  length: string;
  lengthUnit: LoanLengthUnit;
  paymentAmount: string;
  extraPayment: string;
  interestMethod: LoanInterestMethod;
  annualRate: string;
  interestAmount: string;
  interestCategoryId: string;
  note: string;
};

/** The loan fields the form reads (as GET /api/loans returns them). */
export type LoanForForm = {
  name?: string | null;
  type?: string | null;
  label?: string | null;
  accountId?: number | null;
  currency?: string | null;
  repayment?: string | null;
  principal: number;
  startDate: string;
  paymentFrequency?: string | null;
  residualValue?: number | null;
  termMonths?: number | null;
  paymentCount?: number | null;
  paymentAmount?: number | null;
  extraPayment?: number | null;
  interestMethod?: string | null;
  annualRate?: number | null;
  interestAmount?: number | null;
  interestCategoryId?: number | null;
  note?: string | null;
  scheduleMode?: "calculated" | "manual";
};

export const FREQUENCY_CHOICES: Array<{ value: PaymentFrequency; label: string; each: string }> = [
  { value: "weekly", label: "Weekly", each: "weekly" },
  { value: "biweekly", label: "Every 2 weeks", each: "every-2-week" },
  { value: "semi_monthly", label: "Twice a month", each: "twice-a-month" },
  { value: "monthly", label: "Monthly", each: "monthly" },
  { value: "quarterly", label: "Every 3 months", each: "quarterly" },
  { value: "annual", label: "Once a year", each: "yearly" },
];

export function frequencyWord(freq: string): string {
  return FREQUENCY_CHOICES.find((f) => f.value === freq)?.each ?? "monthly";
}

const isFrequency = (v: unknown): v is PaymentFrequency => FREQUENCY_CHOICES.some((f) => f.value === v);

export function blankLoanForm(currency: string): LoanFormState {
  return {
    name: "",
    label: "",
    accountId: "",
    currency,
    repayment: "standard",
    principal: "",
    startDate: "",
    paymentFrequency: "monthly",
    endPayment: "",
    setBy: "length",
    length: "",
    lengthUnit: "years",
    paymentAmount: "",
    extraPayment: "0",
    interestMethod: "rate",
    annualRate: "",
    interestAmount: "",
    interestCategoryId: "",
    note: "",
  };
}

const str = (n: number | null | undefined) => (n == null ? "" : String(n));

/** Seed the form from a saved loan's NATIVE fields (never the converted companions). */
export function loanFormFromLoan(loan: LoanForForm): LoanFormState {
  const freq = isFrequency(loan.paymentFrequency) ? loan.paymentFrequency : "monthly";
  const base: LoanFormState = {
    ...blankLoanForm(loan.currency ?? "USD"),
    name: loan.name ?? "",
    label: loan.label ?? loan.type ?? "",
    accountId: str(loan.accountId),
    repayment: loan.repayment === "balloon" || (loan.residualValue ?? 0) > 0 ? "balloon" : "standard",
    principal: String(loan.principal),
    startDate: loan.startDate,
    paymentFrequency: freq,
    endPayment: str(loan.residualValue),
    extraPayment: String(loan.extraPayment ?? 0),
    interestMethod: loan.interestMethod === "flat" || loan.interestMethod === "total" ? loan.interestMethod : "rate",
    annualRate: str(loan.annualRate),
    interestAmount: str(loan.interestAmount),
    interestCategoryId: str(loan.interestCategoryId),
    note: loan.note ?? "",
  };
  if (loan.scheduleMode === "manual") return { ...base, setBy: "own" };
  if (loan.paymentAmount != null && loan.paymentAmount > 0 && loan.termMonths == null && loan.paymentCount == null) {
    return { ...base, setBy: "amount", paymentAmount: String(loan.paymentAmount) };
  }
  if (loan.paymentCount != null) return { ...base, setBy: "length", length: String(loan.paymentCount), lengthUnit: "payments" };
  const tm = loan.termMonths;
  if (tm != null && tm > 0 && tm % 12 === 0) return { ...base, setBy: "length", length: String(tm / 12), lengthUnit: "years" };
  return { ...base, setBy: "length", length: str(tm), lengthUnit: "months" };
}

const num = (v: string): number => {
  const n = parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

/** The length as the server stores it: an exact payment count, or a whole term in months. */
export function lengthToTerm(form: Pick<LoanFormState, "length" | "lengthUnit" | "paymentFrequency">): { termMonths: number | null; paymentCount: number | null } {
  const L = num(form.length);
  if (!(L > 0)) return { termMonths: null, paymentCount: null };
  if (form.lengthUnit === "payments") return { termMonths: null, paymentCount: Math.round(L) };
  if (form.lengthUnit === "years") {
    const months = L * 12;
    // A whole number of months stores as months; a fraction (2.5 weeks of years...) as an exact count.
    if (Number.isInteger(Math.round(months * 1000) / 1000)) return { termMonths: Math.round(months), paymentCount: null };
    return { termMonths: null, paymentCount: Math.max(1, Math.round(L * PERIODS_PER_YEAR[form.paymentFrequency])) };
  }
  return { termMonths: Math.round(L), paymentCount: null };
}

export function validateLoanForm(form: LoanFormState, ownRows: readonly ManualScheduleRow[] | null, editingManual: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (!form.name.trim()) e.name = "Give the loan a name";
  const P = num(form.principal);
  if (!(P > 0)) e.principal = "Enter the amount borrowed";
  if (!form.startDate) e.startDate = "Enter the start date";
  if (form.repayment === "balloon") {
    const B = num(form.endPayment);
    if (!(B > 0)) e.endPayment = "Enter the end payment";
    else if (P > 0 && B >= P) e.endPayment = "The end payment must be less than the amount borrowed";
  }
  if (form.setBy === "length" && !(num(form.length) > 0)) e.length = "Enter how long the loan runs";
  if (form.setBy === "amount" && !(num(form.paymentAmount) > 0)) e.paymentAmount = "Enter the payment amount";
  if (form.setBy === "own" && !editingManual && !(ownRows && ownRows.length)) e.own = "Upload your schedule, or choose how long or a payment amount";
  if (form.setBy !== "own" && form.extraPayment !== "" && !(num(form.extraPayment) >= 0)) e.extraPayment = "Extra must be 0 or more";
  if (form.interestMethod === "rate") {
    const r = num(form.annualRate);
    if (!(r >= 0)) e.interest = "Enter the yearly rate";
    else if (r > 100) e.interest = "The rate must be 100% or less";
  } else if (!(num(form.interestAmount) >= 0)) {
    e.interest = form.interestMethod === "flat" ? "Enter the interest charged with each payment" : "Enter the total interest";
  }
  return e;
}

/** The body for POST (create) or PUT (edit, plus `id`) /api/loans. */
export function buildLoanPayload(form: LoanFormState, ownRows: readonly ManualScheduleRow[] | null) {
  const term = lengthToTerm(form);
  const own = form.setBy === "own";
  return {
    name: form.name.trim(),
    label: normalizeLoanLabel(form.label),
    repayment: form.repayment,
    principal: num(form.principal),
    currency: form.currency,
    accountId: form.accountId ? Number(form.accountId) : null,
    startDate: form.startDate,
    paymentFrequency: form.paymentFrequency,
    residualValue: form.repayment === "balloon" ? num(form.endPayment) : null,
    // A new own-schedule loan is created with the CSV's number of payments so it validates; its rows replace it right after.
    termMonths: form.setBy === "length" ? term.termMonths : null,
    paymentCount: form.setBy === "length" ? term.paymentCount : own && ownRows?.length ? ownRows.length : null,
    paymentAmount: form.setBy === "amount" ? num(form.paymentAmount) : null,
    extraPayment: own ? 0 : num(form.extraPayment) || 0,
    interestMethod: form.interestMethod,
    annualRate: form.interestMethod === "rate" ? num(form.annualRate) : num(form.annualRate) || 0,
    interestAmount: form.interestMethod === "rate" ? null : num(form.interestAmount),
    interestCategoryId: form.interestCategoryId ? Number(form.interestCategoryId) : null,
    note: form.note,
  };
}

export type LoanFormSummary =
  | { kind: "empty" }
  | {
      kind: "error";
      message: string;
      /** `message` as `serverMessages.loanErrors.<code>` + params, for other languages. */
      code?: string;
      params?: Record<string, string | number>;
    }
  | { kind: "own"; payments: number | null; firstDate: string | null; lastDate: string | null }
  | {
      kind: "ok";
      payments: number;
      payment: number;
      endPayment: number;
      totalInterest: number;
      firstDate: string;
      payoffDate: string;
      effectiveAnnualRate: number | null;
    };

/** What the form will create, worked out with the same calculator the server uses. */
export function loanFormSummary(form: LoanFormState, ownRows: readonly ManualScheduleRow[] | null): LoanFormSummary {
  if (form.setBy === "own") {
    if (!ownRows || ownRows.length === 0) return { kind: "own", payments: null, firstDate: null, lastDate: null };
    return { kind: "own", payments: ownRows.length, firstDate: ownRows[0].date, lastDate: ownRows[ownRows.length - 1].date };
  }
  const p = buildLoanPayload(form, null);
  if (!(p.principal > 0) || !form.startDate) return { kind: "empty" };
  if (p.termMonths == null && p.paymentCount == null && !(p.paymentAmount && p.paymentAmount > 0)) return { kind: "empty" };
  try {
    const s = buildLoanSchedule({
      principal: p.principal,
      annualRate: p.annualRate,
      termMonths: p.termMonths,
      paymentCount: p.paymentCount,
      startDate: p.startDate,
      paymentAmount: p.paymentAmount,
      paymentFrequency: p.paymentFrequency,
      extraPayment: p.extraPayment,
      residualValue: p.residualValue,
      interestMethod: p.interestMethod,
      interestAmount: p.interestAmount,
    });
    const rows = s.schedule;
    if (!rows.length) return { kind: "empty" };
    return {
      kind: "ok",
      payments: rows.length,
      payment: s.paymentPerPeriod,
      endPayment: p.residualValue ?? 0,
      totalInterest: s.totalInterest,
      firstDate: rows[0].date,
      payoffDate: s.payoffDate,
      effectiveAnnualRate: s.effectiveAnnualRate,
    };
  } catch (err) {
    if (err instanceof LoanValidationError) {
      return {
        kind: "error",
        message: err.message,
        ...(err.code ? { code: err.code } : {}),
        ...(err.params ? { params: err.params } : {}),
      };
    }
    return { kind: "empty" };
  }
}

/** "4 yr 5 mo" for a number of payments at a frequency. */
export function paymentsSpan(payments: number, freq: string): string {
  const months = Math.round((payments * 12) / (PERIODS_PER_YEAR[freq as PaymentFrequency] ?? 12));
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y ? `${y} yr` : "", m ? `${m} mo` : ""].filter(Boolean).join(" ") || "under a month";
}
