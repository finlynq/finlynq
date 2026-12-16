"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { AlertTriangle, RefreshCw, Store, TrendingUp, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { motion } from "framer-motion";
import { useLocale, useTranslations } from "next-intl";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import type { InsightsData, RecurringData } from "./types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { insightGridClass } from "@/lib/dashboard/insight-grid";
import {
  DEFAULT_INSIGHT_PERIOD,
  INSIGHT_PERIODS,
  isInsightPeriod,
  periodLabelsFromRange,
  type InsightPeriodKey,
} from "@/lib/insights/period";
import { monthNames } from "@/lib/i18n/format";

const FREQUENCY_KEYS = ["weekly", "biweekly", "monthly", "quarterly", "semiannual", "yearly"] as const;
type FrequencyKey = (typeof FREQUENCY_KEYS)[number];
function isFrequencyKey(v: string): v is FrequencyKey {
  return (FREQUENCY_KEYS as readonly string[]).includes(v);
}

// GH #457 — the chosen period is remembered per browser.
const PERIOD_KEY = "pf-dashboard-insights-period";
function readStoredPeriod(): InsightPeriodKey {
  try {
    const v = window.localStorage.getItem(PERIOD_KEY);
    return isInsightPeriod(v) ? v : DEFAULT_INSIGHT_PERIOD;
  } catch {
    return DEFAULT_INSIGHT_PERIOD;
  }
}

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.08, delayChildren: 0.1 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: "easeOut" as const } },
};

function InsightCard({
  icon: Icon,
  iconBg,
  title,
  subtitle,
  children,
}: {
  icon: typeof AlertTriangle;
  iconBg: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div variants={itemVariants}>
      <Card className="card-hover">
        <CardHeader className="pb-2 px-5 pt-5">
          <div className="flex items-center gap-2.5">
            <div className={`flex h-8 w-8 items-center justify-center rounded-xl ${iconBg}`}>
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-sm font-semibold">{title}</CardTitle>
              <p className="text-[11px] text-muted-foreground">{subtitle}</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-5 pb-4">{children}</CardContent>
      </Card>
    </motion.div>
  );
}

