// Loans — pure helpers for the Loans screen. Mirrors the web rule in
// pf-app `src/lib/loan-status.ts`; keep the two in sync.

import type {
  LoanFormData,
  LoanInterestMethod,
  LoanScheduleRow,
  LoanSummary,
} from "../../../shared/types";
import { isValidIsoDate } from "./subscriptions";
import { tr } from "../i18n";
import { formatPercent } from "../i18n/format";

/**
 * A word table whose values are read from the catalog when used (never at
 * module load, which would freeze English). English values are unchanged.
 */
function lazyTable(prefix: string, keys: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) {
    Object.defineProperty(out, k, { enumerable: true, get: () => tr(`${prefix}.${k}`) });
  }
  return out;
}

const FREQUENCY_KEYS = ["weekly", "biweekly", "semi_monthly", "monthly", "quarterly", "annual"] as const;

/**
 * Short "per period" suffix for a payment on a loan's row, written straight
 * after the amount (hence the space before "2×/mo", which the web sets apart
 * with a margin instead). Same set as the web's `PAYMENT_FREQUENCY_SHORT` in
 * pf-app `src/lib/loans/list-view.ts`; keep the two in sync.
 */
// English: weekly "/wk", biweekly "/2 wk", semi_monthly " 2×/mo", monthly "/mo",
// quarterly "/qtr", annual "/yr" (catalog `loansLib.freqShort.*`).
export const PAYMENT_FREQUENCY_SHORT: Record<string, string> = lazyTable("loansLib.freqShort", FREQUENCY_KEYS);

// English: Weekly, Every 2 weeks, Twice a month, Monthly, Quarterly, Yearly
// (catalog `loansLib.freq.*`).
export const LOAN_FREQUENCY_LABEL: Record<string, string> = lazyTable("loansLib.freq", FREQUENCY_KEYS);

// GH #479: a loan's `type` is a free LABEL. Mirror of the web's
// `normalizeLoanLabel` (src/lib/loans/loan-shape.ts): the old fixed keys read
// as words, anything typed is kept. Keep the two in sync.
const LEGACY_LABELS: Record<string, string> = {
  mortgage: "Mortgage",
  lease: "Lease",
  loan: "Loan",
  studentloan: "Student loan",
  student: "Student loan",
  auto: "Car loan",
  autoloan: "Car loan",
  car: "Car loan",
  carloan: "Car loan",
  personal: "Personal loan",
  personalloan: "Personal loan",
  financing: "Financing",
  creditcard: "Credit card",
};

