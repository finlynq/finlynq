/**
 * runForecast = plan stage (layers.ts) + simulate stage (simulate.ts). Pure
 * and deterministic: the same inputs and settings always give the same
 * result, so the page can re-run it in the browser on every change and a
 * result can be saved as a snapshot and compared later (compare.ts).
 */
import {
  FORECAST_ENGINE_VERSION,
  FORECAST_RESULT_SCHEMA_VERSION,
  MAX_HORIZON_MONTHS,
  type ScenarioConfig,
} from "./config";
import { forecastMonths, planLines } from "./layers";
import { simulate } from "./simulate";
import { expandEvents } from "./events";
import type { ForecastInputs, ForecastResult, ForecastWarning } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

export function runForecast(
  inputs: ForecastInputs,
  config: ScenarioConfig,
  opts: { computedAt?: string } = {},
): ForecastResult {
  const horizon = Math.max(1, Math.min(config.horizonMonths, inputs.maxHorizonMonths, MAX_HORIZON_MONTHS));
  const months = forecastMonths(inputs.startMonth, horizon);
  const loanKeys = new Set(inputs.loans.map((l) => `debt:${l.accountId}`));
  const expanded = expandEvents(config, months, loanKeys);
  // Events' generated layers (income changes, lines a home purchase stops)
  // run after the scenario's own layers.
  const planConfig = expanded.layers.length ? { ...config, layers: [...config.layers, ...expanded.layers] } : config;
  const planned = planLines(inputs, planConfig, months);
  for (const [key, amounts] of expanded.amounts) planned.set(key, amounts);
  const typeOf = new Map<string, string>([...inputs.lines, ...expanded.lines].map((l) => [l.key, l.type]));
  const sim = simulate(inputs, config, months, planned, typeOf, expanded);

  const debtDefs = inputs.lines.filter((l) => l.type === "debt");
  const newLoanDefs = sim.debtLines.map((d) => ({ key: d.key, label: d.label, type: "debt" as const, group: "Debt payments" }));
  const lineDefs = [...inputs.lines.filter((l) => l.type !== "debt"), ...expanded.lines, ...debtDefs, ...newLoanDefs];
  const lines = lineDefs.map((l) => {
    const amounts: Array<number | null> =
      l.type === "debt" ? sim.debtLineAmounts.get(l.key) ?? months.map(() => 0) : planned.get(l.key) ?? months.map(() => null);
    const total = round2(amounts.reduce<number>((s, v) => s + (v ?? 0), 0));
    return { key: l.key, label: l.label, type: l.type, group: l.group, amounts, total };
  });

  const blankLines = lines
    .filter((l) => l.type !== "debt" && !l.key.startsWith("ev:") && l.amounts.every((v) => v == null))
    .map((l) => ({ key: l.key, label: l.label, type: l.type }));

  const warnings: ForecastWarning[] = [...inputs.notes.map((message) => ({ code: "note", message })), ...sim.warnings];
  const budgetLayerOn = config.layers.some((l) => l.kind === "budget" && l.enabled);
  const valued = lines.filter((l) => l.type !== "debt" && l.amounts.some((v) => v != null));
  if (budgetLayerOn && valued.length === 0) {
    warnings.push({ code: "no_budget", message: "Nothing to forecast for income and spending: none of your categories has a budget in these months. Add budgets, or add a layer that fills them." });
  }
  if (config.shortfall === "negative" && sim.balances.cash.some((v) => v < -0.01)) {
    const first = months[sim.balances.cash.findIndex((v) => v < -0.01)];
    warnings.push({ code: "cash_negative", message: `Cash goes below zero in ${first}. Choose "Sell investments to cover it" to model drawing on investments instead.` });
  }

  const rate = config.assumptions.inflationPct / 100;
  const deflator = months.map((_, i) => Math.pow(1 + rate, (i + 1) / 12));

  const birthYear = inputs.birthYear ?? null;
  const ageAt = (m: string | null) => (m && birthYear ? Number(m.slice(0, 4)) - birthYear : null);
  const milestones = [...sim.milestones];
  let retirement: ForecastResult["retirement"] = null;
  if (sim.retirement && expanded.retirement) {
    const month = months[sim.retirement.idx];
    milestones.push({ kind: "retired", month, label: birthYear ? `Retire at ${ageAt(month)}` : "Retire" });
    milestones.sort((a, b) => a.month.localeCompare(b.month));
    const end = months[months.length - 1];
    retirement = {
      month,
      age: ageAt(month),
      investmentsAtRetirement: sim.retirement.investmentsAtRetirement,
      netWorthAtRetirement: sim.retirement.netWorthAtRetirement,
      runsOutMonth: sim.retirement.runsOutMonth,
      runsOutAge: ageAt(sim.retirement.runsOutMonth),
      horizonEndMonth: end,
      horizonEndAge: ageAt(end),
    };
  }

  return {
    resultSchemaVersion: FORECAST_RESULT_SCHEMA_VERSION,
    engineVersion: FORECAST_ENGINE_VERSION,
    computedAt: opts.computedAt ?? new Date().toISOString(),
    inputsAsOf: inputs.inputsAsOf,
    currency: inputs.currency,
    startMonth: inputs.startMonth,
    months,
    assumptions: { ...config.assumptions },
    shortfall: config.shortfall,
    layers: config.layers.map((l) => ({ id: l.id, kind: l.kind, label: l.label, enabled: l.enabled })),
    lines,
    totals: sim.totals,
    opening: sim.opening,
    balances: sim.balances,
    loans: sim.loans,
    events: (config.events ?? []).map((e) => ({ id: e.id, kind: e.kind, label: e.label, month: e.month, enabled: e.enabled })),
    birthYear,
    retirement,
    milestones,
    warnings,
    deflator,
    blankLines,
  };
}

