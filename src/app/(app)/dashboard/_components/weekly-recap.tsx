"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { useDisplayCurrency } from "@/components/currency-provider";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { Calendar, ChevronDown, ChevronUp, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import type { WeeklyRecapData } from "./types";
import { CspSafeBar } from "@/components/csp-safe-bar";
import { useTranslations } from "next-intl";
import { ltrIsolate } from "@/lib/i18n/format-locale";

const itemVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.4, ease: "easeOut" as const } },
};

export function WeeklyRecap() {
  const t = useTranslations("dashboard.weeklyRecap");
  // [lib/weekly-recap.ts](../../../../lib/weekly-recap.ts) already converts every
  // figure to the user's display currency (FINLYNQ-123) — this card was just
  // LABELLING them "CAD" unconditionally, so a EUR/USD user read correct numbers
  // under a C$ symbol. The provider holds the same value the server resolved.
  const { displayCurrency } = useDisplayCurrency();
  const [recap, setRecap] = useState<WeeklyRecapData | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/recap")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        if (d && typeof d === "object" && d.spending) setRecap(d as WeeklyRecapData);
      })
      .catch(() => {
        /* widget self-hides on failure */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!recap) return null;

  const spendingUp = recap.spending.changePercent > 0;

  const chartData = recap.spending.topCategories.map((cat) => ({
    name: cat.name.length > 12 ? cat.name.slice(0, 12) + "..." : cat.name,
    amount: cat.total,
  }));

  return (
    <motion.div variants={itemVariants}>
      <Card className="card-hover relative overflow-hidden">
        <div className="absolute -top-16 -end-16 w-40 h-40 rounded-full bg-primary/5 blur-3xl pointer-events-none" />

        <CardHeader className="pb-2 px-5 pt-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Calendar className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-sm font-semibold">{t("title")}</CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  {t("range", { start: ltrIsolate(recap.weekStart), end: ltrIsolate(recap.weekEnd) })}
                </p>
              </div>
            </div>
            <button
              onClick={() => setExpanded(!expanded)}
              aria-label={expanded ? t("collapse") : t("expand")}
              aria-expanded={expanded}
              className="p-1.5 rounded-lg hover:bg-muted/50 transition-colors"
            >
              {expanded ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
          </div>
        </CardHeader>

        <CardContent className="px-5">
          {/* Summary: Spent / Income / Net Flow. Each figure stays on one line at
              its own width; when the three don't fit side by side (a long symbol
              like HK$ in the mono numerals on a third-width card), the next one
              wraps to a new row. Fixed thirds made them overlap and cut off. */}
          <div className="flex flex-wrap gap-x-5 gap-y-3 mb-4">
            <div className="grow">
              <p className="text-[11px] text-muted-foreground mb-0.5">{t("spent")}</p>
              <p className="text-lg font-bold tracking-tight tabular-nums whitespace-nowrap">
                {formatCurrency(recap.spending.total, displayCurrency)}
              </p>
              <span className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${spendingUp ? "text-rose-500" : "text-emerald-500"}`}>
                {spendingUp ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                {formatPercent(Math.abs(recap.spending.changePercent))}
              </span>
            </div>
            <div className="grow">
              <p className="text-[11px] text-muted-foreground mb-0.5">{t("income")}</p>
              <p className="text-lg font-bold tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                {formatCurrency(recap.income.total, displayCurrency)}
              </p>
            </div>
            <div className="grow">
              <p className="text-[11px] text-muted-foreground mb-0.5">{t("netFlow")}</p>
              <p className={`text-lg font-bold tracking-tight tabular-nums whitespace-nowrap ${recap.netCashFlow >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                {formatCurrency(recap.netCashFlow, displayCurrency)}
              </p>
            </div>
          </div>

          {/* Top categories bar chart */}
          {chartData.length > 0 && (
            <div>
              <p className="text-[11px] font-medium text-muted-foreground mb-2">{t("topCategories")}</p>
              <ResponsiveContainer width="100%" height={110} minWidth={0}>
                <BarChart data={chartData} layout="vertical" barSize={12}>
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={85}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <Tooltip
                    formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                    contentStyle={{
                      background: "var(--color-card)",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="amount" fill="var(--color-primary)" radius={[0, 6, 6, 0]} name={t("spent")} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Expanded details */}
          <AnimatePresence>
            {expanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.3 }}
                className="overflow-hidden"
              >
                <div className="border-t mt-3 pt-3 space-y-4">
                  {/* Budget status */}
                  {recap.budgetStatus.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-muted-foreground mb-2">{t("budgetStatus")}</p>
                      <div className="space-y-2.5">
                        {recap.budgetStatus.slice(0, 5).map((b) => (
                          <div key={b.category}>
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span><bdi>{b.category}</bdi></span>
                              <span className={`font-semibold tabular-nums ${b.pctUsed > 100 ? "text-rose-500" : b.pctUsed > 80 ? "text-amber-500" : "text-muted-foreground"}`}>
                                {formatPercent(b.pctUsed)}
                              </span>
                            </div>
                            <CspSafeBar
                              percent={Math.min(100, b.pctUsed)}
                              className="bg-muted/60 h-1.5"
                              fillClassName={
                                b.pctUsed > 100
                                  ? "bg-rose-500"
                                  : b.pctUsed > 80
                                    ? "bg-amber-500"
                                    : "bg-primary"
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Notable transactions */}
                  {recap.notableTransactions.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-muted-foreground mb-2">{t("largestExpenses")}</p>
                      <div className="space-y-0.5">
                        {recap.notableTransactions.map((tx, i) => (
                          <div key={i} className="flex items-center justify-between text-[12px] py-1.5 px-2 rounded-lg hover:bg-muted/30 transition-colors">
                            <div className="min-w-0">
                              <span className="font-medium"><bdi>{tx.payee || tx.category}</bdi></span>
                              <span className="text-muted-foreground ms-2 text-[11px]">{ltrIsolate(tx.date)}</span>
                            </div>
                            <span className="font-mono font-semibold text-rose-500 tabular-nums shrink-0 ms-2">
                              {formatCurrency(tx.amount, displayCurrency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Upcoming bills */}
                  {recap.upcomingBills.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-muted-foreground mb-2">{t("upcomingBills")}</p>
                      <div className="space-y-0.5">
                        {recap.upcomingBills.map((b, i) => (
                          <div key={i} className="flex items-center justify-between text-[12px] py-1.5 px-2 rounded-lg hover:bg-muted/30 transition-colors">
                            <div className="min-w-0">
                              <span className="font-medium"><bdi>{b.name}</bdi></span>
                              <span className="text-muted-foreground ms-2 text-[11px]">{ltrIsolate(b.date)}</span>
                            </div>
                            <span className="font-mono font-semibold tabular-nums shrink-0 ms-2">
                              {formatCurrency(b.amount, displayCurrency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Net worth change */}
                  <div className="flex items-center justify-between text-[12px] border-t pt-2.5">
                    <span className="text-muted-foreground">{t("netWorthChange")}</span>
                    <span className={`font-semibold tabular-nums ${recap.netWorthChange >= 0 ? "text-emerald-500" : "text-rose-500"}`}>
                      {recap.netWorthChange >= 0 ? "+" : ""}{formatCurrency(recap.netWorthChange, displayCurrency)}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </CardContent>
      </Card>
    </motion.div>
  );
}