export function InsightsSection({ currency = "CAD" }: { currency?: string }) {
  const t = useTranslations("dashboard.insights");
  const tp = useTranslations("serverText.insightPeriod");
  const english = useLocale() === "en";
  const [insights, setInsights] = useState<InsightsData | null>(null);
  const [recurring, setRecurring] = useState<RecurringData | null>(null);
  // null until the stored choice is read after mount (SSR-safe).
  const [period, setPeriod] = useState<InsightPeriodKey | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of a per-browser preference after mount
    setPeriod(readStoredPeriod());
  }, []);

  useEffect(() => {
    if (!period) return;
    let cancelled = false;
    fetch(`/api/insights?period=${period}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d === "object") setInsights(d as InsightsData);
      })
      .catch(() => {
        /* cards self-hide when data is absent */
      });
    return () => {
      cancelled = true;
    };
  }, [period]);

  function choosePeriod(v: string | null) {
    if (!isInsightPeriod(v)) return;
    setPeriod(v);
    try {
      window.localStorage.setItem(PERIOD_KEY, v);
    } catch {
      /* per-browser convenience only */
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/recurring")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d === "object") setRecurring(d as RecurringData);
      })
      .catch(() => {
        /* cards self-hide when data is absent */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const shownCurrency = insights?.displayCurrency || currency;
  // The API names the months in English; other languages rebuild the labels
  // from the period's dates in their own words.
  const apiPeriod = insights?.period;
  const shownLabels =
    !english && apiPeriod && isInsightPeriod(apiPeriod.key) && apiPeriod.from && apiPeriod.to
      ? periodLabelsFromRange(apiPeriod.key, apiPeriod.from, apiPeriod.to, {
          monthNames: monthNames("short"),
          monthYear: (month, year) => tp("monthYear", { month, year: String(year) }),
          range: (first, last) => tp("range", { first, last }),
          soFar: (label) => tp("soFar", { label }),
        })
      : null;
  const periodLabel = shownLabels?.label ?? apiPeriod?.label ?? "";
  const previousLabel = shownLabels?.previousLabel ?? apiPeriod?.previousLabel ?? "";

  // GH #505: one grid for all four cards, sized to how many are showing.
  const showAlerts = !!insights && insights.anomalies.length > 0;
  const showRecurring = !!recurring && recurring.count > 0;
  const showMerchants = !!insights && insights.topMerchants.length > 0;
  const showTrends = !!insights && insights.trends.length > 0;
  const cardCount = [showAlerts, showRecurring, showMerchants, showTrends].filter(Boolean).length;

  return (
    <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{t("periodPrefix")}</span>
        <Select value={period ?? DEFAULT_INSIGHT_PERIOD} onValueChange={choosePeriod}>
          <SelectTrigger className="h-8 w-44 text-xs" aria-label={t("periodAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INSIGHT_PERIODS.map((p) => (
              <SelectItem key={p.key} value={p.key}>{t(`periods.${p.key}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
    {cardCount > 0 && (
    <motion.div
      className={insightGridClass(cardCount)}
      variants={containerVariants}
      initial="hidden"
      animate="visible"
    >
      {/* Spending Alerts */}
      {insights && insights.anomalies.length > 0 && (
        <InsightCard
          icon={AlertTriangle}
          iconBg="bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400"
          title={t("alertsTitle")}
          subtitle={t("alertsSubtitle")}
        >
          <div className="space-y-1.5">
            {insights.anomalies.slice(0, 5).map((a, i) => (
              <div
                key={i}
                className="flex items-center justify-between p-2.5 rounded-xl bg-amber-50/50 border border-amber-100/80 dark:bg-amber-950/20 dark:border-amber-900/30"
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-medium"><bdi>{a.category}</bdi></p>
                  <p className="text-[11px] text-muted-foreground">{t("aboveAvg", { pct: formatPercent(a.percentAbove) })}</p>
                </div>
                <div className="text-end shrink-0 ms-2">
                  <p className="text-[13px] font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                    {formatCurrency(a.currentMonth, shownCurrency)}
                  </p>
                  <p className="text-[10px] text-muted-foreground tabular-nums">
                    {t("avg", { amount: formatCurrency(a.average, shownCurrency) })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </InsightCard>
      )}

      {/* Recurring */}
      {recurring && recurring.count > 0 && (
        <InsightCard
          icon={RefreshCw}
          iconBg="bg-cyan-100 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400"
          title={t("recurringTitle", { count: recurring.count })}
          subtitle={t("perMonth", { amount: formatCurrency(recurring.monthlyRecurringTotal, recurring.displayCurrency || currency) })}
        >
          <div className="divide-y divide-border/40">
            {recurring.recurring.slice(0, 8).map((r, i) => (
              <div key={i} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium"><bdi>{r.payee}</bdi></p>
                  <p className="text-[11px] text-muted-foreground">{t("recurringLine", { frequency: isFrequencyKey(r.frequency) ? t(`frequency.${r.frequency}`) : r.frequency, date: ltrIsolate(r.nextDate) })}</p>
                </div>
                <p className={`text-[13px] font-mono font-semibold tabular-nums shrink-0 ms-2 ${r.avgAmount < 0 ? "text-rose-500" : "text-emerald-500"}`}>
                  {formatCurrency(r.avgAmount, r.currency || currency)}
                </p>
              </div>
            ))}
          </div>
        </InsightCard>
      )}

      {/* Top Merchants */}
      {insights && insights.topMerchants.length > 0 && (
        <InsightCard
          icon={Store}
          iconBg="bg-violet-100 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400"
          title={t("merchantsTitle")}
          subtitle={periodLabel ? t("spendingPeriod", { period: periodLabel }) : t("spending")}
        >
          <div className="divide-y divide-border/40">
            {insights.topMerchants.slice(0, 8).map((m, i) => (
              <div key={i} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium"><bdi>{m.payee}</bdi></p>
                  <p className="text-[11px] text-muted-foreground">{t("transactionCount", { count: m.count })}</p>
                </div>
                <p className="text-[13px] font-mono font-semibold text-rose-500 tabular-nums shrink-0 ms-2">
                  {formatCurrency(m.totalSpent, shownCurrency)}
                </p>
              </div>
            ))}
          </div>
        </InsightCard>
      )}

      {/* Category Trends */}
      {insights && insights.trends.length > 0 && (
        <InsightCard
          icon={TrendingUp}
          iconBg="bg-primary/10 text-primary"
          title={t("trendsTitle")}
          subtitle={periodLabel && previousLabel ? t("periodVs", { period: periodLabel, previous: previousLabel }) : t("spendingByCategory")}
        >
          <div className="divide-y divide-border/40">
            {insights.trends.slice(0, 8).map((tr, i) => (
              <div key={i} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-[13px]"><bdi>{tr.category}</bdi></p>
                  {tr.currentTotal != null && tr.previousTotal != null && (
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {t("amountVs", { current: formatCurrency(tr.currentTotal, shownCurrency), previous: formatCurrency(tr.previousTotal, shownCurrency) })}
                    </p>
                  )}
                </div>
                <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full ${
                  tr.trend === "rising"
                    ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400"
                    : tr.trend === "declining"
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                      : "bg-muted text-muted-foreground"
                }`}>
                  {tr.trend === "rising" ? <ArrowUpRight className="h-3 w-3" /> : tr.trend === "declining" ? <ArrowDownRight className="h-3 w-3" /> : null}
                  {tr.changePercent == null ? t("new") : formatPercent(tr.changePercent, { signed: tr.trend === "rising" })}
                </span>
              </div>
            ))}
          </div>
        </InsightCard>
      )}
    </motion.div>
    )}
    </div>
  );
}