/**
 * How months are grouped into years in the yearly table and chart (GH #476).
 *   rolling  → 12 months from the first forecast month ("Dec 26 – Nov 27")
 *   calendar → January to December
 */
export type YearMode = "rolling" | "calendar";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The horizon to run so the LAST year has 12 months (GH #476): rolling rounds
 * up to whole years; calendar runs on to the December of the last year. Under
 * 12 months nothing changes (the "next 3 months" view). Capped at the engine
 * maximum, which is itself whole years.
 */
export function alignHorizonToYears(startMonth: string, horizonMonths: number, mode: YearMode, max = MAX_HORIZON_MONTHS): number {
  if (horizonMonths < 12) return horizonMonths;
  const startIdx = Number(startMonth.slice(5, 7)) - 1;
  const aligned =
    mode === "rolling"
      ? Math.ceil(horizonMonths / 12) * 12
      : horizonMonths + ((12 - ((startIdx + horizonMonths) % 12)) % 12);
  return Math.min(aligned, max);
}

export type YearlyView = {
  /** One key per column: the year ("2027") in calendar mode, the first month ("2026-12") in rolling mode. */
  years: string[];
  /** Column labels: "2027", "Dec 26 – Nov 27", with "· 1 mo" on a year with fewer than 12 months. */
  labels: string[];
  /** Months in each column (12 except a partial first calendar year, or a horizon the engine had to cap). */
  monthCounts: number[];
  /** Last month of each column ("2027-11"), for chart dates and ages. */
  endMonths: string[];
  /** Per line: the year's total (null when every month of that year is blank). */
  lines: Array<{ key: string; label: string; type: string; group: string; amounts: Array<number | null>; total: number }>;
  totals: { income: number[]; expense: number[]; debtPayment: number[]; interest: number[]; net: number[]; toInvestments: number[]; purchases: number[]; borrowed: number[]; withdrawn: number[] };
  /** Balances at the end of each year (or of the last forecast month in it). */
  balances: Record<keyof ForecastResult["balances"], number[]>;
  /** Deflator at each year's last month. */
  deflator: number[];
};

/** Year roll-up of a result (flows summed, balances at each year's end), calendar or rolling years. */
export function yearlyView(result: ForecastResult, mode: YearMode = "calendar"): YearlyView {
  const yearIdx = new Map<string, number[]>();
  result.months.forEach((m, i) => {
    const y = mode === "rolling" ? result.months[i - (i % 12)] : m.slice(0, 4);
    yearIdx.set(y, [...(yearIdx.get(y) ?? []), i]);
  });
  const years = [...yearIdx.keys()];
  const short = (ym: string) => `${MONTH_SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
  const monthCounts = years.map((y) => yearIdx.get(y)!.length);
  const endMonths = years.map((y) => result.months[yearIdx.get(y)![yearIdx.get(y)!.length - 1]]);
  const labels = years.map((y, k) => {
    const base = mode === "rolling" ? `${short(y)} – ${short(endMonths[k])}` : y;
    return monthCounts[k] < 12 ? `${base} · ${monthCounts[k]} mo` : base;
  });
  const sumOf = (arr: number[], idx: number[]) => round2(idx.reduce((s, i) => s + arr[i], 0));
  const sumNullable = (arr: Array<number | null>, idx: number[]) =>
    idx.every((i) => arr[i] == null) ? null : round2(idx.reduce((s, i) => s + (arr[i] ?? 0), 0));
  const last = (idx: number[]) => idx[idx.length - 1];
  const t = result.totals;
  const b = result.balances;
  return {
    years,
    labels,
    monthCounts,
    endMonths,
    lines: result.lines.map((l) => ({ ...l, amounts: years.map((y) => sumNullable(l.amounts, yearIdx.get(y)!)) })),
    totals: {
      income: years.map((y) => sumOf(t.income, yearIdx.get(y)!)),
      expense: years.map((y) => sumOf(t.expense, yearIdx.get(y)!)),
      debtPayment: years.map((y) => sumOf(t.debtPayment, yearIdx.get(y)!)),
      interest: years.map((y) => sumOf(t.interest, yearIdx.get(y)!)),
      net: years.map((y) => sumOf(t.net, yearIdx.get(y)!)),
      toInvestments: years.map((y) => sumOf(t.toInvestments, yearIdx.get(y)!)),
      purchases: years.map((y) => sumOf(t.purchases, yearIdx.get(y)!)),
      borrowed: years.map((y) => sumOf(t.borrowed, yearIdx.get(y)!)),
      withdrawn: years.map((y) => sumOf(t.withdrawn, yearIdx.get(y)!)),
    },
    balances: {
      cash: years.map((y) => b.cash[last(yearIdx.get(y)!)]),
      investments: years.map((y) => b.investments[last(yearIdx.get(y)!)]),
      otherAssets: years.map((y) => b.otherAssets[last(yearIdx.get(y)!)]),
      loans: years.map((y) => b.loans[last(yearIdx.get(y)!)]),
      otherLiabilities: years.map((y) => b.otherLiabilities[last(yearIdx.get(y)!)]),
      netWorth: years.map((y) => b.netWorth[last(yearIdx.get(y)!)]),
    },
    deflator: years.map((y) => result.deflator[last(yearIdx.get(y)!)]),
  };
}
