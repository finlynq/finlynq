"use client";

/**
 * /forecast — Forecast (plan/forecast-scenarios.md).
 *
 * One request loads a snapshot of your real data plus the Baseline result;
 * every change on the page (horizon, assumptions, layers, events) re-runs the
 * same pure engine in the browser, so there is no Recalculate button and
 * nothing is stored unless you save a scenario or freeze a snapshot. Lines
 * with no budget stay blank (owner decision 2026-11-25); a History layer can
 * fill them ("Fill blanks from my history", or the first-visit card).
 *
 * Layout (2026-11-25 redesign): header + scenario bar, the answer cards, then
 * the chart, notes, comparison and table on the left and "Your plan"
 * (questions, events, layers, assumptions) in a rail on the right, which
 * drops below the content on narrow screens.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";
import { formatCurrency } from "@/lib/currency";
import { alignHorizonToYears, runForecast, yearlyView, type YearMode } from "@/lib/forecast/engine";
import { traceCell } from "@/lib/forecast/layers";
import { HORIZON_CHOICES, scenarioConfigSchema, type ScenarioConfig } from "@/lib/forecast/config";
import { compareResults, planVsActual } from "@/lib/forecast/compare";
import {
  FORECAST_NOTES_DISMISSED_KEY,
  areNotesDismissed,
  explainBlankLines,
  forecastNoteKeys,
  parseDismissedKeys,
} from "@/lib/forecast/blank-lines";
import { hasHistoryFill, isMostlyBlank, quickFillPreview, valueableLines, withHistoryFill } from "@/lib/forecast/quick-fill";
import type { ForecastInputs, ForecastResult } from "@/lib/forecast/types";
import { BalancesChart, CashFlowChart, type BalancePoint, type ChartMarker, type FlowPoint } from "./_components/forecast-charts";
import { ForecastTable, type TableModel } from "./_components/forecast-table";
import { LayerPanel, opLabel, useLayerLabel } from "./_components/layer-panel";
import { CompareSelect, ScenarioBar } from "./_components/scenario-bar";
import { ComparePanel, PlanVsActualCard } from "./_components/compare-panel";
import { EventsPanel, newEvent, useEventLabel } from "./_components/events-panel";
import { AnswerCards, FirstRunCard, NotesStrip, monthLong, monthShortYear, type ForecastNote } from "./_components/forecast-overview";
import { Segmented } from "./_components/segmented";
import { StickyBar } from "./_components/sticky-bar";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { layerSchema } from "@/lib/forecast/config";
import { useForecastScenarios } from "./_components/use-forecast-scenarios";
import { CalendarDays, ChevronRight, Clock, RefreshCw, TrendingDown } from "lucide-react";
import { intlTag } from "@/lib/i18n/format-locale";

type RunResponse = { inputs: ForecastInputs; scenario: ScenarioConfig; result: ForecastResult };

const monthLabel = monthShortYear;

const FIRST_RUN_DISMISSED_KEY = "pf-forecast-first-run-dismissed";
const YEAR_MODE_KEY = "pf-forecast-year-mode";

/** Months from `startMonth` to the December of the year the user turns `age` (capped at 50 years). */
function monthsToAge(startMonth: string, birthYear: number, age: number): number {
  const [y, m] = startMonth.split("-").map(Number);
  const end = (birthYear + age) * 12 + 11;
  return Math.max(1, Math.min(600, end - (y * 12 + (m - 1)) + 1));
}

type ForecastT = ReturnType<typeof useTranslations<"forecast">>;

function horizonShort(months: number, t: ForecastT) {
  return months % 12 === 0 ? t("page.horizonYears", { n: months / 12 }) : t("page.horizonMonths", { n: months });
}

/** Trace step details the layers write in English, for the ones that are a fixed phrase. */
const TRACE_DETAILS = {
  "budget": "budget",
  "no budget": "noBudget",
  "no budget this month": "noBudgetThisMonth",
  "no history yet": "noHistoryYet",
  "no history in these months": "noHistoryInMonths",
  "a budget you set (not grown)": "notGrown",
} as const;

