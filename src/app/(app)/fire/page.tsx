"use client";

import { DevModeGuard } from "@/components/dev-mode-guard";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency } from "@/lib/currency";
import { useDisplayCurrency } from "@/components/currency-provider";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer,
  ReferenceLine, Legend,
} from "recharts";
import { Flame, Target, TrendingUp, Calendar, Wallet, Dice5 } from "lucide-react";
import { CHART_COLORS } from "@/lib/chart-colors";
import { useTranslations } from "next-intl";
import { ltrIsolate } from "@/lib/i18n/format-locale";

type FireResult = {
  fireNumber: number;
  yearsToFire: number;
  fireAge: number;
  fireDate: string;
  coastFireNumber: number;
  coastFireAge: number;
  currentInvestments: number;
  monthlySavings: number;
  projections: { age: number; year: number; netWorth: number; fireNumber: number }[];
  sensitivityTable: { returnRate: number; savings: number; yearsToFire: number }[];
};

type MonteCarloResult = {
  percentilePaths: {
    p10: number[];
    p25: number[];
    p50: number[];
    p75: number[];
    p90: number[];
  };
  successProbability: number;
  fireNumber: number;
  years: number[];
  finalValues: {
    p10: number;
    p25: number;
    p50: number;
    p75: number;
    p90: number;
  };
};

