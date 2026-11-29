"use client";


import { useEffect, useRef, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { ComboboxItemShape } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDropdownOrder } from "@/components/dropdown-order-provider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatCurrency } from "@/lib/currency";
import { useDisplayCurrency } from "@/components/currency-provider";
import { useActiveCurrencies } from "@/lib/hooks/useActiveCurrencies";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, Legend } from "recharts";
import { Plus, Landmark, FileText, Calendar, CheckCircle2, ChevronDown } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { parseSaveError } from "@/lib/save-error";
import { isLoanCompleted } from "@/lib/loan-status";
import { LoanInterestEntries } from "./_components/interest-entries";
import { LoanScheduleEditor } from "./_components/schedule-editor";
import { LoansList } from "./_components/loans-list";
import { LoanForm, labelSuggestionsFor } from "./_components/loan-form";
import {
  blankLoanForm,
  buildLoanPayload,
  loanFormFromLoan,
  validateLoanForm,
  type LoanFormState,
} from "@/lib/loans/form-model";
import type { ManualScheduleRow } from "@/lib/loan-calculator";

type Loan = {
  id: number; name: string; type: string; principal: number; annualRate: number;
  termMonths: number | null; startDate: string; paymentFrequency: string; extraPayment: number;
  paymentAmount: number | null; residualValue: number | null;
  // GH #479: the free label (same as `type`), how it is repaid, an exact payment count.
  label?: string; repayment?: "standard" | "balloon"; paymentCount?: number | null;
  interestCategoryId?: number | null; note?: string | null;
  monthlyPayment: number; paymentPerPeriod: number; monthlyEquivalentPayment: number;
  totalInterest: number; payoffDate: string;
  remainingBalance: number; balanceSource: "account" | "projection" | null;
  principalPaid: number; interestPaid: number; periodsRemaining: number;
  accountName: string | null;
  accountId: number | null;
  scheduleMode?: "calculated" | "manual";
  // How the interest is worked out; see INTEREST_METHODS in loan-calculator.ts.
  interestMethod?: "rate" | "flat" | "total";
  interestAmount?: number | null;
  // The comparable yearly rate on the balance owed (differs from annualRate for flat / total).
  effectiveAnnualRate?: number | null;
  // FINLYNQ-123 dual basis. Every amount above is in `currency` (the loan's
  // own). The `*Display` companions are the server's current-rate conversion
  // into `displayCurrency` and are the ONLY figures safe to sum across loans.
  currency: string;
  displayCurrency: string;
  remainingBalanceDisplay: number | null;
  monthlyEquivalentPaymentDisplay: number | null;
  totalInterestDisplay: number | null;
};
type AmortRow = { period: number; date: string; payment: number; principal: number; interest: number; balance: number; interestOverridden?: boolean; paymentOverridden?: boolean };
type AccrualRow = { month: string; interest: number };
type AmortResult = { monthlyPayment: number; totalPayments: number; totalInterest: number; payoffDate: string; residualValue: number; schedule: AmortRow[]; monthlyAccrual: AccrualRow[]; scheduleMode?: "calculated" | "manual" };

// Tabs of the schedule panel, in display order. A `?tab=` deep link must name one.
const PANEL_TABS = ["chart", "table", "monthly", "entries", "whatif"];

const PERIODS_PER_YEAR: Record<string, number> = { weekly: 52, biweekly: 26, semi_monthly: 24, monthly: 12, quarterly: 4, annual: 1 };

// What-if is term-driven; for payment-driven loans (termMonths null) derive an
// equivalent term in months from the solved periods remaining.
function equivalentTermMonths(loan: Loan): number {
  if (loan.termMonths != null) return loan.termMonths;
  const perYear = PERIODS_PER_YEAR[loan.paymentFrequency] ?? 12;
  return Math.max(1, Math.round((loan.periodsRemaining / perYear) * 12));
}
type WhatIf = { extraPayment: number; monthsSaved: number; interestSaved: number; newPayoffDate: string; totalInterest: number };
type Account = { id: number; name: string; currency?: string | null; isInvestment?: boolean };

