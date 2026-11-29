/**
 * What a loan IS (2026-11-29, GH #479 redesign). Pure, dependency-free and
 * client-safe: the web form, REST, MCP (HTTP + stdio), budgets and the phone
 * mirror (`mobile/src/lib/loans.ts`) all use these rules.
 *
 * A loan has two kinds of fields:
 *   - a free LABEL (`loans.type`): anything the user calls it ("Mortgage",
 *     "Car loan", "Dad's loan"). Display and grouping only; NOTHING reads it
 *     to calculate.
 *   - the fields that decide how it works: `repayment` (standard | balloon),
 *     the interest method, the payment (amount, or worked out from the term or
 *     an exact number of payments), the frequency, and whether the user gave
 *     their own schedule.
 *
 * Before this, `type` was a closed list (mortgage, lease, loan, student_loan,
 * credit_card) that also decided whether a residual applied and whether the
 * linked account was budgeted as a debt payment, while MCP accepted any text:
 * on prod 139 of 162 loans had a type the website could not show, and 143 were
 * not budgeted as debt payments.
 */

export const LOAN_REPAYMENTS = ["standard", "balloon"] as const;
export type LoanRepayment = (typeof LOAN_REPAYMENTS)[number];

export function isLoanRepayment(v: unknown): v is LoanRepayment {
  return typeof v === "string" && (LOAN_REPAYMENTS as readonly string[]).includes(v);
}

/** Suggestions offered under the Label field (the user may type anything). */
export const LOAN_LABEL_SUGGESTIONS = ["Mortgage", "Car loan", "Car lease", "Student loan", "Personal loan"] as const;

export const LOAN_LABEL_MAX = 60;

/**
 * The old fixed type keys, and the free text MCP used to suggest, read as the
 * labels people would write. Keys compare lower-case with spaces, dashes and
 * underscores folded, so "student_loan", "Student Loan" and "student-loan"
 * are one key. Anything else is kept as typed.
 */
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

/** The label to store: trimmed, at most 60 characters, old keys made readable; empty → "Loan". */
export function normalizeLoanLabel(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!s) return "Loan";
  const key = s.toLowerCase().replace(/[\s_-]+/g, "");
  return (LEGACY_LABELS[key] ?? s).slice(0, LOAN_LABEL_MAX);
}

/**
 * The repayment a write means. An explicit, valid `repayment` wins. Without
 * one (an older phone app, an older assistant), a residual above 0 or the old
 * "lease" type means balloon, as both did before.
 */
export function resolveLoanRepayment(input: {
  repayment?: unknown;
  type?: unknown;
  residualValue?: number | null;
}): LoanRepayment {
  if (isLoanRepayment(input.repayment)) return input.repayment;
  if ((input.residualValue ?? 0) > 0) return "balloon";
  return typeof input.type === "string" && input.type.trim().toLowerCase() === "lease" ? "balloon" : "standard";
}

/** A standard loan never keeps an end payment; a balloon keeps what it was given. */
export function residualForRepayment(repayment: LoanRepayment, residual: number | null | undefined): number | null {
  if (repayment !== "balloon") return null;
  return residual != null && Number.isFinite(residual) && residual > 0 ? residual : null;
}

/** A balloon loan needs its end payment. */
export function repaymentRefusal(repayment: LoanRepayment, residual: number | null): string | null {
  return repayment === "balloon" && !(residual != null && residual > 0)
    ? "A balloon loan needs its end payment (the buyout or residual) above 0."
    : null;
}

/** Payments per year by frequency key (mirror of loan-calculator's PERIODS_PER_YEAR; kept here so this file stays import-free). */
const PERIODS: Record<string, number> = { weekly: 52, biweekly: 26, semi_monthly: 24, monthly: 12, quarterly: 4, annual: 1 };

export type LoanShapeInput = {
  label?: unknown;
  type?: unknown;
  repayment?: unknown;
  residualValue?: number | null;
  paymentCount?: number | null;
  termMonths?: number | null;
  paymentFrequency?: string | null;
};

export type LoanShapeExisting = {
  type: string;
  repayment: string | null;
  residualValue: number | null;
  paymentCount: number | null;
  termMonths: number | null;
  paymentFrequency: string | null;
};

export type LoanShape = {
  /** undefined = unchanged (an update that names no label). */
  label: string | undefined;
  repayment: LoanRepayment;
  residualValue: number | null;
  /** undefined = unchanged. */
  paymentCount: number | null | undefined;
  /** undefined = unchanged. */
  termMonths: number | null | undefined;
};

/**
 * The label, repayment, end payment and payment count a create (no
 * `existing`) or update writes. One function for REST and MCP so they cannot
 * drift. Rules:
 * - label: `label`, else `type` (older clients), through `normalizeLoanLabel`.
 * - repayment: explicit; else an update that sends only `residualValue` (an
 *   older client) means balloon when above 0 and standard when 0/null; else
 *   what the loan has; a create falls back to `resolveLoanRepayment`.
 * - a standard loan stores no residual; a balloon needs one above 0.
 * - an exact payment count also stores the matching whole `term_months`, so
 *   older readers see a sensible term; sending `termMonths` alone on an update
 *   drops a stored count (the term is given in months again).
 */
export function resolveLoanShape(
  input: LoanShapeInput,
  existing?: LoanShapeExisting,
): { ok: true; shape: LoanShape } | { ok: false; error: string } {
  const rawLabel = input.label !== undefined ? input.label : input.type;
  const label = rawLabel !== undefined ? normalizeLoanLabel(rawLabel) : existing ? undefined : "Loan";

  let repayment: LoanRepayment;
  if (isLoanRepayment(input.repayment)) repayment = input.repayment;
  else if (existing && input.residualValue !== undefined) repayment = (input.residualValue ?? 0) > 0 ? "balloon" : "standard";
  else if (existing) repayment = resolveLoanRepayment({ repayment: existing.repayment, type: existing.type, residualValue: existing.residualValue });
  else repayment = resolveLoanRepayment({ type: input.type, residualValue: input.residualValue });

  const residualIn = input.residualValue !== undefined ? input.residualValue : existing?.residualValue ?? null;
  const residualValue = residualForRepayment(repayment, residualIn);
  const refusal = repaymentRefusal(repayment, residualValue);
  if (refusal) return { ok: false, error: refusal };

  const freq = input.paymentFrequency ?? existing?.paymentFrequency ?? "monthly";
  const ppy = PERIODS[freq] ?? 12;
  let paymentCount: number | null | undefined;
  let termMonths: number | null | undefined;
  if (input.paymentCount !== undefined) {
    paymentCount = input.paymentCount != null && input.paymentCount > 0 ? Math.round(input.paymentCount) : null;
    termMonths = paymentCount != null ? Math.max(1, Math.round((paymentCount * 12) / ppy)) : input.termMonths;
  } else if (input.termMonths !== undefined) {
    termMonths = input.termMonths;
    paymentCount = existing ? null : undefined;
  } else if (existing?.paymentCount != null && input.paymentFrequency !== undefined) {
    // The frequency changed under a stored count: keep the count, refresh the term.
    termMonths = Math.max(1, Math.round((existing.paymentCount * 12) / ppy));
  }
  return { ok: true, shape: { label, repayment, residualValue, paymentCount, termMonths } };
}
