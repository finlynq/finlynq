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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox, type ComboboxItemShape } from "@/components/ui/combobox";
import { formatCurrency } from "@/lib/currency";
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

const INTEREST_CHOICES: Array<{ value: LoanInterestMethod; label: string }> = [
  { value: "rate", label: "% rate on what's owed" },
  { value: "flat", label: "Fixed amount each payment" },
  { value: "total", label: "Total over the loan" },
];

const INTEREST_HINT: Record<LoanInterestMethod, string> = {
  rate: "Charged on the balance still owed, so it falls as you pay.",
  flat: "The same interest with every payment, the way some lenders quote it. The loan shows the real yearly rate this works out to.",
  total: "Spread over the loan the standard way: level payments, more interest early on.",
};

function Section({ step, title, optional, children }: { step: number; title: string; optional?: boolean; children: ReactNode }) {
  return (
    <section className="space-y-4 border-b border-border/70 py-5 last:border-b-0">
      <h3 className="flex items-center gap-2.5 text-sm font-semibold">
        <span aria-hidden="true" className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-md bg-muted text-xs font-semibold text-primary">
          {step}
        </span>
        {title}
        {optional && <span className="font-normal text-muted-foreground">optional</span>}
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

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(intlTag(null), { year: "numeric", month: "short", day: "numeric" });
}

export function LoanForm(p: LoanFormProps) {
  const { form, setForm, errors, clearError } = p;
  const set = <K extends keyof LoanFormState>(key: K, value: LoanFormState[K], errKey?: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errKey) clearError(errKey);
  };
  const summary = useMemo(() => loanFormSummary(form, p.ownRows), [form, p.ownRows]);
  const each = frequencyWord(form.paymentFrequency);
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
        <Section step={1} title="What it is">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-name" label="Name" error={errors.name}>
              <Input id="loan-name" value={form.name} placeholder="Honda Civic" onChange={(e) => set("name", e.target.value, "name")} />
            </Field>
            <Field id="loan-label" label="Label">
              <Input id="loan-label" value={form.label} placeholder="Car loan" maxLength={60} onChange={(e) => set("label", e.target.value)} />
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
                  {s}
                </button>
              ))}
              <span className="text-xs text-muted-foreground sm:ms-1">Any name you like. It only labels and groups the loan.</span>
            </div>
            <Field label="Linked account" hint="Its balance becomes the loan's balance.">
              <Combobox
                value={form.accountId}
                onValueChange={(v) => setForm((f) => ({ ...f, accountId: v, currency: p.accountCurrency(v) || f.currency }))}
                items={p.accountItems}
                placeholder="None, track it here"
                searchPlaceholder="Search accounts…"
                emptyMessage="No matches"
                className="w-full"
              />
            </Field>
            <Field id="loan-currency" label="Currency">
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
              Changing the currency re-labels the amounts as {form.currency}. It does not convert them from {p.currencyChangedFrom}.
            </p>
          )}
        </Section>

        <Section step={2} title="How it's repaid">
          <Choice
            label="Repayment"
            value={form.repayment}
            onChange={(v) => set("repayment", v, "endPayment")}
            options={[
              { value: "standard", title: "Standard", sub: "Payments bring it to 0" },
              { value: "balloon", title: "Balloon", sub: "A lump sum at the end, like a lease" },
            ]}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-principal" label="Amount borrowed" error={errors.principal}>
              <Input id="loan-principal" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.principal} onChange={(e) => set("principal", e.target.value, "principal")} />
            </Field>
            <Field id="loan-start" label="Start date" error={errors.startDate} hint="The first payment is one period after this.">
              <Input id="loan-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value, "startDate")} />
            </Field>
            <Field id="loan-freq" label="How often">
              <Select value={form.paymentFrequency} onValueChange={(v) => set("paymentFrequency", (v as LoanFormState["paymentFrequency"]) ?? "monthly")}>
                <SelectTrigger id="loan-freq" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FREQUENCY_CHOICES.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field id="loan-end" label="End payment (buyout or residual)" error={errors.endPayment}>
              <Input
                id="loan-end"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                className="font-mono"
                disabled={form.repayment !== "balloon"}
                placeholder={form.repayment === "balloon" ? "" : "Only for a balloon"}
                value={form.repayment === "balloon" ? form.endPayment : ""}
                onChange={(e) => set("endPayment", e.target.value, "endPayment")}
              />
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Set the payments by</p>
            <Choice
              label="Set the payments by"
              stackOnPhone
              value={form.setBy}
              onChange={(v) => {
                set("setBy", v);
                clearError("length");
                clearError("paymentAmount");
                clearError("own");
              }}
              options={[
                { value: "length", title: "How long", sub: "We work out each payment" },
                { value: "amount", title: "Payment amount", sub: "We work out how long" },
                { value: "own", title: "My own schedule", sub: "Upload or type each one" },
              ]}
            />
          </div>

          {form.setBy === "length" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="loan-length" label="Length" error={errors.length}>
                <div className="flex gap-2">
                  <Input id="loan-length" type="number" inputMode="decimal" step="any" min="0" className="flex-1 font-mono" value={form.length} onChange={(e) => set("length", e.target.value, "length")} />
                  <Select value={form.lengthUnit} onValueChange={(v) => set("lengthUnit", (v as LoanLengthUnit) ?? "years")}>
                    <SelectTrigger aria-label="Length unit" className="w-32 shrink-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="years">years</SelectItem>
                      <SelectItem value="months">months</SelectItem>
                      <SelectItem value="payments">payments</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </Field>
              <Field id="loan-extra" label="Extra each payment" error={errors.extraPayment}>
                <Input id="loan-extra" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.extraPayment} onChange={(e) => set("extraPayment", e.target.value, "extraPayment")} />
              </Field>
            </div>
          )}
          {form.setBy === "amount" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="loan-payment" label={`Each ${each} payment`} error={errors.paymentAmount}>
                <Input id="loan-payment" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.paymentAmount} onChange={(e) => set("paymentAmount", e.target.value, "paymentAmount")} />
              </Field>
              <Field id="loan-extra2" label="Extra each payment" error={errors.extraPayment}>
                <Input id="loan-extra2" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.extraPayment} onChange={(e) => set("extraPayment", e.target.value, "extraPayment")} />
              </Field>
            </div>
          )}
          {form.setBy === "own" && (
            <div className="space-y-2">
              {p.editingManual && !p.ownRows ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  This loan already uses its own schedule. Change its payments in the schedule&apos;s Table tab, or upload a new CSV here to replace them.
                </p>
              ) : null}
              <div className="flex flex-col gap-3 rounded-lg border border-dashed p-4 sm:flex-row sm:items-center">
                <Upload className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div className="flex-1 space-y-0.5">
                  <label htmlFor="loan-own-file" className="block text-sm font-medium">Upload your lender&apos;s schedule</label>
                  <p className="text-xs text-muted-foreground">A CSV with date, payment and interest (YYYY-MM-DD dates). You can also type the payments in the schedule&apos;s table after saving.</p>
                  <input id="loan-own-file" type="file" accept=".csv,text/csv" className="mt-2 block w-full text-xs file:me-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs" onChange={(e) => void onFile(e.target.files?.[0])} />
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>Download template</Button>
              </div>
              {(p.ownError || errors.own) && <p className="text-xs text-destructive">{p.ownError || errors.own}</p>}
            </div>
          )}
        </Section>

        <Section step={3} title="How interest works">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-im" label="Interest">
              <Select value={form.interestMethod} onValueChange={(v) => set("interestMethod", (v as LoanInterestMethod) ?? "rate", "interest")}>
                <SelectTrigger id="loan-im" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent className="min-w-60">
                  {INTEREST_CHOICES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            {form.interestMethod === "rate" ? (
              <Field id="loan-rate" label="Annual rate (%)" error={errors.interest}>
                <Input id="loan-rate" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.annualRate} onChange={(e) => set("annualRate", e.target.value, "interest")} />
              </Field>
            ) : (
              <Field id="loan-iamt" label={form.interestMethod === "flat" ? "Interest each payment" : "Total interest"} error={errors.interest}>
                <Input id="loan-iamt" type="number" inputMode="decimal" step="0.01" min="0" className="font-mono" value={form.interestAmount} onChange={(e) => set("interestAmount", e.target.value, "interest")} />
              </Field>
            )}
          </div>
          <p className="text-xs leading-snug text-muted-foreground">{INTEREST_HINT[form.interestMethod]}</p>
        </Section>

        <Section step={4} title="Bookkeeping" optional>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="loan-cat" label="Interest category" hint="Used when you book interest entries.">
              <Select value={form.interestCategoryId || "none"} onValueChange={(v) => set("interestCategoryId", !v || v === "none" ? "" : v)}>
                <SelectTrigger id="loan-cat" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {p.expenseCategories.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field id="loan-note" label="Note">
              <Input id="loan-note" value={form.note} placeholder="Dealer financing, 2025" onChange={(e) => set("note", e.target.value)} />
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
                {summary.payments} {each} payments of {money(summary.payment)}
                {summary.endPayment > 0 ? `, then ${money(summary.endPayment)} at the end` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                First payment {fmtDate(summary.firstDate)} · paid off in {paymentsSpan(summary.payments, form.paymentFrequency)} · {money(summary.totalInterest)} interest in total
                {form.interestMethod !== "rate" && summary.effectiveAnnualRate != null ? ` · real yearly rate ${summary.effectiveAnnualRate}%` : ""}
              </p>
            </>
          )}
          {summary.kind === "error" && (
            <>
              <p className="text-sm font-semibold">This loan wouldn&apos;t work out</p>
              <p className="text-xs text-muted-foreground">{summary.message}</p>
            </>
          )}
          {summary.kind === "own" && (
            <>
              <p className="text-sm font-semibold">{summary.payments ? `${summary.payments} payments from your schedule` : "Your schedule decides every payment"}</p>
              <p className="text-xs text-muted-foreground">
                {summary.firstDate && summary.lastDate ? `${fmtDate(summary.firstDate)} to ${fmtDate(summary.lastDate)}` : "The interest setting above is only used for the template and the loan's checks."}
              </p>
            </>
          )}
          {summary.kind === "empty" && (
            <>
              <p className="text-sm font-semibold">Your payments will show here</p>
              <p className="text-xs text-muted-foreground">Fill in the amount, start date and how long or the payment.</p>
            </>
          )}
        </div>
      </div>

      {errors.form && <p className="mt-3 text-sm text-destructive">{errors.form}</p>}
      <div className="mt-4 flex gap-2.5">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={p.onCancel} disabled={p.saving}>Cancel</Button>
        <Button type="submit" className="h-11 flex-1" disabled={p.saving}>
          {p.saving ? "Saving…" : p.editing ? "Save changes" : "Add loan"}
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
