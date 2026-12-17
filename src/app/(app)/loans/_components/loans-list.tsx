"use client";

// The Loans page's list: one row per loan. It replaced the page's loan cards
// after in-app feedback (2026-10-15: with 17 loans, the cards fitted about
// three to a screen). Renders through the shared DataTable, so every column
// sorts.
//
// Amounts stay in each loan's OWN currency. Sorting by an amount uses the
// server's display-currency companion instead, so loans in different
// currencies order by what they are actually worth (FINLYNQ-123).

import Link from "next/link";
import { useTranslations } from "next-intl";
import { CalendarRange, Link2, Pencil, Trash2 } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CspSafeBar } from "@/components/csp-safe-bar";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { loanPaidPct, loanShownRate, loanTypeLabel, PAYMENT_FREQUENCY_SHORT } from "@/lib/loans/list-view";

// Colours for the common labels (GH #479: labels are free text, so any other
// label gets the plain badge). Keyed by the label in lower case.
const LOAN_TYPE_BADGE_COLORS: Record<string, string> = {
  mortgage: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300",
  lease: "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  "car lease": "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  loan: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300",
  "car loan": "bg-teal-100 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300",
  "personal loan": "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300",
  "student loan": "bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300",
  "credit card": "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
};
const badgeClass = (type: string) => LOAN_TYPE_BADGE_COLORS[loanTypeLabel(type).toLowerCase()] ?? "";
const isBalloon = (l: { repayment?: string | null; residualValue?: number | null }) =>
  l.repayment === "balloon" || (l.residualValue ?? 0) > 0;

/** The fields the list reads. The page's own Loan type satisfies it. */
export type LoanListRow = {
  id: number;
  name: string;
  type: string;
  repayment?: string | null;
  principal: number;
  annualRate: number;
  interestMethod?: string | null;
  effectiveAnnualRate?: number | null;
  paymentFrequency: string;
  paymentPerPeriod: number | null;
  monthlyPayment: number;
  monthlyEquivalentPayment: number | null;
  payoffDate: string | null;
  remainingBalance: number | null;
  balanceSource: "account" | "projection" | null;
  accountId: number | null;
  accountName: string | null;
  scheduleMode?: "calculated" | "manual";
  currency: string;
  totalInterest: number | null;
  residualValue?: number | null;
  remainingBalanceDisplay: number | null;
  monthlyEquivalentPaymentDisplay: number | null;
  totalInterestDisplay?: number | null;
};

type Props<T extends LoanListRow> = {
  loans: T[];
  displayCurrency: string;
  /** The loan whose schedule panel is open, highlighted in the list. */
  selectedId: number | null;
  onSchedule: (loan: T) => void;
  onEdit: (loan: T) => void;
  onDelete: (loan: T) => void;
};

