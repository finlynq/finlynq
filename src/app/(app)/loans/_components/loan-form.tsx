"use client";

/**
 * The Add / Edit loan form (2026-11-29, GH #479 redesign, from the
 * "Finlynq loan form" design canvas). Four numbered sections: what it is, how
 * it's repaid, how interest works, bookkeeping; then a live summary built by
 * the same calculator the server uses (`loanFormSummary`). All state, rules
 * and the payload live in the pure `src/lib/loans/form-model.ts`; the page
 * owns saving.
 */

import { type Dispatch, type ReactNode, type SetStateAction, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { exportCsv } from "@/lib/csv-export";
import { parseScheduleCsv, SCHEDULE_CSV_COLUMNS } from "@/lib/loans/manual-schedule";
import { LOAN_LABEL_SUGGESTIONS } from "@/lib/loans/loan-shape";
import type { ManualScheduleRow } from "@/lib/loan-calculator";
import {
  FREQUENCY_CHOICES,
  frequencyWord,
  loanFormSummary,
  paymentsSpan,
  type LoanFormState,
  type LoanInterestMethod,
  type LoanLengthUnit,
} from "@/lib/loans/form-model";
import { Upload, CalendarDays, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { intlTag } from "@/lib/i18n/format-locale";
import { localizedServerText } from "@/lib/i18n/server-message";

export type LoanFormProps = {
  form: LoanFormState;
  setForm: Dispatch<SetStateAction<LoanFormState>>;
  errors: Record<string, string>;
  clearError: (key: string) => void;
  accountItems: ComboboxItemShape[];
  /** Picking an account moves the currency with it (server precedence: explicit > account > display). */
  accountCurrency: (accountId: string) => string | null;
  currencyOptions: string[];
  /** Suggestions under Label: the common ones plus labels the user already uses. */
  labelSuggestions: string[];
  expenseCategories: Array<{ id: number; name: string }>;
  ownRows: ManualScheduleRow[] | null;
  setOwnRows: (rows: ManualScheduleRow[] | null) => void;
  ownError: string;
  setOwnError: (msg: string) => void;
  /** Editing a loan that already has its own schedule. */
  editingManual: boolean;
  editing: boolean;
  currencyChangedFrom: string | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
};

// Labels and hints come from `loans.form.interestChoice.<method>` / `loans.form.interestHint.<method>`.
const INTEREST_CHOICES: LoanInterestMethod[] = ["rate", "flat", "total"];

// The validation messages form-model.ts returns (English), mapped to catalog keys
// so they show in the user's language. Anything unknown is shown as it came.
const VALIDATION_KEYS: Record<string, string> = {
  "Give the loan a name": "name",
  "Enter the amount borrowed": "principal",
  "Enter the start date": "startDate",
  "Enter the end payment": "endPayment",
  "The end payment must be less than the amount borrowed": "endPaymentTooBig",
  "Enter how long the loan runs": "length",
  "Enter the payment amount": "paymentAmount",
  "Upload your schedule, or choose how long or a payment amount": "own",
  "Extra must be 0 or more": "extraPayment",
  "Enter the yearly rate": "rate",
  "The rate must be 100% or less": "rateTooHigh",
  "Enter the interest charged with each payment": "flatInterest",
  "Enter the total interest": "totalInterest",
};

function Section({ step, title, optional, children }: { step: number; title: string; optional?: boolean; children: ReactNode }) {
  const t = useTranslations("loans.form");
  return (
    <section className="space-y-4 border-b border-border/70 py-5 last:border-b-0">
      <h3 className="flex items-center gap-2.5 text-sm font-semibold">
        <span aria-hidden="true" className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-xs font-semibold text-primary">
          {step}
        </span>
        {title}
        {optional && <span className="font-normal text-muted-foreground">{t("optional")}</span>}
      </h3>
      {children}
    </section>
  );
}

function Field({ id, label, error, hint, children, className }: { id?: string; label: string; error?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5 block text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      {children}
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : hint ? <p className="mt-1.5 text-xs leading-snug text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** A row of large choice buttons (one picked), stacked on a phone when there are three. */
function Choice<T extends string>({ label, value, options, onChange, stackOnPhone }: {
  label: string;
  value: T;
  options: Array<{ value: T; title: string; sub: string }>;
  onChange: (v: T) => void;
  stackOnPhone?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex overflow-hidden rounded-lg border", stackOnPhone ? "flex-col sm:flex-row" : "flex-row")}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex min-h-14 flex-1 flex-col items-start gap-0.5 px-3.5 py-2.5 text-start transition-colors",
              i > 0 && (stackOnPhone ? "border-t sm:border-t-0 sm:border-s" : "border-s"),
              on ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/50" : "hover:bg-muted/60",
            )}
          >
            <span className="text-sm font-medium">{o.title}</span>
            <span className={cn("text-xs", on ? "text-primary/80" : "text-muted-foreground")}>{o.sub}</span>
          </button>
        );
      })}
    </div>
  );
}

