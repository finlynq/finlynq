"use client";

import { DevModeGuard } from "@/components/dev-mode-guard";

import { useEffect, useState, useCallback } from "react";
import { useTranslations } from "next-intl";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatPercent } from "@/lib/currency";
import { useDisplayCurrency } from "@/components/currency-provider";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  AreaChart, Area, Legend,
} from "recharts";
import { Home, PiggyBank, CreditCard, TrendingUp, Calculator } from "lucide-react";

// --- Types ---
type HomePurchaseResult = {
  downPayment: number; principal: number; monthlyPayment: number;
  totalInterest: number; totalPayments: number; monthlyCashFlow: number;
  monthlyPropertyTax: number; monthlyMaintenance: number;
  balanceOverTime: { year: number; balance: number; equity: number }[];
};

type ExtraSavingsResult = {
  futureValue: number; totalContributions: number; totalGrowth: number;
  projections: { year: number; contributions: number; growth: number; total: number }[];
};

type DebtPayoffResult = {
  avalanche: { strategy: string; totalInterest: number; totalMonths: number; order: { name: string; paidOffMonth: number }[] };
  snowball: { strategy: string; totalInterest: number; totalMonths: number; order: { name: string; paidOffMonth: number }[] };
  avalancheTimeline: { month: number; totalDebt: number }[];
  snowballTimeline: { month: number; totalDebt: number }[];
};

type IncomeChangeResult = {
  current: { annualIncome: number; annualTax: number; monthlyNet: number; monthlySavings: number; savingsRate: number };
  new: { annualIncome: number; annualTax: number; monthlyNet: number; monthlySavings: number; savingsRate: number };
  difference: { annualIncome: number; annualTax: number; monthlyNet: number; monthlySavings: number };
};

type Loan = {
  id: number; name: string; principal: number; annualRate: number;
  termMonths: number; remainingBalance: number; monthlyPayment: number;
};