export function LoansList<T extends LoanListRow>({
  loans,
  displayCurrency,
  selectedId,
  onSchedule,
  onEdit,
  onDelete,
}: Props<T>) {
  const t = useTranslations("loans.list");
  // The per-period suffix, translated by frequency key (the English source lives in list-view.ts).
  const freqShort = (freq: string) =>
    PAYMENT_FREQUENCY_SHORT[freq] == null ? "" : t(`freqShort.${freq}` as "freqShort.monthly");
  const columns: DataTableColumn<T>[] = [
    {
      key: "name",
      header: t("columns.loan"),
      accessor: (l) => l.name,
      render: (l) => {
        // A loan the server could not schedule has no schedule; its form is
        // where it gets fixed.
        const broken = l.remainingBalance == null;
        return (
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                className="truncate text-start font-medium hover:underline"
                title={broken ? t("fixDetails") : t("openSchedule")}
                onClick={() => (broken ? onEdit(l) : onSchedule(l))}
              >
                <bdi>{l.name}</bdi>
              </button>
              {l.scheduleMode === "manual" && (
                <Badge variant="outline" className="shrink-0 text-[10px]">{t("manual")}</Badge>
              )}
              {l.currency !== displayCurrency && (
                <Badge variant="outline" className="shrink-0 font-mono text-[10px]">{l.currency}</Badge>
              )}
            </div>
            {/* On a phone the payment and share paid columns are hidden;
                they ride under the name instead. */}
            {!broken && (
              <div className="mt-0.5 truncate text-xs text-muted-foreground sm:hidden">
                {formatCurrency(l.paymentPerPeriod ?? l.monthlyPayment, l.currency)}
                {freqShort(l.paymentFrequency)} · {t("percentPaid", { pct: formatPercent(Math.round(loanPaidPct(l)), { grouping: true }) })}
              </div>
            )}
          </div>
        );
      },
      className: "max-w-[9rem] sm:max-w-[16rem]",
    },
    {
      key: "type",
      header: t("columns.type"),
      accessor: (l) => loanTypeLabel(l.type),
      render: (l) => (
        <Badge variant="secondary" className={badgeClass(l.type)}>
          <bdi>{loanTypeLabel(l.type)}</bdi>
        </Badge>
      ),
      className: "hidden md:table-cell",
    },
    {
      key: "remaining",
      header: t("columns.remaining"),
      align: "right",
      accessor: (l) => l.remainingBalanceDisplay ?? l.remainingBalance,
      render: (l) => {
        // The server could not build a schedule for this loan; it needs fixing.
        if (l.remainingBalance == null) return <span className="text-xs text-destructive">{t("cantSchedule")}</span>;
        return (
          <div>
            <span className="inline-flex items-center justify-end gap-1">
              {l.balanceSource === "account" && l.accountId != null && (
                <Link
                  href={`/accounts/${l.accountId}`}
                  className="text-emerald-600 hover:text-emerald-700"
                  title={t("liveBalanceTitle", { account: l.accountName ?? t("linkedAccount") })}
                  aria-label={t("balanceFromLabel", { account: l.accountName ?? t("linkedAccount") })}
                >
                  <Link2 className="h-3.5 w-3.5" />
                </Link>
              )}
              <span className="font-mono font-semibold text-rose-600">{formatCurrency(l.remainingBalance, l.currency)}</span>
            </span>
            {/* Nothing to convert once a loan is paid off. */}
            {l.currency !== displayCurrency && l.remainingBalanceDisplay != null && l.remainingBalance !== 0 && (
              <div className="font-mono text-xs text-muted-foreground">
                ≈ {formatCurrency(l.remainingBalanceDisplay, displayCurrency)}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: "payment",
      header: t("columns.payment"),
      align: "right",
      accessor: (l) => l.monthlyEquivalentPaymentDisplay ?? l.monthlyEquivalentPayment,
      render: (l) => (
        <span className="whitespace-nowrap font-mono">
          {formatCurrency(l.paymentPerPeriod ?? l.monthlyPayment, l.currency)}
          <span className="ms-1 font-sans text-xs text-muted-foreground">
            {freqShort(l.paymentFrequency)}
          </span>
        </span>
      ),
      className: "hidden sm:table-cell",
    },
    {
      key: "rate",
      header: t("columns.rate"),
      align: "right",
      accessor: (l) => loanShownRate(l).rate,
      render: (l) => {
        const { rate, effective } = loanShownRate(l);
        return (
          <span
            className="font-mono"
            title={effective ? t("effectiveRateTitle") : undefined}
          >
            {formatPercent(rate)}{effective && <span className="ms-0.5 font-sans text-xs text-muted-foreground">{t("effShort")}</span>}
          </span>
        );
      },
      className: "hidden md:table-cell",
    },
    {
      key: "interest",
      header: t("columns.totalInterest"),
      align: "right",
      accessor: (l) => l.totalInterestDisplay ?? l.totalInterest,
      render: (l) => (
        <span className="whitespace-nowrap font-mono" title={t("totalInterestTitle")}>
          {l.totalInterest == null ? "—" : formatCurrency(l.totalInterest, l.currency)}
        </span>
      ),
      className: "hidden lg:table-cell",
    },
    {
      key: "payoff",
      header: t("columns.payoff"),
      accessor: (l) => l.payoffDate,
      render: (l) => (
        <div title={isBalloon(l) ? t("termEnd") : undefined}>
          <span className="whitespace-nowrap font-mono text-sm">{l.payoffDate ?? "—"}</span>
          {isBalloon(l) && l.residualValue != null && l.residualValue > 0 && (
            <div className="whitespace-nowrap text-xs text-muted-foreground">
              {t("thenAtEnd", { amount: formatCurrency(l.residualValue, l.currency) })}
            </div>
          )}
        </div>
      ),
      className: "hidden sm:table-cell",
    },
    {
      key: "paid",
      header: t("columns.paid"),
      align: "right",
      accessor: (l) => (l.remainingBalance == null ? null : loanPaidPct(l)),
      render: (l) => {
        if (l.remainingBalance == null) return "—";
        const pct = loanPaidPct(l);
        return (
          <span className="inline-flex items-center justify-end gap-2">
            <CspSafeBar
              percent={pct}
              className="hidden h-1.5 w-16 bg-rose-200 sm:block"
              fillClassName="bg-emerald-500"
              ariaLabel={t("paidAria", { name: l.name })}
            />
            <span className="w-9 text-end">{formatPercent(Math.round(pct))}</span>
          </span>
        );
      },
      className: "hidden sm:table-cell",
    },
    {
      key: "actions",
      header: <span className="sr-only">{t("columns.actions")}</span>,
      sortable: false,
      accessor: () => null,
      render: (l) => (
        <div className="flex justify-end gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="hidden h-7 w-7 sm:inline-flex"
            aria-label={t("viewScheduleFor", { name: l.name })}
            title={t("viewSchedule")}
            disabled={l.remainingBalance == null}
            onClick={() => onSchedule(l)}
          >
            <CalendarRange className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t("editLoan", { name: l.name })} title={t("edit")} onClick={() => onEdit(l)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-destructive"
            aria-label={t("deleteLoan", { name: l.name })}
            title={t("delete")}
            onClick={() => onDelete(l)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      rows={loans}
      rowKey={(l) => l.id}
      rowClassName={(l) => (l.id === selectedId ? "bg-muted/60" : undefined)}
    />
  );
}
