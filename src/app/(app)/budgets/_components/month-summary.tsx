"use client";

import { Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatCurrency } from "@/lib/currency";
import type { BudgetMonth } from "@/lib/budgets/month";
import { incomeAllocation, monthProgress, type AllocationKey } from "@/lib/budgets/month-view";

/** Segment colours; each label is `budgets.summary.segments.<key>`. */
const SEGMENTS: Record<AllocationKey, { color: string }> = {
  spending: { color: "bg-primary" },
  debt: { color: "bg-chart-4" },
  left: { color: "bg-chart-2" },
};

function StatRow({
  label,
  value,
  target,
  currency,
  pace,
  note,
  overIsBad,
}: {
  label: string;
  value: number;
  target: number;
  currency: string;
  /** Share of the month gone, drawn as a tick on the bar. */
  pace?: number;
  /** A caption under the bar. */
  note?: string;
  overIsBad?: boolean;
}) {
  const t = useTranslations("budgets.summary");
  const pct = target > 0 ? Math.min(100, (value / target) * 100) : 0;
  const over = target > 0 && value > target + 0.005;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums">
          {formatCurrency(value, currency)}
          {target > 0 && <span className="text-muted-foreground"> {t("ofTarget", { amount: formatCurrency(target, currency) })}</span>}
        </span>
      </div>
      <div className="relative mt-1.5 h-1.5">
        <div className="h-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full rounded-full ${over && overIsBad ? "bg-rose-500" : "bg-emerald-500"}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {/* Sticks out above and below the bar so it reads against either colour. */}
        {pace != null && pace > 0 && pace < 1 && (
          <div
            className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rtl:translate-x-1/2 rounded-full bg-foreground"
            style={{ insetInlineStart: `${pace * 100}%` }}
            title={t("today")}
          />
        )}
      </div>
      {note && <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

/**
 * The month at a glance: what is left to plan out of expected income, where
 * that income goes, and how much has come in, been spent and been paid so far.
 */
export function MonthSummary({ data, ageOfMoney }: { data: BudgetMonth; ageOfMoney: number | null }) {
  const t = useTranslations("budgets.summary");
  const cur = data.currency;
  const s = data.summary;
  const fmt = (n: number) => formatCurrency(n, cur);
  const alloc = incomeAllocation(s);
  const progress = monthProgress(data.month, data.today);
  const hasIncome = s.plannedIncome > 0.005;
  const balanced = Math.abs(s.leftToPlan) <= 0.005;
  const tone = !hasIncome ? "" : s.leftToPlan < -0.005 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400";

  let sentence: React.ReactNode;
  if (!hasIncome) sentence = t("noIncome");
  else if (balanced) sentence = t("balanced", { amount: fmt(s.plannedIncome) });
  else if (s.leftToPlan > 0) sentence = t("notPlannedYet", { amount: fmt(s.plannedIncome) });
  else sentence = <span className="text-rose-600 dark:text-rose-400">{t("overPlannedSentence", { amount: fmt(s.plannedIncome) })}</span>;

  const spentNote =
    progress.state === "current"
      ? t("dayOf", { day: progress.day, days: progress.days })
      : progress.state === "future"
        ? t("notStarted")
        : undefined;
  const showDebt = data.debt.length > 0 || s.plannedDebt > 0;

  return (
    <section className="rounded-xl border bg-card p-3.5" aria-label={t("aria")}>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:gap-8">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{hasIncome && s.leftToPlan < -0.005 ? t("overPlanned") : t("leftToPlan")}</p>
          <p className={`hero-number text-3xl font-semibold ${tone}`}>
            {hasIncome && s.leftToPlan < -0.005 ? fmt(-s.leftToPlan) : fmt(hasIncome ? s.leftToPlan : 0)}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">{sentence}</p>

          {alloc.segments.length > 0 && (
            <>
              <div className="relative mt-3 flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-muted">
                {alloc.segments.map((seg) => (
                  <div
                    key={seg.key}
                    className={`h-full ${SEGMENTS[seg.key].color}`}
                    style={{ width: `${seg.share * 100}%` }}
                    title={`${t(`segments.${seg.key}`)}: ${fmt(seg.amount)}`}
                  />
                ))}
                {alloc.overPlanned > 0 && alloc.incomeMark > 0 && (
                  <div
                    className="absolute inset-y-0 w-0.5 bg-rose-500"
                    style={{ insetInlineStart: `${alloc.incomeMark * 100}%` }}
                    title={t("incomeEndsHere", { amount: fmt(s.plannedIncome) })}
                  />
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {alloc.segments.map((seg) => (
                  <span key={seg.key} className="inline-flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${SEGMENTS[seg.key].color}`} />
                    <span className="text-muted-foreground">{t(`segments.${seg.key}`)}</span>
                    <span className="font-mono tabular-nums">{fmt(seg.amount)}</span>
                  </span>
                ))}
                {alloc.overPlanned > 0 && hasIncome && (
                  <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                    <span className="h-2 w-0.5 bg-rose-500" />
                    {t.rich("overBy", { amount: fmt(alloc.overPlanned), num: (c) => <span className="font-mono tabular-nums">{c}</span> })}
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        <div className="min-w-0 space-y-2.5 md:border-s md:ps-8">
          <StatRow label={t("incomeReceived")} value={s.receivedIncome} target={s.plannedIncome} currency={cur} />
          <StatRow
            label={t("spent")}
            value={s.spent}
            target={s.plannedSpending}
            currency={cur}
            pace={progress.fraction}
            note={spentNote}
            overIsBad
          />
          {showDebt && <StatRow label={t("debtPaid")} value={s.paidDebt} target={s.plannedDebt} currency={cur} />}
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-xs text-muted-foreground">
            <span>
              {t("netSoFar")}{" "}
              <span
                className={`font-mono tabular-nums ${s.netCashFlow < -0.005 ? "text-rose-600 dark:text-rose-400" : "text-foreground"}`}
              >
                {s.netCashFlow > 0.005 ? "+" : ""}
                {fmt(s.netCashFlow)}
              </span>
            </span>
            {Math.abs(s.notInBudget ?? 0) > 0.005 && (
              <span title={t("notInBudgetTitle")}>
                {t.rich("notInBudget", { amount: fmt(s.notInBudget), num: (c) => <span className="font-mono tabular-nums text-foreground">{c}</span> })}
              </span>
            )}
            {s.upcoming > 0.005 && (
              <span>
                {t.rich("stillDue", { amount: fmt(s.upcoming), num: (c) => <span className="font-mono tabular-nums text-foreground">{c}</span> })}
              </span>
            )}
            {ageOfMoney != null && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" /> {t("ageOfMoney", { count: ageOfMoney })}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