function ResultCard({ label, value, icon, color }: { label: string; value: string; icon: React.ReactNode; color?: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${color ?? "bg-gray-100"}`}>
            {icon}
          </div>
          <CardTitle className="text-sm text-muted-foreground">{label}</CardTitle>
        </div>
      </CardHeader>
      <CardContent>
        <p className="text-2xl font-bold font-mono">{value}</p>
      </CardContent>
    </Card>
  );
}

function FirePageContent() {
  const t = useTranslations("fire");
  const { displayCurrency } = useDisplayCurrency();
  const [form, setForm] = useState({
    currentAge: "30",
    targetRetirementAge: "65",
    currentInvestments: "50000",
    monthlySavings: "1500",
    annualReturn: "7",
    inflation: "2",
    annualExpenses: "48000",
    withdrawalRate: "4",
  });
  const [result, setResult] = useState<FireResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [dashboardLoaded, setDashboardLoaded] = useState(false);

  // Monte Carlo state
  const [mcVolatility, setMcVolatility] = useState("15");
  const [mcYears, setMcYears] = useState("30");
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);
  const [mcLoading, setMcLoading] = useState(false);

  // Try to pull defaults from dashboard
  useEffect(() => {
    async function loadDefaults() {
      try {
        const res = await fetch("/api/dashboard");
        if (!res.ok) return;
        const data = await res.json();

        // Sum investment account balances
        const investmentBalance = (data.balances ?? [])
          .filter((b: { accountType: string }) => b.accountType === "I")
          .reduce((s: number, b: { balance: number }) => s + b.balance, 0);

        // Get recent income/expenses
        const incomeExpenses = data.incomeVsExpenses ?? [];
        const recentMonths = incomeExpenses.slice(-6);
        let avgMonthlyIncome = 0;
        let avgMonthlyExpenses = 0;
        const incomeMonths = recentMonths.filter((r: { type: string }) => r.type === "I");
        const expenseMonths = recentMonths.filter((r: { type: string }) => r.type === "E");
        if (incomeMonths.length > 0) {
          avgMonthlyIncome = incomeMonths.reduce((s: number, r: { total: number }) => s + Math.abs(r.total), 0) / incomeMonths.length;
        }
        if (expenseMonths.length > 0) {
          avgMonthlyExpenses = expenseMonths.reduce((s: number, r: { total: number }) => s + Math.abs(r.total), 0) / expenseMonths.length;
        }

        const monthlySavings = avgMonthlyIncome - avgMonthlyExpenses;

        setForm((prev) => ({
          ...prev,
          currentInvestments: investmentBalance > 0 ? String(Math.round(investmentBalance)) : prev.currentInvestments,
          monthlySavings: monthlySavings > 0 ? String(Math.round(monthlySavings)) : prev.monthlySavings,
          annualExpenses: avgMonthlyExpenses > 0 ? String(Math.round(avgMonthlyExpenses * 12)) : prev.annualExpenses,
        }));
        setDashboardLoaded(true);
      } catch {
        // Silently fail — use defaults
      }
    }
    loadDefaults();
  }, []);

  async function calculate() {
    setLoading(true);
    const res = await fetch("/api/fire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentAge: parseInt(form.currentAge),
        targetRetirementAge: parseInt(form.targetRetirementAge),
        currentInvestments: parseFloat(form.currentInvestments),
        monthlySavings: parseFloat(form.monthlySavings),
        annualReturn: parseFloat(form.annualReturn),
        inflation: parseFloat(form.inflation),
        annualExpenses: parseFloat(form.annualExpenses),
        withdrawalRate: parseFloat(form.withdrawalRate),
      }),
    });
    setResult(await res.json());
    setLoading(false);
  }

  async function runMonteCarlo() {
    setMcLoading(true);
    try {
      const res = await fetch("/api/fire/monte-carlo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentInvestments: parseFloat(form.currentInvestments),
          monthlySavings: parseFloat(form.monthlySavings),
          annualReturn: parseFloat(form.annualReturn),
          annualVolatility: parseFloat(mcVolatility),
          inflation: parseFloat(form.inflation),
          yearsToSimulate: parseInt(mcYears),
          withdrawalRate: parseFloat(form.withdrawalRate),
          annualExpenses: parseFloat(form.annualExpenses),
        }),
      });
      setMcResult(await res.json());
    } catch {
      // Silently fail
    }
    setMcLoading(false);
  }

  // Group sensitivity table
  const returnRates = [5, 6, 7, 8, 9];
  const savingsAdj = result
    ? [...new Set(result.sensitivityTable.map((s) => s.savings))].sort((a, b) => a - b)
    : [];

  // Build Monte Carlo fan chart data
  const mcChartData = mcResult
    ? mcResult.years.map((year, i) => ({
        year,
        p10: mcResult.percentilePaths.p10[i],
        p25: mcResult.percentilePaths.p25[i],
        p50: mcResult.percentilePaths.p50[i],
        p75: mcResult.percentilePaths.p75[i],
        p90: mcResult.percentilePaths.p90[i],
      }))
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Flame className="h-6 w-6 text-orange-500" /> {t("title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("subtitle")}
        </p>
        {dashboardLoaded && (
          <p className="text-xs text-emerald-600 mt-1">{t("prefilled")}</p>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Inputs */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base">{t("form.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("form.currentAge")}</Label>
                <Input type="number" value={form.currentAge} onChange={(e) => setForm({ ...form, currentAge: e.target.value })} />
              </div>
              <div>
                <Label>{t("form.targetRetirementAge")}</Label>
                <Input type="number" value={form.targetRetirementAge} onChange={(e) => setForm({ ...form, targetRetirementAge: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>{t("form.currentInvestments")}</Label>
              <Input type="number" value={form.currentInvestments} onChange={(e) => setForm({ ...form, currentInvestments: e.target.value })} />
            </div>
            <div>
              <Label>{t("form.monthlySavings")}</Label>
              <Input type="number" value={form.monthlySavings} onChange={(e) => setForm({ ...form, monthlySavings: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>{t("form.annualReturn")}</Label>
                <Input type="number" step="0.5" value={form.annualReturn} onChange={(e) => setForm({ ...form, annualReturn: e.target.value })} />
              </div>
              <div>
                <Label>{t("form.inflation")}</Label>
                <Input type="number" step="0.5" value={form.inflation} onChange={(e) => setForm({ ...form, inflation: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>{t("form.annualExpenses")}</Label>
              <Input type="number" value={form.annualExpenses} onChange={(e) => setForm({ ...form, annualExpenses: e.target.value })} />
            </div>
            <div>
              <Label>{t("form.withdrawalRate")}</Label>
              <Input type="number" step="0.25" value={form.withdrawalRate} onChange={(e) => setForm({ ...form, withdrawalRate: e.target.value })} />
            </div>
            <Button onClick={calculate} disabled={loading} className="w-full">
              <Flame className="h-4 w-4 me-1" /> {loading ? t("form.calculating") : t("form.calculate")}
            </Button>
          </CardContent>
        </Card>

        {/* Results */}
        <div className="lg:col-span-2 space-y-4">
          {result && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <ResultCard
                  label={t("results.fireNumber")}
                  value={formatCurrency(result.fireNumber, displayCurrency)}
                  icon={<Target className="h-5 w-5 text-orange-600 dark:text-orange-400" />}
                  color="bg-orange-100 dark:bg-orange-950/60"
                />
                <ResultCard
                  label={t("results.yearsToFire")}
                  value={t("results.yearsValue", { count: result.yearsToFire })}
                  icon={<Calendar className="h-5 w-5 text-primary" />}
                  color="bg-primary/10"
                />
                <ResultCard
                  label={t("results.fireAge")}
                  value={t("results.ageValue", { age: String(result.fireAge) })}
                  icon={<Flame className="h-5 w-5 text-rose-600 dark:text-rose-400" />}
                  color="bg-rose-100 dark:bg-rose-950/60"
                />
                <ResultCard
                  label={t("results.fireDate")}
                  value={ltrIsolate(result.fireDate)}
                  icon={<Calendar className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />}
                  color="bg-cyan-100 dark:bg-cyan-950/60"
                />
                <ResultCard
                  label={t("results.coastFireNumber")}
                  value={formatCurrency(result.coastFireNumber, displayCurrency)}
                  icon={<Wallet className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
                  color="bg-emerald-100 dark:bg-emerald-950/60"
                />
                <ResultCard
                  label={t("results.coastFireAge")}
                  value={t("results.ageValue", { age: String(result.coastFireAge) })}
                  icon={<TrendingUp className="h-5 w-5 text-violet-600 dark:text-violet-400" />}
                  color="bg-violet-100 dark:bg-violet-950/60"
                />
              </div>

              {/* Coast FIRE explanation */}
              <Card className="bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900/50">
                <CardContent className="py-3">
                  <p className="text-sm text-emerald-700 dark:text-emerald-300">
                    {t.rich("results.coastExplanation", {
                      strong: (chunks) => <strong>{chunks}</strong>,
                      amount: formatCurrency(result.coastFireNumber, displayCurrency),
                      targetAge: String(parseInt(form.targetRetirementAge)),
                      coastAge: String(result.coastFireAge),
                    })}
                  </p>
                </CardContent>
              </Card>

              {/* Net Worth Projection Chart */}
              <Card>
                <CardHeader><CardTitle className="text-sm">{t("chart.title")}</CardTitle></CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={350}>
                    <AreaChart data={result.projections}>
                      <XAxis dataKey="age" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}`} />
                      <YAxis fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                      <Tooltip
                        formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                        labelFormatter={(label) => t("results.ageValue", { age: String(label) })}
                      />
                      <Legend />
                      <ReferenceLine
                        y={result.fireNumber}
                        stroke="#f97316"
                        strokeWidth={2}
                        strokeDasharray="8 4"
                        label={{ value: t("chart.fireLine", { amount: formatCurrency(result.fireNumber, displayCurrency) }), position: "insideTopRight", fill: "#f97316", fontSize: 12 }}
                      />
                      {result.fireAge <= parseInt(form.targetRetirementAge) + 10 && (
                        <ReferenceLine
                          x={result.fireAge}
                          stroke="#10b981"
                          strokeWidth={1}
                          strokeDasharray="4 4"
                          label={{ value: t("chart.fireAgeLine", { age: String(result.fireAge) }), position: "top", fill: "#10b981", fontSize: 11 }}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="netWorth"
                        stroke="#6366f1"
                        fill="#6366f1"
                        fillOpacity={0.15}
                        strokeWidth={2}
                        name={t("chart.netWorthSeries")}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              {/* Monte Carlo Analysis */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Dice5 className="h-5 w-5 text-violet-500" />
                      <CardTitle className="text-sm">{t("monteCarlo.title")}</CardTitle>
                    </div>
                    {mcResult && (
                      <Badge
                        variant="outline"
                        className={`text-sm font-mono ${
                          mcResult.successProbability >= 80
                            ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                            : mcResult.successProbability >= 50
                            ? "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                            : "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                        }`}
                      >
                        {t("monteCarlo.success", { pct: ltrIsolate(`${mcResult.successProbability}%`) })}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("monteCarlo.description")}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Monte Carlo parameters */}
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">{t("monteCarlo.volatility")}</Label>
                      <Input
                        type="number"
                        step="1"
                        min="5"
                        max="40"
                        value={mcVolatility}
                        onChange={(e) => setMcVolatility(e.target.value)}
                        className="w-24 h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("monteCarlo.yearsToSimulate")}</Label>
                      <Input
                        type="number"
                        step="5"
                        min="10"
                        max="60"
                        value={mcYears}
                        onChange={(e) => setMcYears(e.target.value)}
                        className="w-24 h-8 text-sm"
                      />
                    </div>
                    <Button
                      onClick={runMonteCarlo}
                      disabled={mcLoading}
                      variant="outline"
                      size="sm"
                      className="h-8"
                    >
                      <Dice5 className="h-3.5 w-3.5 me-1" />
                      {mcLoading ? t("monteCarlo.running") : t("monteCarlo.run")}
                    </Button>
                  </div>

                  {mcResult && (
                    <>
                      {/* Fan chart with percentile bands */}
                      <ResponsiveContainer width="100%" height={320}>
                        <AreaChart data={mcChartData}>
                          <XAxis
                            dataKey="year"
                            fontSize={10}
                            tickLine={false}
                            axisLine={false}
                            tickFormatter={(v) => t("monteCarlo.yearTick", { year: String(v) })}
                          />
                          <YAxis
                            fontSize={10}
                            tickLine={false}
                            axisLine={false}
                            tickFormatter={(v) => {
                              if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
                              return `$${(v / 1000).toFixed(0)}k`;
                            }}
                          />
                          <Tooltip
                            formatter={(v) => formatCurrency(Number(v), displayCurrency)}
                            labelFormatter={(label) => t("monteCarlo.yearLabel", { year: String(label) })}
                          />
                          <Legend />
                          <ReferenceLine
                            y={mcResult.fireNumber}
                            stroke="#f97316"
                            strokeWidth={2}
                            strokeDasharray="8 4"
                            label={{ value: t("monteCarlo.fireTarget"), position: "insideTopRight", fill: "#f97316", fontSize: 11 }}
                          />
                          {/* p10-p90 band (lightest) */}
                          <Area
                            type="monotone"
                            dataKey="p90"
                            stroke="none"
                            fill="#6366f1"
                            fillOpacity={0.08}
                            name={t("monteCarlo.p90Series")}
                            stackId="band"
                          />
                          <Area
                            type="monotone"
                            dataKey="p10"
                            stroke="none"
                            fill="transparent"
                            name={t("monteCarlo.p10Series")}
                          />
                          {/* p25-p75 band (medium) */}
                          <Area
                            type="monotone"
                            dataKey="p75"
                            stroke="none"
                            fill="#6366f1"
                            fillOpacity={0.15}
                            name={t("monteCarlo.p75Series")}
                          />
                          <Area
                            type="monotone"
                            dataKey="p25"
                            stroke="none"
                            fill="#6366f1"
                            fillOpacity={0.08}
                            name={t("monteCarlo.p25Series")}
                          />
                          {/* Median line */}
                          <Area
                            type="monotone"
                            dataKey="p50"
                            stroke="#6366f1"
                            strokeWidth={2.5}
                            fill="#6366f1"
                            fillOpacity={0.05}
                            name={t("monteCarlo.medianSeries")}
                          />
                        </AreaChart>
                      </ResponsiveContainer>

                      {/* Final value percentiles */}
                      <div className="grid grid-cols-5 gap-2 text-center">
                        {([
                          { label: t("monteCarlo.worstCase"), value: mcResult.finalValues.p10, color: "text-rose-600 dark:text-rose-400" },
                          { label: t("monteCarlo.p25"), value: mcResult.finalValues.p25, color: "text-amber-600 dark:text-amber-400" },
                          { label: t("monteCarlo.median"), value: mcResult.finalValues.p50, color: "text-primary" },
                          { label: t("monteCarlo.p75"), value: mcResult.finalValues.p75, color: "text-emerald-600 dark:text-emerald-400" },
                          { label: t("monteCarlo.bestCase"), value: mcResult.finalValues.p90, color: "text-emerald-700 dark:text-emerald-300" },
                        ]).map((item) => (
                          <div key={item.label} className="space-y-1">
                            <p className="text-xs text-muted-foreground">{item.label}</p>
                            <p className={`text-sm font-mono font-bold ${item.color}`}>
                              {item.value >= 1_000_000
                                ? ltrIsolate(`$${(item.value / 1_000_000).toFixed(1)}M`)
                                : formatCurrency(item.value, displayCurrency)}
                            </p>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {!mcResult && !mcLoading && (
                    <div className="text-center py-8 text-muted-foreground">
                      <Dice5 className="h-8 w-8 mx-auto mb-2 opacity-30" />
                      <p className="text-sm">{t("monteCarlo.emptyTitle")}</p>
                      <p className="text-xs mt-1">{t("monteCarlo.emptyHint")}</p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Sensitivity Table */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">{t("sensitivity.title")}</CardTitle>
                  <p className="text-xs text-muted-foreground">{t("sensitivity.description")}</p>
                </CardHeader>
                <CardContent>
                  <div className="overflow-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="font-bold">{t("sensitivity.returnRate")}</TableHead>
                          {savingsAdj.map((s) => (
                            <TableHead key={s} className="text-center font-mono text-xs">
                              {t("sensitivity.perMonth", { amount: formatCurrency(s, displayCurrency) })}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {returnRates.map((rr) => (
                          <TableRow key={rr}>
                            <TableCell className="font-bold">{ltrIsolate(`${rr}%`)}</TableCell>
                            {savingsAdj.map((s) => {
                              const entry = result.sensitivityTable.find(
                                (e) => e.returnRate === rr && e.savings === s
                              );
                              const years = entry?.yearsToFire ?? -1;
                              const isCurrentScenario =
                                rr === parseFloat(form.annualReturn) &&
                                s === parseFloat(form.monthlySavings);
                              return (
                                <TableCell
                                  key={s}
                                  className={`text-center font-mono ${
                                    isCurrentScenario
                                      ? "bg-primary/10 font-bold text-primary"
                                      : years === -1
                                      ? "text-muted-foreground"
                                      : years <= result.yearsToFire
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-amber-600 dark:text-amber-400"
                                  }`}
                                >
                                  {years === -1 ? ltrIsolate(t("sensitivity.fiftyPlus")) : t("sensitivity.yearsShort", { count: years })}
                                </TableCell>
                              );
                            })}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
          {!result && (
            <Card className="flex items-center justify-center h-96">
              <div className="text-center">
                <Flame className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-muted-foreground">{t("empty.title")}</p>
                <p className="text-xs text-muted-foreground mt-1">{t("empty.hint")}</p>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

export default function FirePage() { return <DevModeGuard><FirePageContent /></DevModeGuard>; }
