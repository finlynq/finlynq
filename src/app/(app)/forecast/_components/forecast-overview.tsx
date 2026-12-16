"use client";

/**
 * The top of the Forecast page: the answer cards (net worth at the end,
 * lowest cash, debt, retirement), the notes strip (blank lines, warnings,
 * left-out lines folded into one line) and the first-visit card shown when
 * most lines have no budget.
 */
import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { monthNames } from "@/lib/i18n/format";
import { intlTag, ltrIsolate } from "@/lib/i18n/format-locale";
import type { ForecastResult } from "@/lib/forecast/types";
import type { QuickFillPreview } from "@/lib/forecast/quick-fill";
import type { BlankExplanation } from "@/lib/forecast/blank-lines";
import { AlertTriangle, Info, X } from "lucide-react";

type ForecastT = ReturnType<typeof useTranslations<"forecast">>;

// Short month names in the UI language ("Jan" in English), built when first
// asked for and rebuilt when the language changes.
let monthCache: { tag: string | undefined; names: string[] } | null = null;
function shortMonths(): string[] {
  const tag = intlTag("en-US");
  if (!monthCache || monthCache.tag !== tag) monthCache = { tag, names: monthNames("short", "en-US") };
  return monthCache.names;
}
/** "Jan 2027" for "2027-01". */
export const monthLong = (ym: string) => `${shortMonths()[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
/** "Jan 27" for "2027-01". */
export const monthShortYear = (ym: string) => `${shortMonths()[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
const monthShort = (ym: string) => shortMonths()[Number(ym.slice(5, 7)) - 1];

function listNames(names: string[], t: ForecastT, max = 3): string {
  const sep = t("list.separator");
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  if (rest > 0) return t("list.more", { names: shown.join(sep), count: rest });
  if (shown.length <= 1) return shown.join("");
  return t("list.last", { names: shown.slice(0, -1).join(sep), last: shown[shown.length - 1] });
}

/**
 * A milestone's label in the UI language. The engine writes English labels
 * ("All loans paid off", "Car paid off", "Retire at 65"); English shows them
 * as they are, any other language builds them again from the milestone kind.
 */
export function useMilestoneLabel(): (m: { kind: string; label: string }) => string {
  const t = useTranslations("forecast");
  const locale = useLocale();
  return (m) => {
    if (locale === "en") return m.label;
    switch (m.kind) {
      case "money_runs_out": return t("milestones.moneyRunsOut");
      case "debt_free": return t("milestones.debtFree");
      case "cash_negative": return t("milestones.cashNegative");
      case "investments_depleted": return t("milestones.investmentsDepleted");
      case "loan_paid_off":
        return m.label.endsWith(" paid off") ? t("milestones.loanPaidOff", { name: m.label.slice(0, -" paid off".length) }) : m.label;
      case "retired": {
        const age = /^Retire at (\d+)$/.exec(m.label);
        return age ? t("milestones.retiredAt", { age: age[1] }) : t("milestones.retired");
      }
      default: return m.label;
    }
  };
}

function AnswerCard({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "warn" | "bad" }) {
  return (
    <Card className={cn(tone === "bad" && "border-rose-300 dark:border-rose-900/60", tone === "warn" && "border-amber-300 dark:border-amber-900/60")}>
      <CardContent className="py-3 sm:py-4 space-y-0.5">
        <p className="text-xs text-muted-foreground">{label}</p>
        {children}
      </CardContent>
    </Card>
  );
}

const big = "text-lg sm:text-2xl font-semibold tracking-tight leading-tight";
/** Amounts only: the number font is for figures, not words. */
const num = "tabular-nums";
const sub = "text-xs text-muted-foreground";

export function AnswerCards({
  result,
  real,
  compare,
  onTryRetire,
}: {
  result: ForecastResult;
  real: boolean;
  /** The compared scenario's net worth in the same final month, when known. */
  compare: { label: string; endNetWorth: number } | null;
  onTryRetire: () => void;
}) {
  const t = useTranslations("forecast");
  const milestoneLabel = useMilestoneLabel();
  const cur = result.currency;
  const last = result.months.length - 1;
  const at = (arr: number[], i: number) => (real ? arr[i] / result.deflator[i] : arr[i]);
  const money = (v: number) => formatCurrency(v, cur, { decimals: 0 });
  const endNW = at(result.balances.netWorth, last);
  const change = endNW - result.opening.netWorth;
  const cash = result.balances.cash.map((_, i) => at(result.balances.cash, i));
  const minCashIdx = cash.reduce((mi, v, i, a) => (v < a[mi] ? i : mi), 0);
  const cashNeg = result.milestones.find((m) => m.kind === "cash_negative");
  const depleted = result.milestones.find((m) => m.kind === "investments_depleted");
  const debtFree = result.milestones.find((m) => m.kind === "debt_free");
  const r = result.retirement;
  const ageOr = (age: number | null | undefined, month: string) => (age != null ? t("overview.age", { age }) : monthLong(month));

  return (
    <section aria-label={t("overview.keyResults")} className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <AnswerCard label={t("overview.netWorthIn", { month: monthLong(result.months[last]) })}>
        <p className={cn(big, num)}>{money(endNW)}</p>
        <p className={cn(sub, change >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
          {t("overview.fromToday", { amount: ltrIsolate(`${change >= 0 ? "+" : "−"}${money(Math.abs(change))}`), real: real ? "yes" : "no" })}
        </p>
        {compare && <p className={sub}><bdi>{compare.label}</bdi>: {money(compare.endNetWorth)}</p>}
      </AnswerCard>

      <AnswerCard label={t("overview.lowestCash")} tone={cashNeg ? "bad" : cash[minCashIdx] < 1000 ? "warn" : undefined}>
        <p className={cn(big, num, cashNeg && "text-rose-600 dark:text-rose-400")}>{money(cash[minCashIdx])}</p>
        <p className={sub}>
          {cashNeg ? t("overview.belowZeroFrom", { month: monthLong(cashNeg.month) }) : t("overview.inMonth", { month: monthLong(result.months[minCashIdx]) })}
        </p>
        {depleted && <p className={cn(sub, "text-rose-600 dark:text-rose-400")}>{milestoneLabel(depleted)} ({monthLong(depleted.month)})</p>}
      </AnswerCard>

      <AnswerCard label={t("overview.debt")}>
        {result.loans.length === 0 ? (
          <><p className={big}>{t("overview.noLoans")}</p><p className={sub}>{t("overview.nothingToPayOff")}</p></>
        ) : debtFree ? (
          <><p className={big}>{t("overview.freeIn", { month: monthLong(debtFree.month) })}</p>
            <p className={sub}>{t("overview.interestUntilThen", { amount: money(result.loans.reduce((s, l) => s + l.interestTotal, 0)) })}</p></>
        ) : (
          <><p className={cn(big, num)}>{money(at(result.balances.loans, last))}</p>
            <p className={sub}>{t("overview.stillOwed")}</p></>
        )}
      </AnswerCard>

      <AnswerCard label={t("overview.retirement")} tone={r?.runsOutMonth ? "bad" : undefined}>
        {r ? (
          <>
            <p className={cn(big, r.runsOutMonth ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
              {r.runsOutMonth
                ? t("overview.lastsTo", { when: ageOr(r.runsOutAge, r.runsOutMonth) })
                : t("overview.past", { when: ageOr(r.horizonEndAge, r.horizonEndMonth) })}
            </p>
            <p className={sub}>
              {r.age != null ? t("overview.retireMonthAt", { month: monthLong(r.month), age: r.age }) : t("overview.retireMonth", { month: monthLong(r.month) })}
            </p>
          </>
        ) : (
          <>
            <p className={big}>{t("overview.notPlanned")}</p>
            <button type="button" onClick={onTryRetire} className="text-xs text-primary hover:underline text-start">
              {t("overview.tryRetire")}
            </button>
          </>
        )}
      </AnswerCard>
    </section>
  );
}

/** `key` identifies the note for dismissing (GH #469): change it when the note says something new. */
export type ForecastNote = { key: string; tone: "warn" | "info"; text: React.ReactNode };

/** Every note on one strip: the first shown, the rest behind "N more notes". */
export function NotesStrip({
  blank,
  explain,
  canFillFromHistory,
  onFillFromHistory,
  onDismiss,
  hiddenCount,
  onShowHidden,
  notes,
}: {
  /** Income/spending lines with no value at all. */
  blank: Array<{ label: string; type: string }>;
  /** Why they are blank (GH #463): the banner names the real reason and links to the first forecast month. */
  explain: BlankExplanation;
  canFillFromHistory: boolean;
  onFillFromHistory: () => void;
  /** Hide the whole strip until a note appears that was not dismissed (GH #469). */
  onDismiss?: () => void;
  /** When the strip is dismissed: how many notes it hides, and how to show them again. */
  hiddenCount?: number;
  onShowHidden?: () => void;
  notes: ForecastNote[];
}) {
  const t = useTranslations("forecast");
  const [open, setOpen] = useState(false);
  const strong = (chunks: React.ReactNode) => <span className="font-medium">{chunks}</span>;
  if (hiddenCount && hiddenCount > 0) {
    // Dismissed: no banner, just a quiet way back.
    return (
      <p className="text-xs text-muted-foreground">
        {t("notes.hidden", { count: hiddenCount })}{" "}
        <button type="button" className="underline underline-offset-2" onClick={onShowHidden}>
          {t("notes.show")}
        </button>
      </p>
    );
  }
  const hasBlank = blank.length > 0;
  const first: ForecastNote | null = hasBlank ? null : notes[0] ?? null;
  const rest = hasBlank ? notes : notes.slice(1);
  if (!hasBlank && notes.length === 0) return null;
  const warn = notes.some((n) => n.tone === "warn") || hasBlank;
  return (
    <div
      className={cn(
        "rounded-lg border p-3 text-sm space-y-2",
        warn ? "border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100" : "text-muted-foreground",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {warn ? <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Info className="h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="flex-[1_1_280px]">
          {hasBlank ? (
            <>
              <span className="font-medium">
                {t("notes.blankHeadline", { count: blank.length, month: monthLong(explain.startMonth) })}
              </span>{" "}
              {listNames(blank.map((b) => b.label), t)}.
            </>
          ) : (
            first?.text
          )}
        </span>
        {hasBlank && canFillFromHistory && (
          <Button size="sm" variant="outline" className="h-8 border-amber-400/70 bg-transparent dark:border-amber-700" onClick={onFillFromHistory}>
            {t("notes.fillFromHistory")}
          </Button>
        )}
        {hasBlank && (
          <Link href={`/budgets?month=${explain.startMonth}`} className="text-xs underline">
            {t("notes.budgetOnward", { month: monthShort(explain.startMonth) })}
          </Link>
        )}
        {rest.length > 0 && (
          <button type="button" className="text-xs underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? t("notes.hideNotes") : t("notes.moreNotes", { count: rest.length })}
          </button>
        )}
        {onDismiss && (
          <Button
            variant="ghost"
            size="icon"
            className={cn("ms-auto h-7 w-7 shrink-0", warn && "hover:bg-amber-100 dark:hover:bg-amber-900/40")}
            aria-label={t("notes.dismiss")}
            title={t("notes.dismissTitle")}
            onClick={onDismiss}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      {hasBlank && (
        <ul className="space-y-1 ps-7 text-xs opacity-90">
          {explain.thisMonthOnly.length > 0 && (
            <li>
              {t.rich("notes.thisMonthOnly", {
                names: listNames(explain.thisMonthOnly, t),
                count: explain.thisMonthOnly.length,
                current: monthLong(explain.currentMonth),
                start: monthLong(explain.startMonth),
                b: strong,
              })}
            </li>
          )}
          {explain.historyLookback != null ? (
            <li>
              {t.rich("notes.historyNone", {
                count: blank.length,
                months: explain.historyLookback,
                start: monthLong(explain.startMonth),
                b: strong,
              })}
            </li>
          ) : (
            explain.thisMonthOnly.length < blank.length && (
              <li>{t("notes.giveBudget", { count: blank.length, start: monthLong(explain.startMonth) })}</li>
            )
          )}
        </ul>
      )}
      {open && rest.length > 0 && (
        <ul className="space-y-1.5 ps-6 text-sm">
          {rest.map((n, i) => (
            <li key={i} className="list-disc">{n.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Shown when most lines have no budget: how to fill the months ahead. */
export function FirstRunCard({
  startMonth,
  blankCount,
  lineCount,
  preview,
  currency,
  onUseHistory,
  onDismiss,
}: {
  /** First forecast month: the Budgets link opens it (GH #463). */
  startMonth: string;
  blankCount: number;
  lineCount: number;
  preview: QuickFillPreview | null;
  currency: string;
  onUseHistory: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslations("forecast.firstRun");
  const canFill = !!preview && preview.filled > 0;
  const money = (v: number) => formatCurrency(v, currency, { decimals: 0 });
  return (
    <Card className="border-primary/40">
      <CardContent className="py-4 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">{t("title")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("body", { blank: blankCount, total: lineCount })}
            </p>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t("hide")} onClick={onDismiss}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <button
            type="button"
            disabled={!canFill}
            onClick={onUseHistory}
            className="flex flex-col items-start gap-1.5 rounded-lg border-2 border-primary bg-primary/10 p-4 text-start transition-colors hover:bg-primary/15 disabled:cursor-not-allowed disabled:border-border disabled:bg-transparent disabled:opacity-60"
          >
            <span className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{t("useHistory")}</span>
              {canFill && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">{t("recommended")}</span>}
            </span>
            <span className="text-sm text-muted-foreground">{t("useHistoryBody")}</span>
            <span className="text-xs text-muted-foreground">
              {canFill
                ? t("fills", { count: preview!.filled, income: money(preview!.monthlyIncome), spending: money(preview!.monthlySpending) })
                : t("noPastMonths")}
            </span>
          </button>
          <Link
            href={`/budgets?month=${startMonth}`}
            className="flex flex-col items-start gap-1.5 rounded-lg border p-4 text-start transition-colors hover:bg-muted/50"
          >
            <span className="font-semibold">{t("setBudgets")}</span>
            <span className="text-sm text-muted-foreground">
              {t("setBudgetsBody", { month: monthLong(startMonth) })}
            </span>
          </Link>
          <button
            type="button"
            onClick={onDismiss}
            className="flex flex-col items-start gap-1.5 rounded-lg border p-4 text-start transition-colors hover:bg-muted/50"
          >
            <span className="font-semibold">{t("leaveBlanks")}</span>
            <span className="text-sm text-muted-foreground">{t("leaveBlanksBody")}</span>
          </button>
        </div>
      </CardContent>
    </Card>
  );
}