// --- Helper ---
function ResultCard({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-xl font-bold font-mono mt-1 ${color ?? ""}`}>{value}</p>
    </div>
  );
}

// ===== HOME PURCHASE TAB =====
function HomePurchaseTab() {
  const t = useTranslations("scenarios");
  const { displayCurrency } = useDisplayCurrency();
  const [form, setForm] = useState({
    purchasePrice: "500000", downPaymentPct: "20", interestRate: "5.5",
    amortizationYears: "25", propertyTaxYear: "4000", maintenanceYear: "3000",
  });
  const [result, setResult] = useState<HomePurchaseResult | null>(null);
  const [loading, setLoading] = useState(false);

  async function calculate() {
    setLoading(true);
    const res = await fetch("/api/scenarios", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "home-purchase",
        purchasePrice: parseFloat(form.purchasePrice),
        downPaymentPct: parseFloat(form.downPaymentPct),
        interestRate: parseFloat(form.interestRate),
        amortizationYears: parseInt(form.amortizationYears),
        propertyTaxYear: parseFloat(form.propertyTaxYear),
        maintenanceYear: parseFloat(form.maintenanceYear),
      }),
    });
    setResult(await res.json());
    setLoading(false);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Home className="h-5 w-5 text-indigo-500" /> {t("home.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>{t("home.purchasePrice", { currency: displayCurrency })}</Label><Input type="number" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} /></div>
            <div><Label>{t("home.downPaymentPct")}</Label><Input type="number" value={form.downPaymentPct} onChange={(e) => setForm({ ...form, downPaymentPct: e.target.value })} /></div>
            <div><Label>{t("home.interestRate")}</Label><Input type="number" step="0.1" value={form.interestRate} onChange={(e) => setForm({ ...form, interestRate: e.target.value })} /></div>
            <div><Label>{t("home.amortization")}</Label><Input type="number" value={form.amortizationYears} onChange={(e) => setForm({ ...form, amortizationYears: e.target.value })} /></div>
            <div><Label>{t("home.propertyTax", { currency: displayCurrency })}</Label><Input type="number" value={form.propertyTaxYear} onChange={(e) => setForm({ ...form, propertyTaxYear: e.target.value })} /></div>
            <div><Label>{t("home.maintenance", { currency: displayCurrency })}</Label><Input type="number" value={form.maintenanceYear} onChange={(e) => setForm({ ...form, maintenanceYear: e.target.value })} /></div>
          </div>
          <Button onClick={calculate} disabled={loading} className="w-full">
            <Calculator className="h-4 w-4 me-1" /> {loading ? t("calculating") : t("calculate")}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {result && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <ResultCard label={t("home.monthlyMortgage")} value={formatCurrency(result.monthlyPayment, displayCurrency)} color="text-indigo-600" />
              <ResultCard label={t("home.totalMonthlyCost")} value={formatCurrency(result.monthlyCashFlow, displayCurrency)} color="text-rose-600" />
              <ResultCard label={t("home.downPayment")} value={formatCurrency(result.downPayment, displayCurrency)} />
              <ResultCard label={t("home.totalInterest")} value={formatCurrency(result.totalInterest, displayCurrency)} color="text-amber-600" />
            </div>
            <Card>
              <CardHeader><CardTitle className="text-sm">{t("home.balanceOverTime")}</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={result.balanceOverTime}>
                    <XAxis dataKey="year" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => t("yearTick", { n: String(v) })} />
                    <YAxis fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                    <Tooltip formatter={(v) => formatCurrency(Number(v), displayCurrency)} />
                    <Legend />
                    <Line type="monotone" dataKey="balance" stroke="#6366f1" strokeWidth={2} dot={false} name={t("home.remainingBalance")} />
                    <Line type="monotone" dataKey="equity" stroke="#10b981" strokeWidth={2} dot={false} name={t("home.equity")} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <div className="grid grid-cols-3 gap-3">
              <ResultCard label={t("home.monthlyPropertyTax")} value={formatCurrency(result.monthlyPropertyTax, displayCurrency)} />
              <ResultCard label={t("home.monthlyMaintenance")} value={formatCurrency(result.monthlyMaintenance, displayCurrency)} />
              <ResultCard label={t("home.totalPayments")} value={formatCurrency(result.totalPayments, displayCurrency)} />
            </div>
          </>
        )}
        {!result && (
          <Card className="flex items-center justify-center h-64">
            <p className="text-muted-foreground">{t("home.empty")}</p>
          </Card>
        )}
      </div>
    </div>
  );
}

// ===== EXTRA SAVINGS TAB =====
function ExtraSavingsTab() {
  const t = useTranslations("scenarios");
  const { displayCurrency } = useDisplayCurrency();
  const [form, setForm] = useState({ monthlySavings: "500", returnRate: "7", years: "20" });
  const [result, setResult] = useState<ExtraSavingsResult | null>(null);
  const [loading, setLoading] = useState(false);

  async function calculate() {
    setLoading(true);
    const res = await fetch("/api/scenarios", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "extra-savings",
        monthlySavings: parseFloat(form.monthlySavings),
        returnRate: parseFloat(form.returnRate),
        years: parseInt(form.years),
      }),
    });
    setResult(await res.json());
    setLoading(false);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PiggyBank className="h-5 w-5 text-emerald-500" /> {t("savings.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div><Label>{t("savings.monthlySavings", { currency: displayCurrency })}</Label><Input type="number" value={form.monthlySavings} onChange={(e) => setForm({ ...form, monthlySavings: e.target.value })} /></div>
          <div><Label>{t("savings.returnRate")}</Label><Input type="number" step="0.5" value={form.returnRate} onChange={(e) => setForm({ ...form, returnRate: e.target.value })} /></div>
          <div><Label>{t("savings.years")}</Label><Input type="number" value={form.years} onChange={(e) => setForm({ ...form, years: e.target.value })} /></div>
          <Button onClick={calculate} disabled={loading} className="w-full">
            <Calculator className="h-4 w-4 me-1" /> {loading ? t("calculating") : t("calculate")}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {result && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <ResultCard label={t("savings.futureValue")} value={formatCurrency(result.futureValue, displayCurrency)} color="text-emerald-600" />
              <ResultCard label={t("savings.totalContributed")} value={formatCurrency(result.totalContributions, displayCurrency)} />
              <ResultCard label={t("savings.investmentGrowth")} value={formatCurrency(result.totalGrowth, displayCurrency)} color="text-indigo-600" />
            </div>
            <Card>
              <CardHeader><CardTitle className="text-sm">{t("savings.growthOverTime")}</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={300}>
                  <AreaChart data={result.projections}>
                    <XAxis dataKey="year" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => t("yearTick", { n: String(v) })} />
                    <YAxis fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                    <Tooltip formatter={(v) => formatCurrency(Number(v), displayCurrency)} />
                    <Legend />
                    <Area type="monotone" dataKey="contributions" stackId="1" stroke="#6366f1" fill="#6366f1" fillOpacity={0.3} name={t("savings.contributions")} />
                    <Area type="monotone" dataKey="growth" stackId="1" stroke="#10b981" fill="#10b981" fillOpacity={0.3} name={t("savings.investmentGrowth")} />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </>
        )}
        {!result && (
          <Card className="flex items-center justify-center h-64">
            <p className="text-muted-foreground">{t("savings.empty")}</p>
          </Card>
        )}
      </div>
    </div>
  );
}

// ===== DEBT PAYOFF TAB =====
function DebtPayoffTab() {
  const t = useTranslations("scenarios");
  const { displayCurrency } = useDisplayCurrency();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [extraBudget, setExtraBudget] = useState("200");
  const [result, setResult] = useState<DebtPayoffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loansLoading, setLoansLoading] = useState(true);

  useEffect(() => {
    fetch("/api/loans")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setLoans(data);
        setLoansLoading(false);
      })
      .catch(() => setLoansLoading(false));
  }, []);

  async function calculate() {
    if (loans.length === 0) return;
    setLoading(true);
    const debts = loans.map((l) => ({
      id: l.id,
      name: l.name,
      balance: l.remainingBalance,
      rate: l.annualRate,
      minPayment: l.monthlyPayment,
    }));
    const res = await fetch("/api/scenarios", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "debt-payoff", debts, extraBudget: parseFloat(extraBudget) || 0 }),
    });
    setResult(await res.json());
    setLoading(false);
  }

  // Merge timelines for chart
  const chartData = result ? (() => {
    const maxMonth = Math.max(
      result.avalancheTimeline[result.avalancheTimeline.length - 1]?.month ?? 0,
      result.snowballTimeline[result.snowballTimeline.length - 1]?.month ?? 0,
    );
    const avMap = new Map(result.avalancheTimeline.map((r) => [r.month, r.totalDebt]));
    const snMap = new Map(result.snowballTimeline.map((r) => [r.month, r.totalDebt]));
    const step = Math.max(1, Math.floor(maxMonth / 60));
    const data: { month: number; avalanche: number; snowball: number }[] = [];
    for (let m = 0; m <= maxMonth; m += step) {
      data.push({
        month: m,
        avalanche: avMap.get(m) ?? (avMap.get(m - 1) ?? 0),
        snowball: snMap.get(m) ?? (snMap.get(m - 1) ?? 0),
      });
    }
    return data;
  })() : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-rose-500" /> {t("debt.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {loansLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-10 bg-muted animate-pulse rounded" />
              ))}
            </div>
          ) : loans.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("debt.noLoans")}</p>
          ) : (
            <>
              <div className="max-h-64 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("debt.name")}</TableHead>
                      <TableHead>{t("debt.balance")}</TableHead>
                      <TableHead>{t("debt.rate")}</TableHead>
                      <TableHead>{t("debt.minPayment")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loans.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="font-medium"><bdi>{l.name}</bdi></TableCell>
                        <TableCell className="font-mono">{formatCurrency(l.remainingBalance, displayCurrency)}</TableCell>
                        <TableCell>{formatPercent(l.annualRate)}</TableCell>
                        <TableCell className="font-mono">{formatCurrency(l.monthlyPayment, displayCurrency)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div>
                <Label>{t("debt.extraBudget", { currency: displayCurrency })}</Label>
                <Input type="number" value={extraBudget} onChange={(e) => setExtraBudget(e.target.value)} />
              </div>
              <Button onClick={calculate} disabled={loading} className="w-full">
                <Calculator className="h-4 w-4 me-1" /> {loading ? t("calculating") : t("debt.compare")}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        {result && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Card className="border-s-4 border-s-indigo-500">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    {t("debt.avalanche")} <Badge variant="secondary" className="bg-indigo-100 text-indigo-700">{t("debt.highestRateFirst")}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div><p className="text-xs text-muted-foreground">{t("debt.totalInterest")}</p><p className="font-mono font-bold text-rose-600">{formatCurrency(result.avalanche.totalInterest, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("debt.monthsToDebtFree")}</p><p className="font-mono font-bold">{result.avalanche.totalMonths}</p></div>
                  <div className="pt-2 border-t">
                    <p className="text-xs text-muted-foreground mb-1">{t("debt.payoffOrder")}</p>
                    {result.avalanche.order.map((o, i) => (
                      <p key={i} className="text-xs font-mono">{i + 1}. <bdi>{o.name}</bdi> <span className="text-muted-foreground">{t("debt.paidOffMonth", { n: String(o.paidOffMonth) })}</span></p>
                    ))}
                  </div>
                </CardContent>
              </Card>
              <Card className="border-s-4 border-s-amber-500">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    {t("debt.snowball")} <Badge variant="secondary" className="bg-amber-100 text-amber-700">{t("debt.lowestBalanceFirst")}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div><p className="text-xs text-muted-foreground">{t("debt.totalInterest")}</p><p className="font-mono font-bold text-rose-600">{formatCurrency(result.snowball.totalInterest, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("debt.monthsToDebtFree")}</p><p className="font-mono font-bold">{result.snowball.totalMonths}</p></div>
                  <div className="pt-2 border-t">
                    <p className="text-xs text-muted-foreground mb-1">{t("debt.payoffOrder")}</p>
                    {result.snowball.order.map((o, i) => (
                      <p key={i} className="text-xs font-mono">{i + 1}. <bdi>{o.name}</bdi> <span className="text-muted-foreground">{t("debt.paidOffMonth", { n: String(o.paidOffMonth) })}</span></p>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>

            {result.avalanche.totalInterest !== result.snowball.totalInterest && (
              <Card className="bg-emerald-50 border-emerald-200">
                <CardContent className="py-3">
                  <p className="text-sm text-emerald-700">
                    {result.avalanche.totalInterest < result.snowball.totalInterest
                      ? t("debt.avalancheSaves", { amount: formatCurrency(result.snowball.totalInterest - result.avalanche.totalInterest, displayCurrency), months: String(result.snowball.totalMonths - result.avalanche.totalMonths) })
                      : t("debt.snowballSaves", { amount: formatCurrency(result.avalanche.totalInterest - result.snowball.totalInterest, displayCurrency) })}
                  </p>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader><CardTitle className="text-sm">{t("debt.totalDebtOverTime")}</CardTitle></CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={chartData}>
                    <XAxis dataKey="month" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => t("monthTick", { n: String(v) })} />
                    <YAxis fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                    <Tooltip formatter={(v) => formatCurrency(Number(v), displayCurrency)} />
                    <Legend />
                    <Line type="monotone" dataKey="avalanche" stroke="#6366f1" strokeWidth={2} dot={false} name={t("debt.avalanche")} />
                    <Line type="monotone" dataKey="snowball" stroke="#f59e0b" strokeWidth={2} dot={false} name={t("debt.snowball")} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </>
        )}
        {!result && loans.length > 0 && (
          <Card className="flex items-center justify-center h-64">
            <p className="text-muted-foreground">{t("debt.empty")}</p>
          </Card>
        )}
      </div>
    </div>
  );
}

// ===== INCOME CHANGE TAB =====
function IncomeChangeTab() {
  const t = useTranslations("scenarios");
  const { displayCurrency } = useDisplayCurrency();
  const [form, setForm] = useState({ currentIncome: "70000", newIncome: "85000", currentSavingsRate: "20" });
  const [result, setResult] = useState<IncomeChangeResult | null>(null);
  const [loading, setLoading] = useState(false);

  async function calculate() {
    setLoading(true);
    const res = await fetch("/api/scenarios", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "income-change",
        currentIncome: parseFloat(form.currentIncome),
        newIncome: parseFloat(form.newIncome),
        currentSavingsRate: parseFloat(form.currentSavingsRate),
      }),
    });
    setResult(await res.json());
    setLoading(false);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-cyan-500" /> {t("income.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div><Label>{t("income.currentIncome", { currency: displayCurrency })}</Label><Input type="number" value={form.currentIncome} onChange={(e) => setForm({ ...form, currentIncome: e.target.value })} /></div>
          <div><Label>{t("income.newIncome", { currency: displayCurrency })}</Label><Input type="number" value={form.newIncome} onChange={(e) => setForm({ ...form, newIncome: e.target.value })} /></div>
          <div><Label>{t("income.savingsRate")}</Label><Input type="number" value={form.currentSavingsRate} onChange={(e) => setForm({ ...form, currentSavingsRate: e.target.value })} /></div>
          <Button onClick={calculate} disabled={loading} className="w-full">
            <Calculator className="h-4 w-4 me-1" /> {loading ? t("calculating") : t("income.calculate")}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {result && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Card className="border-t-4 border-t-gray-300">
                <CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">{t("income.current")}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <div><p className="text-xs text-muted-foreground">{t("income.annualIncome")}</p><p className="font-mono font-bold">{formatCurrency(result.current.annualIncome, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.takeHome")}</p><p className="font-mono">{formatCurrency(result.current.monthlyNet, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.monthlySavings")}</p><p className="font-mono">{formatCurrency(result.current.monthlySavings, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.savingsRateLabel")}</p><p className="font-mono">{formatPercent(result.current.savingsRate)}</p></div>
                </CardContent>
              </Card>
              <Card className="border-t-4 border-t-emerald-500">
                <CardHeader className="pb-2"><CardTitle className="text-sm text-emerald-600">{t("income.new")}</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <div><p className="text-xs text-muted-foreground">{t("income.annualIncome")}</p><p className="font-mono font-bold">{formatCurrency(result.new.annualIncome, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.takeHome")}</p><p className="font-mono">{formatCurrency(result.new.monthlyNet, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.monthlySavings")}</p><p className="font-mono">{formatCurrency(result.new.monthlySavings, displayCurrency)}</p></div>
                  <div><p className="text-xs text-muted-foreground">{t("income.savingsRateLabel")}</p><p className="font-mono">{formatPercent(result.new.savingsRate)}</p></div>
                </CardContent>
              </Card>
            </div>

            <Card className="bg-cyan-50 border-cyan-200">
              <CardHeader className="pb-2"><CardTitle className="text-sm">{t("income.impact")}</CardTitle></CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground">{t("income.extraTakeHome")}</p>
                    <p className="font-mono font-bold text-emerald-600">{ltrIsolate(`+${formatCurrency(result.difference.monthlyNet, displayCurrency)}`)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("income.extraSavings")}</p>
                    <p className="font-mono font-bold text-emerald-600">{ltrIsolate(`+${formatCurrency(result.difference.monthlySavings, displayCurrency)}`)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("income.additionalTax")}</p>
                    <p className="font-mono font-bold text-amber-600">{ltrIsolate(`+${formatCurrency(result.difference.annualTax, displayCurrency)}`)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("income.incomeIncrease")}</p>
                    <p className="font-mono font-bold text-indigo-600">{ltrIsolate(`+${formatCurrency(result.difference.annualIncome, displayCurrency)}`)}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </>
        )}
        {!result && (
          <Card className="flex items-center justify-center h-64">
            <p className="text-muted-foreground">{t("income.empty")}</p>
          </Card>
        )}
      </div>
    </div>
  );
}

// ===== MAIN PAGE =====
function ScenariosPageContent() {
  const t = useTranslations("scenarios");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("subtitle")}
        </p>
      </div>

      <Tabs defaultValue="home-purchase">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="home-purchase">{t("tabs.home")}</TabsTrigger>
          <TabsTrigger value="extra-savings">{t("tabs.savings")}</TabsTrigger>
          <TabsTrigger value="debt-payoff">{t("tabs.debt")}</TabsTrigger>
          <TabsTrigger value="income-change">{t("tabs.income")}</TabsTrigger>
        </TabsList>
        <TabsContent value="home-purchase" className="mt-6"><HomePurchaseTab /></TabsContent>
        <TabsContent value="extra-savings" className="mt-6"><ExtraSavingsTab /></TabsContent>
        <TabsContent value="debt-payoff" className="mt-6"><DebtPayoffTab /></TabsContent>
        <TabsContent value="income-change" className="mt-6"><IncomeChangeTab /></TabsContent>
      </Tabs>
    </div>
  );
}

export default function ScenariosPage() { return <DevModeGuard><ScenariosPageContent /></DevModeGuard>; }
