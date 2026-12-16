"use client";

/**
 * Side-by-side comparison of two forecast results (plan section 8a): the
 * current forecast (A) against a saved scenario or a frozen snapshot (B),
 * through compareResults (aligned by month and line key).
 */
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatCurrency } from "@/lib/currency";
import { formatCompactNumber } from "@/lib/utils/number";
import { prepareTimeSeries } from "@/lib/chart-series";
import { CHART_COLORS } from "@/lib/chart-colors";
import type { ForecastComparison, PlanVsActual } from "@/lib/forecast/compare";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import { monthLong, useMilestoneLabel } from "./forecast-overview";

const label = (ym: string | null) => (ym ? monthLong(ym) : "–");

/** Months from `a` to `b` ("YYYY-MM"); positive when b is later. */
function monthsBetween(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
}

/** The words milestoneShift uses; English by default, the page passes the UI language's. */
export type ShiftWords = {
  onlyThis: string;
  onlyCompared: string;
  same: string;
  years: (n: number) => string;
  months: (n: number) => string;
  later: (span: string) => string;
  earlier: (span: string) => string;
};
const ENGLISH_SHIFT: ShiftWords = {
  onlyThis: "Only in this forecast",
  onlyCompared: "Only in the compared one",
  same: "Same month",
  years: (n) => `${n} year${n === 1 ? "" : "s"}`,
  months: (n) => `${n} month${n === 1 ? "" : "s"}`,
  later: (span) => `${span} later`,
  earlier: (span) => `${span} earlier`,
};

/** How a milestone moves in the compared forecast, in words. */
export function milestoneShift(
  monthA: string | null,
  monthB: string | null,
  words: ShiftWords = ENGLISH_SHIFT,
): { text: string; tone: "same" | "later" | "earlier" | "only" } {
  if (monthA && !monthB) return { text: words.onlyThis, tone: "only" };
  if (!monthA && monthB) return { text: words.onlyCompared, tone: "only" };
  if (!monthA || !monthB) return { text: "–", tone: "same" };
  const d = monthsBetween(monthA, monthB);
  if (d === 0) return { text: words.same, tone: "same" };
  const n = Math.abs(d);
  const span = n % 12 === 0 ? words.years(n / 12) : words.months(n);
  return d > 0 ? { text: words.later(span), tone: "later" } : { text: words.earlier(span), tone: "earlier" };
}

/**
 * Whether a line's difference (compared − this forecast) is good news:
 * more income is good, more spending or debt payments is not.
 */
export function differenceTone(type: string, diff: number): "good" | "bad" {
  return (type === "income" ? diff >= 0 : diff <= 0) ? "good" : "bad";
}

/** A short line in a series' colour, as in the chart legend. */
function Dot({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-0 w-4 shrink-0 align-middle"
      style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }}
    />
  );
}