function LoansSkeleton() {
  return (
    <div className="space-y-6">
      <div>
        <div className="h-8 w-48 bg-muted animate-pulse rounded-lg" />
        <div className="h-4 w-72 bg-muted animate-pulse rounded-lg mt-2" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-muted animate-pulse" />
                <div className="h-4 w-24 bg-muted animate-pulse rounded" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-7 w-32 bg-muted animate-pulse rounded mt-1" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="rounded-xl border bg-card divide-y">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <div className="h-4 w-40 bg-muted animate-pulse rounded" />
            <div className="ml-auto h-4 w-24 bg-muted animate-pulse rounded" />
            <div className="hidden sm:block h-4 w-20 bg-muted animate-pulse rounded" />
            <div className="hidden sm:block h-1.5 w-16 bg-muted animate-pulse rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function LoansPageContent() {
  const { displayCurrency } = useDisplayCurrency();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  // ONE dialog serves create and edit. `editingLoan` is the only mode switch,
  // so any field added to the form below is automatically editable too — the
  // whole reason this isn't a second copy of the layout.
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [saving, setSaving] = useState(false);
  // A currency change on an existing loan RE-DENOMINATES it (reinterprets the
  // stored numbers); it does not convert them. Held here pending confirmation.
  const [pendingRedenominate, setPendingRedenominate] = useState<{ from: string; to: string } | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [amort, setAmort] = useState<AmortResult | null>(null);
  const [whatIf, setWhatIf] = useState<WhatIf[]>([]);
  const [form, setForm] = useState<LoanFormState>(() => blankLoanForm(displayCurrency));
  const [errors, setErrors] = useState<Record<string, string>>({});
  // "My own schedule": rows read from the uploaded CSV, saved right after the loan.
  const [ownRows, setOwnRows] = useState<ManualScheduleRow[] | null>(null);
  const [ownError, setOwnError] = useState("");
  const [expenseCategories, setExpenseCategories] = useState<Array<{ id: number; name: string }>>([]);
  const clearError = (key: string) => setErrors((prev) => (prev[key] ? { ...prev, [key]: "" } : prev));
  // Built-in fiat UNION the user's active currencies (#291).
  const currencyOptions = useActiveCurrencies(form.currency);

  function openCreate() {
    setEditingLoan(null);
    setErrors({});
    setOwnRows(null);
    setOwnError("");
    setForm(blankLoanForm(displayCurrency));
    setDialogOpen(true);
  }

  function openEdit(loan: Loan) {
    setEditingLoan(loan);
    setErrors({});
    setOwnRows(null);
    setOwnError("");
    // Seed from the loan's NATIVE fields: never the converted companions, or
    // saving would silently rewrite the principal in the display currency.
    setForm(loanFormFromLoan(loan));
    setDialogOpen(true);
  }

  const load = useCallback(() => {
    setLoadError(false);
    fetch("/api/loans")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Failed to load loans"))))
      .then((data) => { setLoans(Array.isArray(data) ? data : []); })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
    fetch("/api/accounts")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => setAccounts(Array.isArray(data) ? data : []))
      .catch(() => {});
    // Expense categories for the form's "Interest category".
    fetch("/api/categories")
      .then((r) => (r.ok ? r.json() : []))
      .then((data) =>
        setExpenseCategories(
          (Array.isArray(data) ? data : [])
            .filter((c: { type?: string }) => c.type === "E")
            .map((c: { id: number; name: string }) => ({ id: c.id, name: c.name ?? "" }))
            .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)),
        ),
      )
      .catch(() => {});
  }, [load]);

  const sortAccount = useDropdownOrder("account");


  // Schedule panel tab. Controlled so a deep link can open a specific one.
  const [panelTab, setPanelTab] = useState("chart");
  // `/loans?loan=<id>&tab=<tab>` opens that loan's schedule panel on that tab
  // (the dashboard's loan-interest card links here). Read once, after the
  // loans have loaded; later clicks own the panel from then on.
  const deepLinkDone = useRef(false);
  // Set by the deep link; the panel is scrolled to once it has rendered.
  const scrollToPanel = useRef(false);
  useEffect(() => {
    if (!scrollToPanel.current || !amort) return;
    scrollToPanel.current = false;
    document.getElementById("loan-schedule")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [amort]);
  useEffect(() => {
    if (deepLinkDone.current || loans.length === 0) return;
    deepLinkDone.current = true;
    const params = new URLSearchParams(window.location.search);
    const target = loans.find((l) => String(l.id) === params.get("loan"));
    // A loan the server could not schedule has no panel to open.
    if (!target || target.remainingBalance == null) return;
    const tab = params.get("tab");
    if (tab && PANEL_TABS.includes(tab)) setPanelTab(tab);
    scrollToPanel.current = true;
    void viewAmortization(target);
    // viewAmortization is recreated every render; this runs once by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loans]);

  async function viewAmortization(loan: Loan) {
    setSelectedLoan(loan);
    const [amortRes, whatIfRes] = await Promise.all([
      fetch("/api/loans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "amortization", loanId: loan.id, principal: loan.principal, annualRate: loan.annualRate, termMonths: loan.termMonths, startDate: loan.startDate, paymentAmount: loan.paymentAmount, extraPayment: loan.extraPayment, paymentFrequency: loan.paymentFrequency, residualValue: loan.residualValue }) }).then((r) => r.json()),
      fetch("/api/loans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "what-if", principal: loan.principal, annualRate: loan.annualRate, termMonths: equivalentTermMonths(loan), startDate: loan.startDate, extraAmounts: [100, 200, 500, 1000] }) }).then((r) => r.json()),
    ]);
    setAmort(amortRes);
    setWhatIf(Array.isArray(whatIfRes) ? whatIfRes : []);
  }

  // The panel renders below every loan, so with a long list it opened off
  // screen and the click looked like it did nothing. Scroll to it.
  function openSchedule(loan: Loan) {
    scrollToPanel.current = true;
    void viewAmortization(loan);
  }

  async function doSave() {
    // `saving` gates re-entry — /api/loans has no idempotency key, so a
    // double-submit would book the loan twice.
    if (saving) return;
    setSaving(true);
    setPendingRedenominate(null);
    const editing = editingLoan;
    try {
      // ONE payload for both verbs (buildLoanPayload), so a field added to the
      // form reaches create and edit together.
      const payload: Record<string, unknown> = buildLoanPayload(form, ownRows);
      const keepOwnSchedule = !!editing && editing.scheduleMode === "manual" && form.setBy === "own" && !ownRows;
      if (keepOwnSchedule) {
        // An own schedule left as it is: leave the stored length fields alone too.
        delete payload.termMonths;
        delete payload.paymentCount;
        delete payload.paymentAmount;
      }
      const res = await fetch("/api/loans", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { id: editing.id, ...payload } : payload),
      });
      if (!res.ok) {
        // e.g. payment below the period interest, or 423 with no DEK. Keep the
        // dialog OPEN and the input intact.
        const message = await parseSaveError(res, editing ? "Failed to save loan" : "Failed to create loan");
        setErrors((prev) => ({ ...prev, form: message }));
        return;
      }
      const saved = (await res.json().catch(() => null)) as { id?: number } | null;
      const loanId = editing?.id ?? saved?.id;
      // The loan's own schedule: the uploaded rows replace the calculation;
      // leaving "My own schedule" goes back to calculated.
      let scheduleChange: Record<string, unknown> | null = null;
      if (form.setBy === "own" && ownRows?.length) scheduleChange = { manualSchedule: ownRows };
      else if (editing?.scheduleMode === "manual" && form.setBy !== "own") scheduleChange = { manualSchedule: null };
      if (scheduleChange && loanId) {
        const sres = await fetch("/api/loans/schedule", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ loanId, ...scheduleChange }),
        });
        if (!sres.ok) {
          // The loan itself is saved; keep the dialog open on edit so the schedule can be retried.
          load();
          const message = await parseSaveError(sres, "The loan was saved, but its schedule wasn't");
          if (editing) {
            setErrors((prev) => ({ ...prev, form: message }));
            return;
          }
          setEditingLoan({ ...(saved as Loan) });
          setErrors((prev) => ({ ...prev, form: message }));
          return;
        }
      }
      setDialogOpen(false);
      setEditingLoan(null);
      setForm(blankLoanForm(displayCurrency));
      setOwnRows(null);
      setErrors({});
      load();
    } catch {
      // A thrown fetch (offline, DNS, aborted) would otherwise leave the
      // dialog sitting there looking like nothing happened.
      setErrors((prev) => ({ ...prev, form: "Couldn't reach the server. Check your connection and try again." }));
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const found = validateLoanForm(form, ownRows, editingLoan?.scheduleMode === "manual");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const from = editingLoan?.currency;
    const to = form.currency || displayCurrency;
    // Changing the currency of an EXISTING loan reinterprets its stored
    // numbers rather than converting them — confirm before that lands.
    if (editingLoan && from && from !== to) {
      setPendingRedenominate({ from, to });
      return;
    }
    await doSave();
  }

  async function handleDelete() {
    if (deleteId == null) return;
    setDeleting(true);
    try {
      await fetch(`/api/loans?id=${deleteId}`, { method: "DELETE" });
      setDeleteId(null);
      load();
    } finally {
      setDeleting(false);
    }
  }

  const deletingLoan = loans.find((l) => l.id === deleteId) ?? null;

  // FINLYNQ-123: totals sum the server's converted figures, NOT the native
  // ones. Adding a ₽8,116,000 balance to a USD book and labelling the result
  // "$" is an ~80x overstatement. `*Display` is null only for a row the server
  // couldn't schedule (dataIntegrity), which contributes nothing either way.
  const totalDebt = loans.reduce((s, l) => s + (l.remainingBalanceDisplay ?? 0), 0);
  // Paid-off loans sit in a collapsed "Completed" accordion and pay nothing.
  const activeLoans = loans.filter((l) => !isLoanCompleted(l));
  const completedLoans = loans.filter(isLoanCompleted);
  // Monthly-equivalent so weekly/quarterly/annual loans sum comparably.
  const totalMonthly = activeLoans.reduce((s, l) => s + (l.monthlyEquivalentPaymentDisplay ?? 0), 0);
  // Whether any loan is booked in something other than the display currency —
  // drives the "converted at today's rate" caveat on the two total tiles.
  const hasForeignLoan = loans.some((l) => l.currency && l.currency !== displayCurrency);

  if (loading) return <LoansSkeleton />;
  if (loadError) return <ErrorState title="Couldn't load loans" message="We couldn't load your loans. Please try again." onRetry={() => { setLoading(true); load(); }} />;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Loans & Debt</h1>
          <p className="text-sm text-muted-foreground mt-1">Track balances, amortization schedules, and payoff strategies</p>
        </div>
        {/* Opening is routed through openCreate/openEdit rather than a
            DialogTrigger, so the form is seeded before the dialog paints.
            `displayCurrency` starts at the USD default and only resolves once
            /api/auth/session lands, so seeding at open (not at useState) is
            what stops a RUB user being shown USD preselected — the form SENDS
            that value, persisting the wrong currency rather than displaying it. */}
        <Button id="add-loan-btn" onClick={openCreate}><Plus className="h-4 w-4 mr-1" /> Add Loan</Button>
        <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) setEditingLoan(null); }}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editingLoan ? "Edit loan" : "Add loan"}</DialogTitle>
              <p className="text-sm text-muted-foreground">Track what you owe and see every payment ahead.</p>
            </DialogHeader>
            <LoanForm
              form={form}
              setForm={setForm}
              errors={errors}
              clearError={clearError}
              accountItems={sortAccount(
                accounts
                  // Interest is booked on the linked account and its balance becomes the
                  // loan's, which an investment account can't do (the server refuses it too).
                  // A loan already on one keeps it listed so the form still shows it.
                  .filter((a) => a.isInvestment !== true || a.id === editingLoan?.accountId)
                  .map((a): ComboboxItemShape => ({ value: String(a.id), label: a.name })),
                (a) => Number(a.value),
                (a, z) => (a.label ?? "").localeCompare(z.label ?? ""),
              )}
              accountCurrency={(id) => accounts.find((a) => String(a.id) === id)?.currency ?? null}
              currencyOptions={currencyOptions}
              labelSuggestions={labelSuggestionsFor(loans.map((l) => l.label ?? l.type))}
              expenseCategories={expenseCategories}
              ownRows={ownRows}
              setOwnRows={setOwnRows}
              ownError={ownError}
              setOwnError={setOwnError}
              editingManual={editingLoan?.scheduleMode === "manual"}
              editing={!!editingLoan}
              currencyChangedFrom={editingLoan && form.currency !== editingLoan.currency ? editingLoan.currency : null}
              saving={saving}
              onCancel={() => { setDialogOpen(false); setEditingLoan(null); }}
              onSubmit={handleSubmit}
            />
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-950/40">
                <Landmark className="h-5 w-5 text-rose-600 dark:text-rose-400" />
              </div>
              <CardTitle className="text-sm text-muted-foreground">Total Debt</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-rose-600">{formatCurrency(totalDebt, displayCurrency)}</p>
            {hasForeignLoan && <p className="text-xs text-muted-foreground mt-1">converted at today&apos;s rates</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-950/40">
                <Calendar className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              </div>
              <CardTitle className="text-sm text-muted-foreground">Monthly Payments</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{formatCurrency(totalMonthly, displayCurrency)}</p>
            {hasForeignLoan && <p className="text-xs text-muted-foreground mt-1">converted at today&apos;s rates</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-950/40">
                <FileText className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              </div>
              <CardTitle className="text-sm text-muted-foreground">Active Loans</CardTitle>
            </div>
          </CardHeader>
          <CardContent><p className="text-2xl font-bold">{activeLoans.length}</p></CardContent>
        </Card>
      </div>

      {/* Empty state */}
      {loans.length === 0 && (
        <EmptyState
          icon={Landmark}
          title="No loans tracked yet"
          description="Add a mortgage, car loan, student loan, or any other debt to see amortization schedules and payoff projections."
          action={{ label: "Add your first loan", onClick: () => document.getElementById("add-loan-btn")?.click() }}
        />
      )}

      {/* One row per loan (in-app feedback 2026-10-15: with 17 loans, the
          cards this replaced fitted about three to a screen). */}
      {activeLoans.length > 0 && (
        <div className="rounded-xl border bg-card">
          <LoansList
            loans={activeLoans}
            displayCurrency={displayCurrency}
            selectedId={selectedLoan?.id ?? null}
            onSchedule={openSchedule}
            onEdit={openEdit}
            onDelete={(l) => setDeleteId(l.id)}
          />
        </div>
      )}

      {/* Paid-off loans: collapsed by default */}
      {completedLoans.length > 0 && (
        <details className="group rounded-xl border bg-card text-card-foreground">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">
              <span className="block text-sm font-medium">Completed ({completedLoans.length})</span>
              <span className="block text-xs text-muted-foreground">Paid-off loans</span>
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="border-t">
            <LoansList
              loans={completedLoans}
              displayCurrency={displayCurrency}
              selectedId={selectedLoan?.id ?? null}
              onSchedule={openSchedule}
              onEdit={openEdit}
              onDelete={(l) => setDeleteId(l.id)}
            />
          </div>
        </details>
      )}

      {/* Amortization detail modal */}
      {selectedLoan && amort && (
        <Card id="loan-schedule">
          {/* Every figure in this panel comes from the schedule the server
              computed in the loan's OWN currency — never the display one. */}
          <CardHeader><CardTitle>Amortization: {selectedLoan.name} <span className="text-sm font-normal text-muted-foreground font-mono">({selectedLoan.currency})</span></CardTitle></CardHeader>
          <CardContent>
            <Tabs value={panelTab} onValueChange={(v) => setPanelTab(String(v ?? "chart"))}>
              <TabsList><TabsTrigger value="chart">Chart</TabsTrigger><TabsTrigger value="table">Table</TabsTrigger><TabsTrigger value="monthly">Monthly Interest</TabsTrigger><TabsTrigger value="entries">Interest entries</TabsTrigger><TabsTrigger value="whatif">What-If</TabsTrigger></TabsList>
              <TabsContent value="chart">
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={amort.schedule.filter((_, i) => i % Math.max(1, Math.floor(amort.schedule.length / 60)) === 0)}>
                    <XAxis dataKey="date" fontSize={10} tickLine={false} axisLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} /><Tooltip /><Legend />
                    <Bar dataKey="principal" fill="#10b981" name="Principal" stackId="a" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="interest" fill="#f43f5e" name="Interest" stackId="a" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                <ResponsiveContainer width="100%" height={200} className="mt-4">
                  <LineChart data={amort.schedule.filter((_, i) => i % Math.max(1, Math.floor(amort.schedule.length / 60)) === 0)}>
                    <XAxis dataKey="date" fontSize={10} tickLine={false} axisLine={false} /><YAxis fontSize={10} tickLine={false} axisLine={false} /><Tooltip />
                    <Line type="monotone" dataKey="balance" stroke="#6366f1" strokeWidth={2} dot={false} name="Balance" />
                  </LineChart>
                </ResponsiveContainer>
              </TabsContent>
              <TabsContent value="table">
                <LoanScheduleEditor
                  loan={selectedLoan}
                  schedule={amort.schedule}
                  mode={amort.scheduleMode ?? "calculated"}
                  // Rebuild this panel from the saved schedule, and the cards above it.
                  onChanged={() => { void viewAmortization(selectedLoan); void load(); }}
                />
              </TabsContent>
              <TabsContent value="monthly">
                <p className="text-sm text-muted-foreground mb-4">Interest accrued per calendar month — the reportable figure, day-weighted when payments straddle month boundaries.</p>
                <div className="max-h-96 overflow-auto">
                  <Table>
                    <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Interest Accrued</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {(amort.monthlyAccrual ?? []).map((m) => (
                        <TableRow key={m.month}><TableCell className="font-mono">{m.month}</TableCell><TableCell className="text-rose-600 font-mono">{formatCurrency(m.interest, selectedLoan.currency)}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
              <TabsContent value="entries">
                <LoanInterestEntries
                  loan={selectedLoan}
                  schedule={amort.schedule}
                  // No rate is suggested unless the rate is what produces the interest.
                  rateDriven={amort.scheduleMode !== "manual" && (selectedLoan.interestMethod ?? "rate") === "rate"}
                  onPosted={load}
                  // Rebuild this panel's schedule at the new rate, and the cards above it.
                  onRateChanged={(annualRate) => { void viewAmortization({ ...selectedLoan, annualRate }); void load(); }}
                />
              </TabsContent>
              <TabsContent value="whatif">
                <p className="text-sm text-muted-foreground mb-4">What if you added extra monthly payments? Amounts are in {selectedLoan.currency}.</p>
                <Table>
                  <TableHeader><TableRow><TableHead>Extra/Month</TableHead><TableHead>Months Saved</TableHead><TableHead>Interest Saved</TableHead><TableHead>New Payoff</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {whatIf.map((w) => (
                      <TableRow key={w.extraPayment}><TableCell className="font-mono">{formatCurrency(w.extraPayment, selectedLoan.currency)}</TableCell><TableCell className="text-emerald-600 font-bold">{w.monthsSaved} months</TableCell><TableCell className="text-emerald-600 font-bold">{formatCurrency(w.interestSaved, selectedLoan.currency)}</TableCell><TableCell>{w.newPayoffDate}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}

      {/* Re-denomination is not a conversion: the stored numbers stay put and
          only their currency label changes. That is the right primitive for
          repairing a loan booked in the wrong currency, but it silently
          restates the debt if the user expected a conversion. */}
      <ConfirmDialog
        open={pendingRedenominate !== null}
        onOpenChange={(open) => { if (!open) setPendingRedenominate(null); }}
        title="Change loan currency?"
        description={
          <>
            This re-labels the loan from <strong>{pendingRedenominate?.from}</strong> to{" "}
            <strong>{pendingRedenominate?.to}</strong>. The amounts are <strong>not</strong> converted —
            a principal of {form.principal || "0"} stays {form.principal || "0"}, now read as{" "}
            {pendingRedenominate?.to}.
          </>
        }
        confirmLabel="Change currency"
        busy={saving}
        onConfirm={doSave}
      />

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(open) => { if (!open) setDeleteId(null); }}
        title="Delete loan"
        description={<>Are you sure you want to delete <strong>{deletingLoan?.name ?? "this loan"}</strong>? This cannot be undone.</>}
        confirmLabel="Delete loan"
        busy={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

export default function LoansPage() { return <LoansPageContent />; }
