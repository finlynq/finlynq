"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { formatCurrency, formatPercent } from "@/lib/currency";
import type { HealthData, HealthText } from "./types";
import { useLocale, useTranslations } from "next-intl";
import { ltrIsolate } from "@/lib/i18n/format-locale";

interface HealthInfoDialogProps {
  data: HealthData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The server names each component in English (financial-health.ts); those
 * names are the lookup keys here and are translated at display time.
 */
export const HEALTH_COMPONENT_KEYS = {
  "Savings Rate": "savingsRate",
  "Debt-to-Income": "debtToIncome",
  "Emergency Fund": "emergencyFund",
  "Net Worth Trend": "netWorthTrend",
  "Budget Adherence": "budgetAdherence",
  "Age of Money": "ageOfMoney",
} as const;
type ComponentKey = (typeof HEALTH_COMPONENT_KEYS)[keyof typeof HEALTH_COMPONENT_KEYS];

export function componentKey(name: string): ComponentKey | null {
  return (HEALTH_COMPONENT_KEYS as Record<string, ComponentKey>)[name] ?? null;
}

/** The grade is one of a fixed set of English words from the server. */
export const HEALTH_GRADE_KEYS = {
  Excellent: "excellent",
  Good: "good",
  Fair: "fair",
  "Needs Work": "needsWork",
} as const;
type GradeKey = (typeof HEALTH_GRADE_KEYS)[keyof typeof HEALTH_GRADE_KEYS];

export function gradeKey(grade: string): GradeKey | null {
  return (HEALTH_GRADE_KEYS as Record<string, GradeKey>)[grade] ?? null;
}

/**
 * The server writes each component's detail and the net-worth note in
 * English and also sends them as `serverText.health` message keys. English
 * shows the server's own sentence; any other language renders the key.
 */
export function useHealthText(): (english: string, text: HealthText | undefined) => string {
  const th = useTranslations("serverText.health");
  const english = useLocale() === "en";
  return (sentence, text) => {
    if (english || !text || !th.has(text.key as never)) return sentence;
    const values: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(text.values ?? {})) {
      // Percentages and signed day counts read left to right inside the sentence.
      values[k] = k === "pct" ? formatPercent(Number(v), { minDecimals: String(v).split(".")[1]?.length ?? 0 }) : k === "trend" ? ltrIsolate(String(v)) : v;
    }
    const detail = th(text.key as never, values as never);
    if (!text.caveat || !th.has(text.caveat as never)) return detail;
    return th(text.caveat as never, { detail } as never);
  };
}

function fmtMoney(amount: number, currency: string): string {
  return formatCurrency(amount, currency, { decimals: 0 });
}