/** paymentsSpan() ("4 yr 5 mo" / "under a month") in the user's language. */
function translateSpan(span: string, t: ReturnType<typeof useTranslations<"loans.form">>): string {
  if (span === "under a month") return t("span.underMonth");
  const m = /^(?:(\d+) yr)?\s*(?:(\d+) mo)?$/.exec(span);
  if (!m) return span;
  return [m[1] ? t("span.years", { count: Number(m[1]) }) : "", m[2] ? t("span.months", { count: Number(m[2]) }) : ""].filter(Boolean).join(" ");
}

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(intlTag(null), { year: "numeric", month: "short", day: "numeric" });
}

export function LoanForm(p: LoanFormProps) {
  const t = useTranslations("loans.form");
  const tc = useTranslations("common");
  const tLoanErr = useTranslations("serverMessages.loanErrors");
  const english = useLocale() === "en";
  const { form, setForm, errors: rawErrors, clearError } = p;
  // Validation messages from form-model.ts, shown in the user's language.
  const errors = Object.fromEntries(
    Object.entries(rawErrors).map(([k, v]) => [k, VALIDATION_KEYS[v] ? t(`validation.${VALIDATION_KEYS[v]}` as "validation.name") : v]),
  ) as Record<string, string>;
  const set = <K extends keyof LoanFormState>(key: K, value: LoanFormState[K], errKey?: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errKey) clearError(errKey);
  };
  const summary = useMemo(() => loanFormSummary(form, p.ownRows), [form, p.ownRows]);
  // frequencyWord() is the English source; the word shown is looked up by frequency key.
  const each = frequencyWord(form.paymentFrequency) ? t(`each.${form.paymentFrequency}` as "each.monthly") : "";
  const money = (v: number) => formatCurrency(v, form.currency);

  async function onFile(file: File | undefined) {
    p.setOwnError("");
    if (!file) return;
    const parsed = parseScheduleCsv(await file.text());
    if (parsed.ok) {
      p.setOwnRows(parsed.rows);
      clearError("own");
    } else {
      p.setOwnRows(null);
      p.setOwnError(parsed.errors.slice(0, 3).join(" "));
    }
  }

  function downloadTemplate() {
    const rows: Array<Record<(typeof SCHEDULE_CSV_COLUMNS)[number], string>> = [
      { date: form.startDate || "2026-01-01", payment: "", interest: "", principal: "", balance: "" },
    ];
    // No BOM: the first cell must read exactly "date" when it comes back.
    exportCsv(rows, SCHEDULE_CSV_COLUMNS.map((c) => ({ header: c, accessor: (r: (typeof rows)[number]) => r[c] })), "loan-schedule-template.csv", { bom: false });
  }

  return (
    <form onSubmit={p.onSubmit} className="flex flex-col">
      <div className="px-1">
        <Section step={1} title={t("sections.whatItIs")}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-name" label={t("name")} error={errors.name}>
              <Input id="loan-name" value={form.name} placeholder={t("namePlaceholder")} onChange={(e) => set("name", e.target.value, "name")} />
            </Field>
            <Field id="loan-label" label={t("label")}>
              <Input id="loan-label" value={form.label} placeholder={t("labelPlaceholder")} maxLength={60} onChange={(e) => set("label", e.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2 sm:-mt-1">
              {p.labelSuggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => set("label", s)}
                  className={cn(
                    "h-7 rounded-full border px-2.5 text-xs transition-colors",
                    form.label === s ? "border-primary/60 bg-primary/10 text-primary" : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                  )}
                >
                  <bdi>{s}</bdi>
                </button>
              ))}
              <span className="text-xs text-muted-foreground sm:ms-1">{t("labelHint")}</span>
            </div>
            <Field label={t("linkedAccount")} hint={t("linkedAccountHint")}>
              <Combobox
                value={form.accountId}
                onValueChange={(v) => setForm((f) => ({ ...f, accountId: v, currency: p.accountCurrency(v) || f.currency }))}
                items={p.accountItems}
                placeholder={t("linkedAccountPlaceholder")}
                searchPlaceholder={t("searchAccounts")}
                emptyMessage={t("noMatches")}
                className="w-full"
              />
            </Field>
            <Field id="loan-currency" label={t("currency")}>
              <Select value={form.currency} onValueChange={(v) => set("currency", v ?? form.currency)}>
                <SelectTrigger id="loan-currency" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {p.currencyOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {p.currencyChangedFrom && (
            <p className="text-xs text-amber-600 dark:text-amber-500">
              {t("currencyChanged", { to: form.currency, from: p.currencyChangedFrom })}
            </p>
          )}
        </Section>

        <Section step={2} title={t("sections.howRepaid")}>
          <Choice
            label={t("repayment")}
            value={form.repayment}
            onChange={(v) => set("repayment", v, "endPayment")}
            options={[
              { value: "standard", title: t("repaymentChoice.standard"), sub: t("repaymentChoice.standardSub") },
              { value: "balloon", title: t("repaymentChoice.balloon"), sub: t("repaymentChoice.balloonSub") },
            ]}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-principal" label={t("amountBorrowed")} error={errors.principal}>
              <Input id="loan-principal" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.principal} onChange={(e) => set("principal", e.target.value, "principal")} />
            </Field>
            <Field id="loan-start" label={t("startDate")} error={errors.startDate} hint={t("startDateHint")}>
              <Input id="loan-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value, "startDate")} />
            </Field>
            <Field id="loan-freq" label={t("howOften")}>
              <Select value={form.paymentFrequency} onValueChange={(v) => set("paymentFrequency", (v as LoanFormState["paymentFrequency"]) ?? "monthly")}>
                <SelectTrigger id="loan-freq" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FREQUENCY_CHOICES.map((f) => <SelectItem key={f.value} value={f.value}>{t(`freq.${f.value}` as "freq.monthly")}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field id="loan-end" label={t("endPayment")} error={errors.endPayment}>
              <Input
                id="loan-end"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                className="font-mono"
                disabled={form.repayment !== "balloon"}
                placeholder={form.repayment === "balloon" ? "" : t("onlyForBalloon")}
                value={form.repayment === "balloon" ? form.endPayment : ""}
                onChange={(e) => set("endPayment", e.target.value, "endPayment")}
              />
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">{t("setBy")}</p>
            <Choice
              label={t("setBy")}
              stackOnPhone
              value={form.setBy}
              onChange={(v) => {
                set("setBy", v);
                clearError("length");
                clearError("paymentAmount");
                clearError("own");
              }}
              options={[
                { value: "length", title: t("setByChoice.length"), sub: t("setByChoice.lengthSub") },
                { value: "amount", title: t("setByChoice.amount"), sub: t("setByChoice.amountSub") },
                { value: "own", title: t("setByChoice.own"), sub: t("setByChoice.ownSub") },
              ]}
            />
          </div>

          {form.setBy === "length" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="loan-length" label={t("length")} error={errors.length}>
                <div className="flex gap-2">
                  <Input id="loan-length" type="number" inputMode="decimal" step="any" min="0" className="flex-1 font-mono" value={form.length} onChange={(e) => set("length", e.target.value, "length")} />
                  <Select value={form.lengthUnit} onValueChange={(v) => set("lengthUnit", (v as LoanLengthUnit) ?? "years")}>
                    <SelectTrigger aria-label={t("lengthUnit")} className="w-32 shrink-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="years">{t("unit.years")}</SelectItem>
                      <SelectItem value="months">{t("unit.months")}</SelectItem>
                      <SelectItem value="payments">{t("unit.payments")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </Field>
              <Field id="loan-extra" label={t("extraEachPayment")} error={errors.extraPayment}>
                <Input id="loan-extra" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.extraPayment} onChange={(e) => set("extraPayment", e.target.value, "extraPayment")} />
              </Field>
            </div>
          )}
          {form.setBy === "amount" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="loan-payment" label={t("eachPayment", { each })} error={errors.paymentAmount}>
                <Input id="loan-payment" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.paymentAmount} onChange={(e) => set("paymentAmount", e.target.value, "paymentAmount")} />
              </Field>
              <Field id="loan-extra2" label={t("extraEachPayment")} error={errors.extraPayment}>
                <Input id="loan-extra2" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.extraPayment} onChange={(e) => set("extraPayment", e.target.value, "extraPayment")} />
              </Field>
            </div>
          )}
          {form.setBy === "own" && (
            <div className="space-y-2">
              {p.editingManual && !p.ownRows ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  {t("alreadyOwn")}
                </p>
              ) : null}
              <div className="flex flex-col gap-3 rounded-lg border border-dashed p-4 sm:flex-row sm:items-center">
                <Upload className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="flex-1 space-y-0.5">
                  <label htmlFor="loan-own-file" className="block text-sm font-medium">{t("uploadTitle")}</label>
                  <p className="text-xs text-muted-foreground">{t("uploadHint")}</p>
                  <input id="loan-own-file" type="file" accept=".csv,text/csv" className="mt-2 block w-full text-xs file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs" onChange={(e) => void onFile(e.target.files?.[0])} />
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>{t("downloadTemplate")}</Button>
              </div>
              {(p.ownError || errors.own) && <p className="text-xs text-destructive">{p.ownError || errors.own}</p>}
            </div>
          )}
        </Section>

        <Section step={3} title={t("sections.howInterest")}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-im" label={t("interest")}>
              <Select value={form.interestMethod} onValueChange={(v) => set("interestMethod", (v as LoanInterestMethod) ?? "rate", "interest")}>
                <SelectTrigger id="loan-im" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent className="min-w-60">
                  {INTEREST_CHOICES.map((o) => <SelectItem key={o} value={o}>{t(`interestChoice.${o}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            {form.interestMethod === "rate" ? (
              <Field id="loan-rate" label={t("annualRate")} error={errors.interest}>
                <Input id="loan-rate" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.annualRate} onChange={(e) => set("annualRate", e.target.value, "interest")} />
              </Field>
            ) : (
              <Field id="loan-iamt" label={form.interestMethod === "flat" ? t("interestEachPayment") : t("totalInterest")} error={errors.interest}>
                <Input id="loan-iamt" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.interestAmount} onChange={(e) => set("interestAmount", e.target.value, "interest")} />
              </Field>
            )}
          </div>
          <p className="text-xs leading-snug text-muted-foreground">{t(`interestHint.${form.interestMethod}`)}</p>
        </Section>

        <Section step={4} title={t("sections.bookkeeping")} optional>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-cat" label={t("interestCategory")} hint={t("interestCategoryHint")}>
              <Select value={form.interestCategoryId || "none"} onValueChange={(v) => set("interestCategoryId", !v || v === "none" ? "" : v)}>
                <SelectTrigger id="loan-cat" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{tc("none")}</SelectItem>
                  {p.expenseCategories.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field id="loan-note" label={t("note")}>
              <Input id="loan-note" value={form.note} placeholder={t("notePlaceholder")} onChange={(e) => set("note", e.target.value)} />
            </Field>
          </div>
        </Section>
      </div>

      <div className="flex items-center gap-4 rounded-xl border bg-muted/40 px-4 py-3.5" aria-live="polite">
        <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", summary.kind === "error" ? "bg-destructive/10" : "bg-primary/10")}>
          {summary.kind === "error" ? <AlertTriangle className="h-5 w-5 text-destructive" aria-hidden="true" /> : <CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          {summary.kind === "ok" && (
            <>
              <p className="text-sm font-semibold">
                {t("summary.payments", { count: summary.payments, each, amount: money(summary.payment) })}
                {summary.endPayment > 0 ? t("summary.thenAtEnd", { amount: money(summary.endPayment) }) : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("summary.detail", { first: fmtDate(summary.firstDate), span: translateSpan(paymentsSpan(summary.payments, form.paymentFrequency), t), interest: money(summary.totalInterest) })}
                {form.interestMethod !== "rate" && summary.effectiveAnnualRate != null ? t("summary.realRate", { rate: formatPercent(summary.effectiveAnnualRate, { maxDecimals: 3, grouping: true }) }) : ""}
              </p>
            </>
          )}
          {summary.kind === "error" && (
            <>
              <p className="text-sm font-semibold">{t("summary.wontWork")}</p>
              <p className="text-xs text-muted-foreground">
                {localizedServerText(tLoanErr, english, summary.message, summary.code, summary.params)}
              </p>
            </>
          )}
          {summary.kind === "own" && (
            <>
              <p className="text-sm font-semibold">{summary.payments ? t("summary.ownPayments", { count: summary.payments }) : t("summary.ownDecides")}</p>
              <p className="text-xs text-muted-foreground">
                {summary.firstDate && summary.lastDate ? t("summary.range", { from: fmtDate(summary.firstDate), to: fmtDate(summary.lastDate) }) : t("summary.ownInterestNote")}
              </p>
            </>
          )}
          {summary.kind === "empty" && (
            <>
              <p className="text-sm font-semibold">{t("summary.emptyTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("summary.emptyHint")}</p>
            </>
          )}
        </div>
      </div>

      {errors.form && <p className="mt-3 text-sm text-destructive">{errors.form}</p>}
      <div className="mt-4 flex gap-2.5">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={p.onCancel} disabled={p.saving}>{tc("cancel")}</Button>
        <Button type="submit" className="h-11 flex-1" disabled={p.saving}>
          {p.saving ? tc("saving") : p.editing ? t("saveChanges") : t("addLoan")}
        </Button>
      </div>
    </form>
  );
}

/** Suggestions for the Label field: the common ones, then the user's own labels. */
export function labelSuggestionsFor(existingLabels: Array<string | null | undefined>): string[] {
  const out: string[] = [...LOAN_LABEL_SUGGESTIONS];
  for (const l of existingLabels) {
    const t = (l ?? "").trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 8);
}