export function loanTypeLabel(type: string | null | undefined): string {
  const s = (type ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "Loan";
  return (LEGACY_LABELS[s.toLowerCase().replace(/[\s_-]+/g, "")] ?? s).slice(0, 60);
}

/**
 * Paid off: nothing left to pay (balance rounds to zero or no periods remain).
 *
 * The server sends `remainingBalance` / `periodsRemaining` as null for a loan
 * it could not schedule. That is NOT paid off — it is the loan most in need of
 * attention — and `null <= 0.5` is true in JS, so the nulls are checked first.
 *
 * A MANUAL schedule is only as long as the rows the user supplied, so "no
 * periods remain" does not mean paid off there; only the balance decides.
 */
export function isLoanCompleted(
  loan: Pick<LoanSummary, "remainingBalance" | "periodsRemaining" | "scheduleMode">,
): boolean {
  if (loan.remainingBalance == null || loan.periodsRemaining == null) return false;
  if (loan.remainingBalance <= 0.5) return true;
  return loan.scheduleMode !== "manual" && loan.periodsRemaining <= 0;
}

/** Active loans first-class, paid-off ones apart so they can stay hidden. */
export function splitLoans(loans: LoanSummary[]): { active: LoanSummary[]; completed: LoanSummary[] } {
  const active: LoanSummary[] = [];
  const completed: LoanSummary[] = [];
  for (const l of loans) (isLoanCompleted(l) ? completed : active).push(l);
  return { active, completed };
}

/**
 * The rate to show for a loan. A fixed-amount or total-interest loan is not
 * driven by `annualRate`, so its comparable yearly rate is shown instead and
 * labelled as such; a manual schedule has no single rate.
 */
export function loanRateLabel(
  loan: Pick<LoanSummary, "annualRate" | "interestMethod" | "effectiveAnnualRate" | "scheduleMode">,
): string {
  if (loan.scheduleMode === "manual") return tr("loansLib.manualSchedule");
  if ((loan.interestMethod ?? "rate") !== "rate" && loan.effectiveAnnualRate != null) {
    return tr("loansLib.effectiveRate", { rate: formatPercent(loan.effectiveAnnualRate) });
  }
  return formatPercent(loan.annualRate);
}

/**
 * A schedule split at `today` ("YYYY-MM-DD"): payments already due, and those
 * still to come. A payment due today counts as still to come, so the first
 * upcoming row is the next one to make.
 */
export function splitSchedule<T extends Pick<LoanScheduleRow, "date">>(
  rows: readonly T[],
  today: string,
): { past: T[]; upcoming: T[] } {
  const past: T[] = [];
  const upcoming: T[] = [];
  for (const r of rows) (r.date < today ? past : upcoming).push(r);
  return { past, upcoming };
}

/** Share of the original amount already paid down, 0 to 100. */
export function loanPaidPct(loan: Pick<LoanSummary, "principal" | "remainingBalance">): number {
  if (loan.remainingBalance == null || !(loan.principal > 0)) return 0;
  const pct = ((loan.principal - loan.remainingBalance) / loan.principal) * 100;
  return Math.max(0, Math.min(pct, 100));
}

/**
 * Totals across loans. Only the server's display-currency companions are
 * summed: the native amounts are in each loan's own currency and adding those
 * up under one symbol reports a mixed-currency book wrongly.
 */
export function loanTotals(loans: LoanSummary[]): { owed: number; monthly: number } {
  let owed = 0;
  let monthly = 0;
  for (const l of loans) {
    owed += l.remainingBalanceDisplay ?? 0;
    monthly += l.monthlyEquivalentPaymentDisplay ?? 0;
  }
  return { owed, monthly };
}

// ─── The loan form ────────────────────────────────────────────────────────
// One form state and one payload builder for create and edit, mirroring the
// web's Loans dialog (a second shape is how the two modes drift apart).

/** Suggestions under the Label field; the user may type anything (same list as the web). */
export const LOAN_LABEL_SUGGESTIONS = ["Mortgage", "Car loan", "Car lease", "Student loan", "Personal loan"];

export type LoanRepayment = "standard" | "balloon";
export const LOAN_REPAYMENT_OPTIONS: { value: LoanRepayment; label: string }[] = [
  { value: "standard", get label() { return tr("loansLib.repayment.standard"); } },
  { value: "balloon", get label() { return tr("loansLib.repayment.balloon"); } },
];

export type LoanSetBy = "length" | "amount";
export const LOAN_SET_BY_OPTIONS: { value: LoanSetBy; label: string }[] = [
  { value: "length", get label() { return tr("loansLib.setBy.length"); } },
  { value: "amount", get label() { return tr("loansLib.setBy.amount"); } },
];

export type LoanLengthUnit = "years" | "months" | "payments";
export const LOAN_LENGTH_UNIT_OPTIONS: { value: LoanLengthUnit; label: string }[] = [
  { value: "years", get label() { return tr("loansLib.lengthUnit.years"); } },
  { value: "months", get label() { return tr("loansLib.lengthUnit.months"); } },
  { value: "payments", get label() { return tr("loansLib.lengthUnit.payments"); } },
];

const PERIODS_PER_YEAR: Record<string, number> = { weekly: 52, biweekly: 26, semi_monthly: 24, monthly: 12, quarterly: 4, annual: 1 };

export const LOAN_FREQUENCY_OPTIONS: { value: string; readonly label: string }[] = FREQUENCY_KEYS.map((value) => ({
  value,
  get label() {
    return LOAN_FREQUENCY_LABEL[value];
  },
}));

/** How a loan's interest is worked out. Same three choices as the web form. */
export const LOAN_INTEREST_OPTIONS: { value: LoanInterestMethod; label: string; field: string; hint: string }[] = [
  interestOption("rate"),
  interestOption("flat"),
  interestOption("total"),
];

/** One interest choice; its words come from `loansLib.interest.<method>.*` when read. */
function interestOption(value: LoanInterestMethod): { value: LoanInterestMethod; label: string; field: string; hint: string } {
  return {
    value,
    get label() {
      return tr(`loansLib.interest.${value}.label`);
    },
    get field() {
      return tr(`loansLib.interest.${value}.field`);
    },
    get hint() {
      return tr(`loansLib.interest.${value}.hint`);
    },
  };
}

export interface LoanFormState {
  name: string;
  /** Free label (GH #479), e.g. "Car loan". Never changes the maths. */
  label: string;
  currency: string;
  principal: string;
  interestMethod: LoanInterestMethod;
  annualRate: string;
  interestAmount: string;
  /** standard (to 0) or balloon (a lump sum at the end = residualValue). */
  repayment: LoanRepayment;
  /** How the payments are set: a length (we work out the payment) or the payment. */
  setBy: LoanSetBy;
  length: string;
  lengthUnit: LoanLengthUnit;
  paymentAmount: string;
  paymentFrequency: string;
  extraPayment: string;
  residualValue: string;
  startDate: string;
  accountId: number | null;
}

const text = (n: number | null | undefined) => (n == null ? "" : String(n));

/**
 * The form for a new loan, or for editing `loan`. Edit seeds from the loan's
 * own figures in its own currency, never the display-currency companions:
 * saving those back would rewrite the loan in another currency.
 */
export function loanFormInit(loan: LoanSummary | null, today: string): LoanFormState {
  if (!loan) {
    return {
      name: "",
      label: "",
      currency: "",
      principal: "",
      interestMethod: "rate",
      annualRate: "",
      interestAmount: "",
      repayment: "standard",
      setBy: "length",
      length: "",
      lengthUnit: "years",
      paymentAmount: "",
      paymentFrequency: "monthly",
      extraPayment: "",
      residualValue: "",
      startDate: today,
      accountId: null,
    };
  }
  const tm = loan.termMonths;
  const count = loan.paymentCount ?? null;
  const byAmount = loan.paymentAmount != null && loan.paymentAmount > 0 && tm == null && count == null;
  return {
    name: loan.name ?? "",
    label: loan.label ?? loan.type ?? "",
    currency: loan.currency ?? "",
    principal: text(loan.principal),
    interestMethod: loan.interestMethod ?? "rate",
    annualRate: text(loan.annualRate),
    interestAmount: text(loan.interestAmount),
    repayment: loan.repayment === "balloon" || (loan.residualValue ?? 0) > 0 ? "balloon" : "standard",
    setBy: byAmount ? "amount" : "length",
    length: count != null ? String(count) : tm != null && tm > 0 && tm % 12 === 0 ? String(tm / 12) : text(tm),
    lengthUnit: count != null ? "payments" : tm != null && tm > 0 && tm % 12 === 0 ? "years" : "months",
    paymentAmount: byAmount ? text(loan.paymentAmount) : "",
    paymentFrequency: LOAN_FREQUENCY_LABEL[loan.paymentFrequency] ? loan.paymentFrequency : "monthly",
    extraPayment: loan.extraPayment ? String(loan.extraPayment) : "",
    residualValue: text(loan.residualValue),
    startDate: loan.startDate ?? today,
    accountId: loan.accountId ?? null,
  };
}

const num = (s: string) => parseFloat(s.trim().replace(",", "."));

/**
 * Check the form and build the request body, or say what is wrong. The server
 * checks again (and refuses a loan whose payment never pays it off); this
 * catches what can be said without a round trip.
 */
export function buildLoanPayload(
  f: LoanFormState,
): { ok: true; body: LoanFormData } | { ok: false; error: string } {
  const name = f.name.trim();
  if (!name) return { ok: false, error: tr("loansLib.errors.name") };

  const principal = num(f.principal);
  if (!Number.isFinite(principal) || principal <= 0) {
    return { ok: false, error: tr("loansLib.errors.principal") };
  }

  const currency = f.currency.trim().toUpperCase();
  if (!/^[A-Z]{3,4}$/.test(currency)) return { ok: false, error: tr("loansLib.errors.currency") };

  let annualRate = num(f.annualRate);
  let interestAmount: number | null = null;
  if (f.interestMethod === "rate") {
    if (!Number.isFinite(annualRate) || annualRate < 0) {
      return { ok: false, error: tr("loansLib.errors.rate") };
    }
  } else {
    interestAmount = num(f.interestAmount);
    if (!Number.isFinite(interestAmount) || interestAmount < 0) {
      return {
        ok: false,
        error:
          f.interestMethod === "flat"
            ? tr("loansLib.errors.flatInterest")
            : tr("loansLib.errors.totalInterest"),
      };
    }
    // The rate is not what produces the interest here; keep what was there, or 0.
    if (!Number.isFinite(annualRate) || annualRate < 0) annualRate = 0;
  }

  // The length is in years, months or payments at the chosen frequency; a
  // count of payments is sent exactly (`paymentCount`), years and months as months.
  let termMonths: number | null = null;
  let paymentCount: number | null = null;
  let paymentAmount: number | null = null;
  if (f.setBy === "length") {
    const L = num(f.length);
    if (!Number.isFinite(L) || L <= 0) return { ok: false, error: tr("loansLib.errors.length") };
    if (f.lengthUnit === "payments") {
      paymentCount = Math.round(L);
    } else {
      const months = f.lengthUnit === "years" ? L * 12 : L;
      if (Number.isInteger(Math.round(months * 1000) / 1000)) termMonths = Math.round(months);
      else paymentCount = Math.max(1, Math.round((months / 12) * (PERIODS_PER_YEAR[f.paymentFrequency] ?? 12)));
    }
  } else {
    paymentAmount = num(f.paymentAmount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return { ok: false, error: tr("loansLib.errors.paymentAmount") };
    }
  }

  const startDate = f.startDate.trim();
  if (!isValidIsoDate(startDate)) return { ok: false, error: tr("loansLib.errors.startDate") };

  let extraPayment = 0;
  if (f.extraPayment.trim()) {
    extraPayment = num(f.extraPayment);
    if (!Number.isFinite(extraPayment) || extraPayment < 0) {
      return { ok: false, error: tr("loansLib.errors.extraPayment") };
    }
  }

  // A lump sum at the end only exists for a balloon loan, and it needs one.
  let residualValue: number | null = null;
  if (f.repayment === "balloon") {
    residualValue = num(f.residualValue);
    if (!Number.isFinite(residualValue) || residualValue <= 0) {
      return { ok: false, error: tr("loansLib.errors.endPayment") };
    }
    if (residualValue >= principal) return { ok: false, error: tr("loansLib.errors.endPaymentTooBig") };
  }

  return {
    ok: true,
    body: {
      name,
      label: loanTypeLabel(f.label),
      repayment: f.repayment,
      principal,
      currency,
      annualRate,
      interestMethod: f.interestMethod,
      interestAmount,
      termMonths,
      paymentCount,
      startDate,
      paymentAmount,
      paymentFrequency: f.paymentFrequency,
      extraPayment,
      residualValue,
      accountId: f.accountId,
    },
  };
}