export function ComparePanel({
  comparison,
  labelA,
  labelB,
  currency,
  note,
  control,
}: {
  comparison: ForecastComparison;
  labelA: string;
  labelB: string;
  currency: string;
  note?: string;
  /** The "Compare with" picker, shown in the header. */
  control?: React.ReactNode;
}) {
  const t = useTranslations("forecast.compare");
  const milestoneLabel = useMilestoneLabel();
  const shiftWords: ShiftWords = {
    onlyThis: t("onlyThis"),
    onlyCompared: t("onlyCompared"),
    same: t("sameMonth"),
    years: (n) => t("spanYears", { count: n }),
    months: (n) => t("spanMonths", { count: n }),
    later: (span) => t("later", { span }),
    earlier: (span) => t("earlier", { span }),
  };
  const typeLabel = (type: string) =>
    type === "income" ? t("typeIncome") : type === "expense" ? t("typeSpending") : type === "debt" ? t("typeDebt") : "";
  const fmt = (v: number | null) => (v == null ? "–" : formatCurrency(v, currency, { decimals: 0 }));
  const signed = (v: number) => ltrIsolate(`${v >= 0 ? "+" : "−"}${formatCurrency(Math.abs(v), currency, { decimals: 0 })}`);
  const points = comparison.months
    .map((m, i) => ({ date: `${m}-01`, label: label(m), a: comparison.balances.netWorth[i].a, b: comparison.balances.netWorth[i].b }))
    .filter((p) => p.a != null || p.b != null);
  const prepared = prepareTimeSeries(points, { dateKey: "date", valueKeys: ["a", "b"], clampZeroFloor: false });
  const topLines = comparison.lines
    .filter((l) => l.diff != null && Math.abs(l.diff) >= 0.5)
    .sort((x, y) => Math.abs(y.diff!) - Math.abs(x.diff!))
    .slice(0, 10);
  const end = comparison.endNetWorth;
  const span = comparison.months.length
    ? t("spanRange", { from: label(comparison.months[0]), to: label(comparison.months[comparison.months.length - 1]) })
    : "";
  const colA = CHART_COLORS.categories[0];
  const colB = CHART_COLORS.categories[1];
  const good = "text-emerald-600 dark:text-emerald-400";
  const bad = "text-rose-600 dark:text-rose-400";

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{t("title")}</CardTitle>
          {control}
        </div>
        <CardDescription className="space-y-0.5">
          <span className="flex flex-wrap items-center gap-x-2"><Dot color={colA} /> <span className="font-medium text-foreground">{t("thisForecast")}</span> <bdi>{labelA}</bdi></span>
          <span className="flex flex-wrap items-center gap-x-2"><Dot color={colB} dashed /> <span className="font-medium text-foreground">{t("compared")}</span> <bdi>{labelB}</bdi></span>
          <span className="block">{span ? t("diffExplainSpan", { span }) : t("diffExplain")}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {comparison.currencyMismatch && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            {t("currencyMismatch", { a: comparison.currencyMismatch.a, b: comparison.currencyMismatch.b })}
          </p>
        )}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">{t("netWorthThis", { month: label(end.month) })}</p><p className="text-lg font-semibold tabular-nums">{fmt(end.a)}</p></div>
          <div><p className="text-xs text-muted-foreground">{t("netWorthCompared", { month: label(end.month) })}</p><p className="text-lg font-semibold tabular-nums">{fmt(end.b)}</p></div>
          <div>
            <p className="text-xs text-muted-foreground">{t("comparedHas")}</p>
            <p className={`text-lg font-semibold tabular-nums ${end.diff != null && end.diff < 0 ? bad : good}`}>
              {end.diff == null ? "–" : signed(end.diff)}
            </p>
            {end.diff != null && <p className="text-xs text-muted-foreground">{end.diff >= 0 ? t("moreNetWorth") : t("lessNetWorth")}</p>}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t("loanInterest")}</p>
            <p className="text-sm tabular-nums">{t("thisForecastAmount", { amount: fmt(comparison.interest.a) })}</p>
            <p className="text-sm tabular-nums">{t("comparedAmount", { amount: fmt(comparison.interest.b) })}</p>
            {Math.abs(comparison.interest.diff) >= 1 && (
              <p className={`text-xs ${comparison.interest.diff < 0 ? good : bad}`}>
                {comparison.interest.diff < 0 ? t("comparedPaysLess", { amount: fmt(-comparison.interest.diff) }) : t("comparedPaysMore", { amount: fmt(comparison.interest.diff) })}
              </p>
            )}
          </div>
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={prepared.data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} minTickGap={24} />
            <YAxis domain={prepared.domain} tickFormatter={(v) => formatCompactNumber(Number(v))} tick={{ fontSize: 11 }} width={48} />
            <Tooltip formatter={(v) => formatCurrency(Number(v), currency)} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="a" name={t("thisForecast")} stroke={colA} strokeWidth={2} dot={false} connectNulls />
            <Line type="monotone" dataKey="b" name={t("compared")} stroke={colB} strokeWidth={2} dot={false} strokeDasharray="5 3" connectNulls />
          </LineChart>
        </ResponsiveContainer>

        <div className="space-y-2">
          <div>
            <h3 className="text-sm font-semibold">{t("whenThings")}</h3>
            <p className="text-xs text-muted-foreground">{t("whenThingsHint")}</p>
          </div>
          {comparison.milestones.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noMilestones")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-1 text-start font-normal">{t("what")}</th>
                    <th className="py-1 text-end font-normal">{t("thisForecast")}</th>
                    <th className="py-1 text-end font-normal">{t("compared")}</th>
                    <th className="py-1 text-end font-normal">{t("change")}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.milestones.map((m) => {
                    const shift = milestoneShift(m.monthA, m.monthB, shiftWords);
                    return (
                      <tr key={`${m.kind}-${m.ref ?? ""}`} className="border-t border-border/40">
                        <td className="py-1.5 pe-3"><bdi>{milestoneLabel(m)}</bdi></td>
                        <td className="py-1.5 text-end whitespace-nowrap">{label(m.monthA)}</td>
                        <td className="py-1.5 text-end whitespace-nowrap">{label(m.monthB)}</td>
                        <td className={`py-1.5 ps-3 text-end whitespace-nowrap ${shift.tone === "same" ? "text-muted-foreground" : ""}`}>{shift.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div>
            <h3 className="text-sm font-semibold">{t("totalsDiffer")}</h3>
            <p className="text-xs text-muted-foreground">
              {span ? t("totalsHintSpan", { span }) : t("totalsHint")}
            </p>
          </div>
          {topLines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("sameTotals")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="py-1 text-start font-normal">{t("line")}</th>
                    <th className="py-1 text-end font-normal">{t("thisForecast")}</th>
                    <th className="py-1 text-end font-normal">{t("compared")}</th>
                    <th className="py-1 text-end font-normal">{t("difference")}</th>
                  </tr>
                </thead>
                <tbody>
                  {topLines.map((l) => (
                    <tr key={l.key} className="border-t border-border/40">
                      <td className="py-1.5 pe-3">
                        <bdi>{l.label}</bdi>
                        <span className="ms-1.5 text-xs text-muted-foreground">{typeLabel(l.type)}</span>
                      </td>
                      <td className="py-1.5 text-end tabular-nums whitespace-nowrap">{fmt(l.totalA)}</td>
                      <td className="py-1.5 text-end tabular-nums whitespace-nowrap">{fmt(l.totalB)}</td>
                      <td className={`py-1.5 ps-3 text-end tabular-nums whitespace-nowrap font-medium ${differenceTone(l.type, l.diff!) === "good" ? good : bad}`}>
                        {signed(l.diff!)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** What a frozen snapshot planned against what actually happened, for its finished months. */
export function PlanVsActualCard({ data, snapshotLabel, currency }: { data: PlanVsActual; snapshotLabel: string; currency: string }) {
  const tr = useTranslations("forecast.compare");
  const fmt = (v: number | null) => (v == null ? "–" : formatCurrency(v, currency, { decimals: 0 }));
  const plusFmt = (v: number) => ltrIsolate(`${v >= 0 ? "+" : ""}${fmt(v)}`);
  if (data.months.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-1"><CardTitle className="text-base">{tr("planVsActual")}</CardTitle></CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {tr("noneFinished", { label: snapshotLabel })}
          </p>
        </CardContent>
      </Card>
    );
  }
  const t = data.totals;
  return (
    <Card>
      <CardHeader className="pb-1">
        <CardTitle className="text-base">{tr("planVsActual")}</CardTitle>
        <CardDescription>
          {tr("againstWhatHappened", {
            label: snapshotLabel,
            range: data.months.length > 1 ? tr("dashRange", { from: label(data.months[0]), to: label(data.months[data.months.length - 1]) }) : label(data.months[0]),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 text-sm">
          <div>{tr.rich("incomePlanned", { planned: fmt(t.plannedIncome), actual: fmt(t.actualIncome), diff: plusFmt(t.actualIncome - t.plannedIncome), b: (c) => <span className="font-semibold">{c}</span> })}</div>
          <div>{tr.rich("spendingPlanned", { planned: fmt(t.plannedSpending), actual: fmt(t.actualSpending), diff: plusFmt(t.actualSpending - t.plannedSpending), b: (c) => <span className="font-semibold">{c}</span> })}</div>
        </div>
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-muted-foreground"><th className="text-start font-normal">{tr("line")}</th><th className="text-end font-normal">{tr("planned")}</th><th className="text-end font-normal">{tr("actual")}</th><th className="text-end font-normal">{tr("difference")}</th></tr></thead>
          <tbody>
            {data.lines.slice(0, 15).map((l) => (
              <tr key={l.key} className="border-t border-border/40">
                <td className="py-1"><bdi>{l.label}</bdi></td>
                <td className="py-1 text-end tabular-nums">{fmt(l.plannedTotal)}</td>
                <td className="py-1 text-end tabular-nums">{fmt(l.actualTotal)}</td>
                <td className="py-1 text-end tabular-nums">{plusFmt(l.diff)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.skipped > 0 && (
          <p className="text-xs text-muted-foreground">{tr("skipped", { count: data.skipped })}</p>
        )}
      </CardContent>
    </Card>
  );
}