export default function ForecastPage() {
  const t = useTranslations("forecast");
  const tLayers = useTranslations("forecast.layers");
  const locale = useLocale();
  const eventLabel = useEventLabel();
  const layerLabel = useLayerLabel();
  const [data, setData] = useState<RunResponse | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<ScenarioConfig | null>(null);
  const [view, setView] = useState<"monthly" | "yearly">("yearly");
  // Rolling (12 months from the first forecast month) or calendar years (GH #476), this browser only.
  const [yearMode, setYearModeState] = useState<YearMode>("rolling");
  useEffect(() => {
    try {
      if (localStorage.getItem(YEAR_MODE_KEY) === "calendar") setYearModeState("calendar");
    } catch {
      /* storage blocked: rolling */
    }
  }, []);
  const setYearMode = (m: YearMode) => {
    setYearModeState(m);
    try {
      localStorage.setItem(YEAR_MODE_KEY, m);
    } catch {
      /* private window: this visit only */
    }
  };
  const [real, setReal] = useState(false);
  const [chart, setChart] = useState<"balances" | "flows">("balances");
  const [selected, setSelected] = useState<{ key: string; column: string } | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [compareWith, setCompareWith] = useState("");
  const [compareSource, setCompareSource] = useState<
    { label: string; config: ScenarioConfig | null; result: ForecastResult | null; note?: string } | null
  >(null);
  const sc = useForecastScenarios(data?.scenario ?? null);
  // The settings as they were before a preset was applied, to compare against.
  const [beforePreset, setBeforePreset] = useState<{ label: string; config: ScenarioConfig } | null>(null);
  const [debtPresetOpen, setDebtPresetOpen] = useState(false);
  const [debtExtra, setDebtExtra] = useState("300");
  const [debtMethod, setDebtMethod] = useState<"avalanche" | "snowball">("avalanche");
  const [retirePresetOpen, setRetirePresetOpen] = useState(false);
  const [retireForm, setRetireForm] = useState({ birthYear: "", age: "65", spending: "80", pension: "", pensionAge: "65", method: "cover_shortfall" as "cover_shortfall" | "fixed_pct" });
  const [retireError, setRetireError] = useState("");
  // The first-visit card stays hidden once dismissed (this browser only).
  const [firstRunDismissed, setFirstRunDismissed] = useState(true);
  useEffect(() => {
    try {
      setFirstRunDismissed(localStorage.getItem(FIRST_RUN_DISMISSED_KEY) === "1");
    } catch {
      setFirstRunDismissed(false);
    }
  }, []);
  // Notes the user dismissed from the notes strip (GH #469, this browser only).
  const [dismissedNoteKeys, setDismissedNoteKeys] = useState<string[]>([]);
  useEffect(() => {
    try {
      setDismissedNoteKeys(parseDismissedKeys(localStorage.getItem(FORECAST_NOTES_DISMISSED_KEY)));
    } catch {
      /* storage blocked: nothing dismissed */
    }
  }, []);
  const saveDismissedNoteKeys = (keys: string[]) => {
    setDismissedNoteKeys(keys);
    try {
      if (keys.length) localStorage.setItem(FORECAST_NOTES_DISMISSED_KEY, JSON.stringify(keys));
      else localStorage.removeItem(FORECAST_NOTES_DISMISSED_KEY);
    } catch {
      /* private window: for this visit only */
    }
  };
  const dismissFirstRun = () => {
    setFirstRunDismissed(true);
    try {
      localStorage.setItem(FIRST_RUN_DISMISSED_KEY, "1");
    } catch {
      /* private window: hidden for this visit only */
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/forecast/run");
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { data: RunResponse };
      setData(body.data);
      setConfig((c) => c ?? body.data.scenario);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The engine runs here, on every change (milliseconds). The horizon is run to
  // whole years so the last year in the table always has 12 months (GH #476);
  // the scenario keeps the horizon the user picked.
  const alignConfig = useCallback(
    (c: ScenarioConfig, startMonth: string): ScenarioConfig => ({ ...c, horizonMonths: alignHorizonToYears(startMonth, c.horizonMonths, yearMode) }),
    [yearMode],
  );
  const runConfig = useMemo(() => (data && config ? alignConfig(config, data.inputs.startMonth) : null), [data, config, alignConfig]);
  const result = useMemo(() => (data && runConfig ? runForecast(data.inputs, runConfig) : null), [data, runConfig]);

  const dirty = !!(sc.open && config && JSON.stringify(sc.open.saved) !== JSON.stringify(config));

  const onOpened = (c: ScenarioConfig) => {
    setConfig(c);
    setEditorKey((k) => k + 1);
    setSelected(null);
  };

  // What to compare with: a saved scenario / the Baseline re-run on today's
  // data, or a frozen snapshot's stored numbers.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!compareWith || !config) {
        setCompareSource(null);
        return;
      }
      if (compareWith === "before") {
        setCompareSource(beforePreset ? { label: beforePreset.label, config: beforePreset.config, result: null } : null);
        return;
      }
      if (compareWith.startsWith("snapshot:")) {
        const id = Number(compareWith.slice(9));
        const snap = sc.snapshots.find((x) => x.id === id);
        const r = await sc.snapshotResult(id);
        if (!cancelled) {
          setCompareSource({
            label: snap ? t("page.snapshotNamed", { name: snap.name }) : t("page.snapshot"),
            config: null,
            result: r,
            note: snap
              ? t("page.frozenNote", { created: new Date(snap.createdAt).toLocaleDateString(intlTag(null)), asOf: new Date(snap.inputsAsOf).toLocaleDateString(intlTag(null)) })
              : undefined,
          });
        }
        return;
      }
      const target = compareWith === "builtin" ? "builtin" : Number(compareWith.slice(9));
      const cfg = await sc.configOf(target, config.horizonMonths);
      const name = target === "builtin" ? t("page.baseline") : sc.scenarios.find((x) => x.id === target)?.name ?? t("page.scenarioFallback");
      if (!cancelled) setCompareSource({ label: name, config: cfg, result: null });
    })();
    return () => {
      cancelled = true;
    };
    // config.horizonMonths only matters for the built-in Baseline's length; `t` is left out (the
    // labels follow the language on the next comparison change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareWith, sc.snapshots, sc.scenarios, beforePreset]);

  const otherResult = useMemo(() => {
    if (!compareSource || !data) return null;
    return compareSource.result ?? (compareSource.config ? runForecast(data.inputs, alignConfig(compareSource.config, data.inputs.startMonth)) : null);
  }, [compareSource, data, alignConfig]);

  const comparison = useMemo(
    () => (otherResult && result ? compareResults(result, otherResult) : null),
    [otherResult, result],
  );

  const planActual = useMemo(() => {
    if (!compareWith.startsWith("snapshot:") || !compareSource?.result || !data) return null;
    return planVsActual(compareSource.result, data.inputs);
  }, [compareWith, compareSource, data]);

  // First visit: most lines blank → offer to fill them from history, with a preview.
  const mostlyBlank = !!(data && config && result && isMostlyBlank(data.inputs, config, result));
  const fillPreview = useMemo(() => {
    if (!mostlyBlank || !data || !runConfig || !result) return null;
    return quickFillPreview(result, runForecast(data.inputs, withHistoryFill(runConfig)));
  }, [mostlyBlank, data, runConfig, result]);

  const fillFromHistory = () => {
    if (!config) return;
    setConfig(withHistoryFill(config));
    setEditorKey((k) => k + 1);
  };

  const applyDebtPreset = () => {
    if (!config || !data) return;
    const extra = Number(debtExtra);
    if (!Number.isFinite(extra) || extra < 0) return;
    const ev = newEvent("debt_strategy", data.inputs.startMonth);
    const strategy = {
      ...ev,
      label: t("page.debtStrategyLabel", { method: debtMethod === "avalanche" ? t("page.avalanche") : t("page.snowball"), extra: String(extra) }),
      params: { method: debtMethod, extraPerMonth: extra },
    } as typeof ev;
    setBeforePreset({ label: t("page.beforeDebtPlan"), config });
    setConfig({ ...config, events: [...config.events.filter((e) => e.kind !== "debt_strategy"), strategy] });
    setCompareWith("before");
    setDebtPresetOpen(false);
  };

  const openRetirePreset = () => {
    setRetireForm((f) => ({ ...f, birthYear: data?.inputs.birthYear ? String(data.inputs.birthYear) : f.birthYear }));
    setRetireError("");
    setRetirePresetOpen(true);
  };

  const applyRetirePreset = async () => {
    if (!config || !data) return;
    const by = Number(retireForm.birthYear);
    const age = Number(retireForm.age);
    const thisYear = new Date().getUTCFullYear();
    if (!Number.isInteger(by) || by < 1900 || by > thisYear) return setRetireError(t("page.errors.birthYearRange", { year: String(thisYear) }));
    if (!Number.isInteger(age) || age < 30 || age > 90) return setRetireError(t("page.errors.ageRange"));
    const retireMonth = `${by + age}-01`;
    if (retireMonth < data.inputs.startMonth) return setRetireError(t("page.errors.agePassed"));
    // Save the birth year (plaintext year only) when it is new.
    if (data.inputs.birthYear !== by) {
      const res = await fetch("/api/settings/birth-year", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ birthYear: by }) });
      if (!res.ok) return setRetireError(t("page.errors.birthYearSave"));
      setData({ ...data, inputs: { ...data.inputs, birthYear: by } });
    }
    const pension = Number(retireForm.pension);
    const pensions = Number.isFinite(pension) && pension > 0
      ? [{ label: t("page.pensionBenefit"), amount: pension, startMonth: `${by + Number(retireForm.pensionAge || age)}-01`, growthPct: null }]
      : [];
    const ev = newEvent("retire", retireMonth);
    const retire = {
      ...ev,
      label: t("page.retireAtLabel", { age: String(age) }),
      params: {
        ...(ev.params as object),
        spendingFactor: Number(retireForm.spending) / 100,
        pensions,
        withdrawal: retireForm.method === "fixed_pct" ? { method: "fixed_pct", pct: 4, growWithInflation: true } : { method: "cover_shortfall" },
      },
    } as typeof ev;
    setBeforePreset({ label: t("page.beforeRetiring"), config });
    setConfig(scenarioConfigSchema.parse({
      ...config,
      horizonMonths: monthsToAge(data.inputs.startMonth, by, 100),
      events: [...config.events.filter((e) => e.kind !== "retire"), retire],
    }));
    setReal(true);
    setView("yearly");
    setCompareWith("before");
    setRetirePresetOpen(false);
  };

  const applyThreeMonthPreset = () => {
    if (!config) return;
    setBeforePreset({ label: t("page.beforeThreeMonth"), config });
    setConfig(
      scenarioConfigSchema.parse({
        ...config,
        horizonMonths: 3,
        layers: [
          layerSchema.parse({ id: "budget", kind: "budget", label: "Budget", op: "fill" }),
          layerSchema.parse({ id: "history-3m", kind: "history", label: "Your history", op: "fill", params: { lookbackMonths: 6, method: "average", seasonal: false } }),
          layerSchema.parse({ id: "scheduled-3m", kind: "scheduled", label: "Scheduled payments", op: "floor" }),
        ],
      }),
    );
    setView("monthly");
    setEditorKey((k) => k + 1);
  };

  const update = (patch: Partial<ScenarioConfig>) => {
    if (!config) return;
    const next = scenarioConfigSchema.safeParse({ ...config, ...patch });
    if (next.success) setConfig(next.data);
  };
  const setAssumption = (k: keyof ScenarioConfig["assumptions"], raw: string) => {
    if (!config) return;
    const v = Number(raw);
    if (!Number.isFinite(v)) return;
    update({ assumptions: { ...config.assumptions, [k]: v } });
  };

  // Year column labels in the UI language: "2027", "Dec 26 – Nov 27", with "· 1 mo" on a short year.
  const yearLabels = useCallback(
    (y: ReturnType<typeof yearlyView>, mode: YearMode) =>
      y.years.map((yr, k) => {
        const base = mode === "rolling" ? t("page.yearRange", { from: monthLabel(yr), to: monthLabel(y.endMonths[k]) }) : yr;
        return y.monthCounts[k] < 12 ? t("page.yearPartial", { base, count: y.monthCounts[k] }) : base;
      }),
    [t],
  );

  const model = useMemo((): { table: TableModel; balances: BalancePoint[]; flows: FlowPoint[] } | null => {
    if (!result) return null;
    const adj = (arr: number[], defl: number[]) => (real ? arr.map((v, i) => v / defl[i]) : arr);
    const adjN = (arr: Array<number | null>, defl: number[]) => (real ? arr.map((v, i) => (v == null ? v : v / defl[i])) : arr);
    if (view === "yearly") {
      const y = yearlyView(result, yearMode);
      const labels = yearLabels(y, yearMode);
      const d = y.deflator;
      // The compared scenario's yearly net worth, matched by year.
      const other = otherResult ? yearlyView(otherResult, yearMode) : null;
      const otherNW = new Map<string, number>();
      if (other) {
        const onw = adj(other.balances.netWorth, other.deflator);
        other.years.forEach((yr, i) => otherNW.set(yr, onw[i]));
      }
      return {
        table: {
          columns: y.years,
          columnLabels: labels.map((label, i) => (result.birthYear ? `${label} (${Number(y.endMonths[i].slice(0, 4)) - result.birthYear})` : label)),
          lines: y.lines.map((l) => ({ ...l, amounts: adjN(l.amounts, d) })),
          totals: {
            income: adj(y.totals.income, d), expense: adj(y.totals.expense, d), debtPayment: adj(y.totals.debtPayment, d), net: adj(y.totals.net, d),
            toInvestments: adj(y.totals.toInvestments, d), purchases: adj(y.totals.purchases, d), borrowed: adj(y.totals.borrowed, d), withdrawn: adj(y.totals.withdrawn, d),
          },
          balances: { cash: adj(y.balances.cash, d), investments: adj(y.balances.investments, d), loans: adj(y.balances.loans, d), netWorth: adj(y.balances.netWorth, d) },
        },
        balances: y.years.map((yr, i) => ({
          date: `${y.endMonths[i]}-01`, label: labels[i],
          netWorth: adj(y.balances.netWorth, d)[i], cash: adj(y.balances.cash, d)[i],
          investments: adj(y.balances.investments, d)[i], loans: adj(y.balances.loans, d)[i],
          compare: otherNW.get(yr) ?? null,
        })),
        flows: y.years.map((yr, i) => ({
          label: labels[i], income: adj(y.totals.income, d)[i], spending: adj(y.totals.expense, d)[i], debt: adj(y.totals.debtPayment, d)[i],
        })),
      };
    }
    const d = result.deflator;
    const b = result.balances;
    const otherNW = new Map<string, number>();
    if (otherResult) {
      const onw = adj(otherResult.balances.netWorth, otherResult.deflator);
      otherResult.months.forEach((m, i) => otherNW.set(m, onw[i]));
    }
    return {
      table: {
        columns: result.months,
        columnLabels: result.months.map(monthLabel),
        lines: result.lines.map((l) => ({ ...l, amounts: adjN(l.amounts, d) })),
        totals: {
          income: adj(result.totals.income, d), expense: adj(result.totals.expense, d), debtPayment: adj(result.totals.debtPayment, d), net: adj(result.totals.net, d),
          toInvestments: adj(result.totals.toInvestments, d), purchases: adj(result.totals.purchases, d), borrowed: adj(result.totals.borrowed, d), withdrawn: adj(result.totals.withdrawn, d),
        },
        balances: { cash: adj(b.cash, d), investments: adj(b.investments, d), loans: adj(b.loans, d), netWorth: adj(b.netWorth, d) },
      },
      balances: result.months.map((m, i) => ({
        date: `${m}-01`, label: monthLabel(m),
        netWorth: adj(b.netWorth, d)[i], cash: adj(b.cash, d)[i], investments: adj(b.investments, d)[i], loans: adj(b.loans, d)[i],
        compare: otherNW.get(m) ?? null,
      })),
      flows: result.months.map((m, i) => ({
        label: monthLabel(m), income: adj(result.totals.income, d)[i], spending: adj(result.totals.expense, d)[i], debt: adj(result.totals.debtPayment, d)[i],
      })),
    };
  }, [result, otherResult, view, real, yearMode, yearLabels]);

  const trace = useMemo(() => {
    if (!selected || !data || !config || view !== "monthly") return null;
    const line = data.inputs.lines.find((l) => l.key === selected.key);
    const steps = traceCell(data.inputs, config, selected.key, selected.column).map((s) => {
      const layer = config.layers.find((l) => l.id === s.layerId);
      return { ...s, label: layer ? layerLabel(layer) : s.label };
    });
    return { label: selected.key === "nib" ? t("table.notInBudget") : line?.label ?? selected.key, month: selected.column, steps };
    // layerLabel/t only change with the language; the trace is rebuilt on the next click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, data, config, view]);

  if (loading && !data) return <PageSkeleton variant="table" rows={8} />;
  if (error && !data) return <ErrorState message={t("page.errors.load")} onRetry={load} />;
  if (!data || !config || !result || !model) return null;

  const cur = result.currency;
  const last = result.months.length - 1;
  const age100 = data.inputs.birthYear ? monthsToAge(data.inputs.startMonth, data.inputs.birthYear, 100) : null;
  const horizonOptions: Array<{ value: string; label: string }> = [
    ...HORIZON_CHOICES.filter((h) => h <= data.inputs.maxHorizonMonths).map((h) => ({ value: String(h), label: horizonShort(h, t) })),
    ...(age100 && !(HORIZON_CHOICES as readonly number[]).includes(age100) ? [{ value: String(age100), label: t("page.toAge100") }] : []),
  ];
  if (!horizonOptions.some((o) => o.value === String(config.horizonMonths))) {
    horizonOptions.push({ value: String(config.horizonMonths), label: horizonShort(config.horizonMonths, t) });
  }

  // The compared scenario's net worth in the same final month.
  const compareEnd = (() => {
    if (!otherResult || !compareSource) return null;
    const i = otherResult.months.indexOf(result.months[last]);
    if (i < 0) return null;
    const v = real ? otherResult.balances.netWorth[i] / otherResult.deflator[i] : otherResult.balances.netWorth[i];
    return { label: compareSource.label, endNetWorth: v };
  })();

  const markers: ChartMarker[] = config.events
    .filter((e) => e.enabled && e.month >= result.startMonth && e.month <= result.months[last])
    .map((e) => ({ date: `${e.month}-01`, text: eventLabel(e) }));

  // Warnings the engine writes in English: shown as they are in English, rebuilt from their code otherwise.
  const ymIn = (text: string) => /\d{4}-\d{2}/.exec(text)?.[0];
  const warningText = (w: { code: string; message: string; ref?: string }): string => {
    if (locale === "en") return w.message;
    const ym = ymIn(w.message);
    switch (w.code) {
      case "no_budget": return t("warnings.noBudget");
      case "cash_negative": return ym ? t("warnings.cashNegative", { month: monthLong(ym) }) : w.message;
      case "withdrawals_short": return ym ? t("warnings.withdrawalsShort", { month: monthLong(ym) }) : w.message;
      case "event_two_retirements": return t("warnings.twoRetirements");
      case "event_two_strategies": return t("warnings.twoStrategies");
      case "event_unknown_loan": {
        const ev = config.events.find((e) => e.id === w.ref);
        return ev ? t("warnings.unknownLoan", { name: eventLabel(ev) }) : w.message;
      }
      default: return w.message;
    }
  };
  const leftOutReason = (reason: string) =>
    locale !== "en" && reason.startsWith("Loan interest: the loan payment already includes it") ? t("warnings.loanInterestLeftOut") : reason;
  const traceDetail = (detail: string) => {
    if (locale === "en") return detail;
    const k = TRACE_DETAILS[detail as keyof typeof TRACE_DETAILS];
    return k ? t(`page.traceDetails.${k}`) : detail;
  };

  const blankShown = config.layers.some((l) => l.kind === "budget" && l.enabled) ? result.blankLines : [];
  const notes: ForecastNote[] = [
    ...result.warnings.map((w) => ({ key: `warn:${w.code}:${w.ref ?? ""}:${w.message}`, tone: "warn" as const, text: warningText(w) })),
    ...data.inputs.leftOut.map((l) => ({
      key: `left:${l.key}:${l.reason}`,
      tone: "info" as const,
      text: <><span className="font-medium"><bdi>{l.label}</bdi></span>: {leftOutReason(l.reason)}</>,
    })),
  ];
  const noteKeys = forecastNoteKeys(blankShown, notes);
  const notesDismissed = areNotesDismissed(noteKeys, dismissedNoteKeys);

  const compareSelect = (
    <CompareSelect
      hook={sc}
      value={compareWith}
      onChange={setCompareWith}
      extra={beforePreset ? { value: "before", label: t("page.thisScenarioBefore", { label: beforePreset.label }) } : null}
    />
  );

  const presetBtn = "flex w-full items-center gap-2.5 rounded-lg border bg-muted/30 px-3 py-2.5 text-start text-sm transition-colors hover:border-primary/60 hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight">{t("page.title")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("page.subtitle", { month: monthLong(result.startMonth), asOf: new Date(data.inputs.inputsAsOf).toLocaleString(intlTag(null)) })}
        </p>
      </div>

      {/* Scenario, horizon and money: one toolbar that stays at the top while scrolling. */}
      <StickyBar className="rounded-lg border bg-card p-2.5">
        <ScenarioBar
          hook={sc}
          working={config}
          dirty={dirty}
          result={result}
          onOpened={onOpened}
          compareWith={compareWith}
          onCompareWith={setCompareWith}
          trailing={
            <>
              <Segmented
                label={t("page.horizonLabel")}
                size="sm"
                value={String(config.horizonMonths)}
                options={horizonOptions}
                onChange={(v) => update({ horizonMonths: Number(v) })}
              />
              <Segmented
                label={t("page.showAmountsIn")}
                size="sm"
                value={real ? "real" : "nominal"}
                options={[{ value: "nominal", label: t("page.futureMoney") }, { value: "real", label: t("page.todayMoney") }]}
                onChange={(v) => setReal(v === "real")}
              />
              <Button variant="outline" size="icon" className="h-8 w-8" onClick={load} disabled={loading} aria-label={t("page.refresh")} title={t("page.refresh")}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </>
          }
        />
      </StickyBar>

      {mostlyBlank && !firstRunDismissed && (
        <FirstRunCard
          startMonth={result.startMonth}
          blankCount={result.blankLines.length}
          lineCount={valueableLines(data.inputs).length}
          preview={fillPreview}
          currency={cur}
          onUseHistory={fillFromHistory}
          onDismiss={dismissFirstRun}
        />
      )}

      <AnswerCards result={result} real={real} compare={compareEnd} onTryRetire={openRetirePreset} />

      <div className="flex flex-wrap items-start gap-5">
        {/* Content */}
        <div className="min-w-0 flex-[999_1_600px] space-y-5">
          <Card>
            <CardHeader className="pb-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    label={t("page.chart")}
                    value={chart}
                    options={[{ value: "balances", label: t("page.balances") }, { value: "flows", label: t("page.cashFlow") }]}
                    onChange={setChart}
                  />
                  {/* Same setting as the table's switch: chart and table always show the same periods. */}
                  <Segmented
                    label={t("page.chartPeriod")}
                    size="sm"
                    value={view}
                    options={[{ value: "yearly", label: t("page.years") }, { value: "monthly", label: t("page.months") }]}
                    onChange={(v) => setView(v)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {chart === "balances"
                    ? `${t("page.captionBalances")}${real ? t("page.captionTodayMoney") : ""}${compareSource ? t("page.captionCompare", { label: compareSource.label }) : ""}`
                    : view === "yearly" ? t("page.captionFlowsYear") : t("page.captionFlowsMonth")}
                </p>
              </div>
            </CardHeader>
            <CardContent>
              {chart === "balances" ? (
                <BalancesChart points={model.balances} currency={cur} markers={markers} compareLabel={compareSource?.label} />
              ) : (
                <CashFlowChart points={model.flows} currency={cur} />
              )}
            </CardContent>
          </Card>

          <NotesStrip
            blank={blankShown}
            explain={explainBlankLines(result.blankLines, data.inputs, config)}
            canFillFromHistory={!hasHistoryFill(config)}
            onFillFromHistory={fillFromHistory}
            onDismiss={() => saveDismissedNoteKeys(noteKeys)}
            hiddenCount={notesDismissed ? notes.length + (blankShown.length > 0 ? 1 : 0) : 0}
            onShowHidden={() => saveDismissedNoteKeys([])}
            notes={notes}
          />

          {comparison && compareSource ? (
            <ComparePanel
              comparison={comparison}
              labelA={`${sc.open && sc.open.id !== "builtin" ? sc.open.name : t("page.baseline")}${dirty ? t("page.withUnsaved") : ""}`}
              labelB={compareSource.label}
              currency={cur}
              note={compareSource.note}
              control={compareSelect}
            />
          ) : (
            <Card>
              <CardContent className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-[200px] flex-1">
                  <p className="text-sm font-semibold">{t("page.compareTitle")}</p>
                  <p className="text-xs text-muted-foreground">{t("page.compareBody")}</p>
                </div>
                {compareSelect}
              </CardContent>
            </Card>
          )}
          {planActual && compareSource && (
            <PlanVsActualCard data={planActual} snapshotLabel={compareSource.label} currency={cur} />
          )}
          {compareWith && compareSource && !comparison && (
            <p className="text-sm text-destructive">{t("page.compareUnreadable")}</p>
          )}

          <section className="space-y-2">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">{view === "yearly" ? t("page.yearByYear") : t("page.monthByMonth")}</h2>
                <p className="text-xs text-muted-foreground">
                  {view === "monthly" ? t("page.clickHint") : t("page.switchHint")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {view === "yearly" && (
                  <Segmented
                    label={t("page.yearsRun")}
                    size="sm"
                    value={yearMode}
                    options={[{ value: "rolling", label: t("page.rolling") }, { value: "calendar", label: t("page.calendar") }]}
                    onChange={(v) => setYearMode(v)}
                  />
                )}
                <Segmented
                  label={t("page.tablePeriod")}
                  size="sm"
                  value={view}
                  options={[{ value: "yearly", label: t("page.years") }, { value: "monthly", label: t("page.months") }]}
                  onChange={(v) => setView(v)}
                />
              </div>
            </div>
            <ForecastTable
              model={model.table}
              currency={cur}
              selected={view === "monthly" ? selected : null}
              onSelect={view === "monthly" ? (key, column) => setSelected({ key, column }) : null}
            />
          </section>

          {trace && (
            <Card>
              <CardHeader className="pb-1"><CardTitle className="text-base"><bdi>{trace.label}</bdi>, {monthLong(trace.month)}</CardTitle></CardHeader>
              <CardContent>
                {trace.steps.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("page.noLayer")}</p>
                ) : (
                  <ol className="space-y-1 text-sm">
                    {trace.steps.map((s, i) => (
                      <li key={i} className="flex flex-wrap gap-x-2">
                        <span className="font-medium"><bdi>{s.label}</bdi></span>
                        <span className="text-muted-foreground">{s.detail != null ? traceDetail(s.detail) : opLabel(s.op, tLayers)}</span>
                        <span className="tabular-nums">
                          {s.before == null ? t("page.blank") : formatCurrency(s.before, cur)} <span className="inline-block rtl-mirror">→</span> {s.after == null ? t("page.blank") : formatCurrency(s.after, cur)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          )}

          <p className="text-xs text-muted-foreground">
            {t("page.footnote")}
            {result.retirement && !result.birthYear && t("page.footnoteBirthYear")}
          </p>
        </div>

        {/* Your plan */}
        <aside aria-label={t("page.yourPlan")} className="min-w-0 flex-[1_1_360px] lg:max-w-[420px]">
          <Card key={editorKey}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{t("page.yourPlan")}</CardTitle>
              <p className="text-xs text-muted-foreground">{t("page.yourPlanHint")}</p>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("page.startFromQuestion")}</p>
                <button type="button" className={presetBtn} disabled={result.loans.length === 0} onClick={() => setDebtPresetOpen(true)}>
                  <TrendingDown className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="flex-1">{t("page.presetDebt")}</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </button>
                <button type="button" className={presetBtn} onClick={openRetirePreset}>
                  <Clock className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="flex-1">{t("page.presetRetire")}</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </button>
                <button type="button" className={presetBtn} onClick={applyThreeMonthPreset}>
                  <CalendarDays className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="flex-1">{t("page.presetThreeMonths")}</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </button>
              </div>

              <div className="border-t pt-4">
                <EventsPanel
                  events={config.events}
                  lines={data.inputs.lines}
                  loans={data.inputs.loans.map((l) => ({ key: `debt:${l.accountId}`, label: l.label }))}
                  onChange={(events) => update({ events })}
                />
              </div>

              <div className="border-t pt-4">
                <LayerPanel layers={config.layers} lines={data.inputs.lines} onChange={(layers) => update({ layers })} />
              </div>

              <div className="border-t pt-4 space-y-3">
                <h3 className="text-sm font-semibold">{t("page.assumptions")}</h3>
                <div className="grid grid-cols-2 items-end gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs" htmlFor="fc-infl">{t("page.inflation")}</Label>
                    <Input id="fc-infl" type="number" step="0.1" className="h-8" defaultValue={config.assumptions.inflationPct} onBlur={(e) => setAssumption("inflationPct", e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs" htmlFor="fc-ret">{t("page.investmentReturn")}</Label>
                    <Input id="fc-ret" type="number" step="0.1" className="h-8" defaultValue={config.assumptions.investmentReturnPct} onBlur={(e) => setAssumption("investmentReturnPct", e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{t("page.ifCashBelowZero")}</Label>
                  <Select value={config.shortfall} onValueChange={(v) => update({ shortfall: v === "draw_investments" ? "draw_investments" : "negative" })}>
                    <SelectTrigger className="h-8 text-xs" aria-label={t("page.ifCashBelowZero")}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="negative">{t("page.letItGoNegative")}</SelectItem>
                      <SelectItem value="draw_investments">{t("page.sellInvestments")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      <Dialog open={retirePresetOpen} onOpenChange={setRetirePresetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("retireDialog.title")}</DialogTitle>
            <DialogDescription>{t("retireDialog.description")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="rp-by">{t("retireDialog.birthYear")}</Label>
              <Input id="rp-by" type="number" value={retireForm.birthYear} onChange={(e) => setRetireForm({ ...retireForm, birthYear: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="rp-age">{t("retireDialog.retireAge")}</Label>
              <Input id="rp-age" type="number" value={retireForm.age} onChange={(e) => setRetireForm({ ...retireForm, age: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="rp-spend">{t("retireDialog.spending")}</Label>
              <Input id="rp-spend" type="number" value={retireForm.spending} onChange={(e) => setRetireForm({ ...retireForm, spending: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t("retireDialog.payingFrom")}</Label>
              <Select value={retireForm.method} onValueChange={(v) => setRetireForm({ ...retireForm, method: v === "fixed_pct" ? "fixed_pct" : "cover_shortfall" })}>
                <SelectTrigger className="h-8 text-xs" aria-label={t("retireDialog.payingFrom")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cover_shortfall">{t("retireDialog.sellOnlyNeeded")}</SelectItem>
                  <SelectItem value="fixed_pct">{t("retireDialog.fourPct")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="rp-pension">{t("retireDialog.pension")}</Label>
              <Input id="rp-pension" type="number" value={retireForm.pension} onChange={(e) => setRetireForm({ ...retireForm, pension: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="rp-page">{t("retireDialog.pensionAge")}</Label>
              <Input id="rp-page" type="number" value={retireForm.pensionAge} onChange={(e) => setRetireForm({ ...retireForm, pensionAge: e.target.value })} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("retireDialog.savedNote")}</p>
          {retireError && <p className="text-sm text-destructive">{retireError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRetirePresetOpen(false)}>{t("page.cancel")}</Button>
            <Button onClick={applyRetirePreset}>{t("page.showMe")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={debtPresetOpen} onOpenChange={setDebtPresetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("debtDialog.title")}</DialogTitle>
            <DialogDescription>{t("debtDialog.description", { month: monthLong(result.startMonth) })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="dp-extra">{t("debtDialog.extraPerMonth")}</Label>
              <Input id="dp-extra" type="number" min={0} step="any" value={debtExtra} onChange={(e) => setDebtExtra(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t("debtDialog.order")}</Label>
              <Select value={debtMethod} onValueChange={(v) => setDebtMethod(v === "snowball" ? "snowball" : "avalanche")}>
                <SelectTrigger className="h-8 text-xs" aria-label={t("debtDialog.order")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="avalanche">{t("debtDialog.avalanche")}</SelectItem>
                  <SelectItem value="snowball">{t("debtDialog.snowball")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDebtPresetOpen(false)}>{t("page.cancel")}</Button>
            <Button onClick={applyDebtPreset}>{t("page.showMe")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