function ComponentBlock({
  name,
  score,
  weight,
  detail,
  excluded,
}: {
  name: string;
  score?: number;
  weight?: number;
  detail: string;
  excluded?: boolean;
}) {
  const t = useTranslations("dashboard.healthInfo");
  const key = componentKey(name);
  const blurb = key
    ? {
        what: t(`blurbs.${key}.what`),
        formula: t(`blurbs.${key}.formula`),
        note: t(`blurbs.${key}.note`),
      }
    : null;
  const weightPct = weight != null ? Math.round(weight * 100) : null;
  return (
    <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold">{key ? t(`components.${key}`) : name}</h4>
        {excluded ? (
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {t("excluded")}
          </span>
        ) : (
          <div className="text-xs tabular-nums text-muted-foreground">
            <span className="font-semibold text-foreground">{score}</span>
            <span className="opacity-50"> / 100</span>
            {weightPct != null ? (
              <span className="ms-2 opacity-70">{t("weight", { pct: formatPercent(weightPct) })}</span>
            ) : null}
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("yourData", { detail })}</p>
      {blurb ? (
        <>
          <p className="text-xs text-muted-foreground">{blurb.what}</p>
          <p className="text-[11px] font-mono text-muted-foreground/80 bg-background/50 rounded px-2 py-1">
            {blurb.formula}
          </p>
          {blurb.note ? (
            <p className="text-[11px] text-muted-foreground/80">{blurb.note}</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function HealthInfoDialog({ data, open, onOpenChange }: HealthInfoDialogProps) {
  const t = useTranslations("dashboard.healthInfo");
  const tg = useTranslations("dashboard.healthGrade");
  const healthText = useHealthText();
  const componentName = (name: string) => {
    const key = componentKey(name);
    return key ? t(`components.${key}`) : name;
  };
  const grade = gradeKey(data.grade);
  const reporting = data.reportingCurrency ?? "CAD";
  const totals = data.totals;
  const excluded = data.excludedComponents ?? [];

  // After post-FINLYNQ-94, the canonical 6-component order is fixed. Build a
  // unified list so excluded entries render alongside the kept ones in the
  // same order.
  const CANONICAL_ORDER = [
    "Savings Rate",
    "Debt-to-Income",
    "Emergency Fund",
    "Net Worth Trend",
    "Budget Adherence",
    "Age of Money",
  ] as const;

  const byName = new Map<string, { score?: number; weight?: number; detail: string; excluded: boolean }>();
  for (const c of data.components) {
    byName.set(c.name, { score: c.score, weight: c.weight, detail: healthText(c.detail, c.detailText), excluded: false });
  }
  for (const e of excluded) {
    byName.set(e.name, { detail: healthText(e.detail, e.detailText), excluded: true });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {t("description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto pe-1 space-y-3">
          <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-baseline justify-between">
              <h4 className="text-sm font-semibold">{t("overallScore")}</h4>
              <div className="text-xs tabular-nums">
                <span className="text-base font-bold">{data.score}</span>
                <span className="text-muted-foreground"> / 100 — {grade ? tg(grade) : data.grade}</span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {t.rich("overallExplain", {
                code: (c) => <span className="font-mono">{c}</span>,
                currency: reporting,
              })}
            </p>
            {excluded.length > 0 ? (
              <p className="text-[11px] text-muted-foreground/80">
                {t("renormalized", { names: excluded.map((e) => componentName(e.name)).join(", ") })}
              </p>
            ) : null}
          </div>

          {CANONICAL_ORDER.map((name) => {
            const row = byName.get(name);
            if (!row) return null;
            return (
              <ComponentBlock
                key={name}
                name={name}
                score={row.score}
                weight={row.weight}
                detail={row.detail}
                excluded={row.excluded}
              />
            );
          })}

          {totals ? (
            <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
              <h4 className="text-sm font-semibold">{t("yourInputs")}</h4>
              <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                {totals.totalIncome3m ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("income3m")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(totals.totalIncome3m.amount, totals.totalIncome3m.currency)}
                    </dd>
                  </div>
                ) : null}
                {totals.totalExpenses3m ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("expenses3m")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(totals.totalExpenses3m.amount, totals.totalExpenses3m.currency)}
                    </dd>
                  </div>
                ) : null}
                {totals.avgMonthlyExpenses3m ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("avgMonthlyExpenses")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(
                        totals.avgMonthlyExpenses3m.amount,
                        totals.avgMonthlyExpenses3m.currency,
                      )}
                    </dd>
                  </div>
                ) : null}
                {totals.totalIncome12m ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("income12m")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(totals.totalIncome12m.amount, totals.totalIncome12m.currency)}
                    </dd>
                  </div>
                ) : null}
                {totals.totalDebtPayments12m ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("debtPayments12m")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(
                        totals.totalDebtPayments12m.amount,
                        totals.totalDebtPayments12m.currency,
                      )}
                    </dd>
                  </div>
                ) : null}
                {totals.totalLiabilities ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("totalLiabilities")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(
                        totals.totalLiabilities.amount,
                        totals.totalLiabilities.currency,
                      )}
                    </dd>
                  </div>
                ) : null}
                {totals.liquidAssets ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("liquidAssets")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(totals.liquidAssets.amount, totals.liquidAssets.currency)}
                    </dd>
                  </div>
                ) : null}
                {totals.netWorthToday ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("netWorthToday")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(totals.netWorthToday.amount, totals.netWorthToday.currency)}
                    </dd>
                  </div>
                ) : null}
                {totals.netWorth90DaysAgo ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("netWorth90d")}</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(
                        totals.netWorth90DaysAgo.amount,
                        totals.netWorth90DaysAgo.currency,
                      )}
                    </dd>
                  </div>
                ) : null}
                {totals.ageOfMoneyDays != null && totals.ageOfMoneyDays > 0 ? (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">{t("ageOfMoney")}</dt>
                    <dd className="tabular-nums">
                      {t("days", { days: String(totals.ageOfMoneyDays) })}
                      {totals.ageOfMoneyTrendDays != null && totals.ageOfMoneyTrendDays !== 0
                        ? t("trend", { days: ltrIsolate(`${totals.ageOfMoneyTrendDays > 0 ? "+" : ""}${totals.ageOfMoneyTrendDays}`) })
                        : ""}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {/* 2026-08-27 — the net-worth figures above go through the same
                  shared overlay as the dashboard's Total Net Worth tile, so
                  they normally agree exactly. They can only fall back to net
                  contributions when no usable decryption key was available to
                  price holdings; say so rather than let a smaller number look
                  like a disagreement between two screens. */}
              {data.netWorthBasis === "ledger" && data.netWorthNote ? (
                <p className="text-xs text-muted-foreground">{healthText(data.netWorthNote, data.netWorthNoteText)}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
