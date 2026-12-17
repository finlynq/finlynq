// Pure date-range helpers for the Reports filters. Mirrors the web
// /reports `getPresetRange` exactly (MTD/QTD/YTD/last-month/-quarter/-year/12mo,
// plus the multi-year "5 years" and "All time") so mobile + web show identical
// ranges. No date library — plain Date math.
// `now` is injectable so the preset math is deterministically unit-testable.
//
// Every date is the device's LOCAL calendar day. `toISOString()` is UTC, so
// for a user ahead of UTC (e.g. UTC+10 at 08:00 on the 1st) it returned the
// PREVIOUS day as "today" while the start was built from local components —
// MTD/QTD/YTD came out with start > end.
import { localDateISO } from "../subscriptions";
import type { ReportPeriod } from "../../../../shared/types";
import { tr } from "../../i18n";
import { formatMonthYear } from "../../i18n/format";

export type DateRange = { start: string; end: string };

export interface PresetDef {
  key: string;
  /** Catalog key under `reportDateRangeLib.presets` (translate where it renders). */
  labelKey: string;
}

/** A preset chip's label in the active language. */
export function presetLabel(p: PresetDef): string {
  return tr(`reportDateRangeLib.presets.${p.labelKey}`);
}

// Order shown as chips. "custom" is handled by the picker, not getPresetRange.
export const RANGE_PRESETS: PresetDef[] = [
  { key: "mtd", labelKey: "mtd" },
  { key: "qtd", labelKey: "qtd" },
  { key: "ytd", labelKey: "ytd" },
  { key: "last-month", labelKey: "lastMonth" },
  { key: "last-quarter", labelKey: "lastQuarter" },
  { key: "last-year", labelKey: "lastYear" },
  { key: "last-12", labelKey: "last12" },
  { key: "last-5-years", labelKey: "last5Years" },
  { key: "all-time", labelKey: "allTime" },
];

/** Start of the "All time" range. Mirrors the web's `ALL_TIME_START`. */
export const ALL_TIME_START = "1970-01-01";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** First/last day of a calendar month. month is 0-based. */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * Resolve a preset key to a concrete { start, end } range. Mirrors the web
 * reports page `getPresetRange`. Unknown keys fall through to "last-12".
 */
export function getPresetRange(preset: string, now: Date = new Date()): DateRange {
  const end = localDateISO(now);
  const y = now.getFullYear();
  const m = now.getMonth();

  switch (preset) {
    case "mtd":
      return { start: `${y}-${pad2(m + 1)}-01`, end };
    case "qtd": {
      const qStart = Math.floor(m / 3) * 3;
      return { start: `${y}-${pad2(qStart + 1)}-01`, end };
    }
    case "ytd":
      return { start: `${y}-01-01`, end };
    case "last-month": {
      const lm = m === 0 ? 11 : m - 1;
      const ly = m === 0 ? y - 1 : y;
      const days = lastDayOfMonth(ly, lm);
      return { start: `${ly}-${pad2(lm + 1)}-01`, end: `${ly}-${pad2(lm + 1)}-${pad2(days)}` };
    }
    case "last-quarter": {
      const cq = Math.floor(m / 3);
      const lq = cq === 0 ? 3 : cq - 1;
      const lqy = cq === 0 ? y - 1 : y;
      const qsm = lq * 3;
      const qem = qsm + 2;
      const qed = lastDayOfMonth(lqy, qem);
      return { start: `${lqy}-${pad2(qsm + 1)}-01`, end: `${lqy}-${pad2(qem + 1)}-${pad2(qed)}` };
    }
    case "last-year":
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    case "last-5-years":
      // Five calendar years including the current one, through today.
      return { start: `${y - 4}-01-01`, end };
    case "all-time":
      return { start: ALL_TIME_START, end };
    case "last-12":
    default: {
      // 12 COMPLETE months (web parity): first day of the month 12 months
      // before the current one → last day of the previous month. Date's own
      // month arithmetic handles the year roll-back.
      const startD = new Date(y, m - 12, 1);
      const endD = new Date(y, m, 0); // day 0 of this month = last day of the prior one
      return { start: localDateISO(startD), end: localDateISO(endD) };
    }
  }
}

export interface MonthOption {
  value: string; // "YYYY-MM"
  label: string; // "Jun 2026"
}

/** Last `count` months as picker options, newest first. */
export function recentMonths(count = 36, now: Date = new Date()): MonthOption[] {
  const out: MonthOption[] = [];
  let y = now.getFullYear();
  let m = now.getMonth();
  for (let i = 0; i < count; i++) {
    out.push({ value: `${y}-${pad2(m + 1)}`, label: formatMonthYear(y, m, "short") });
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
  }
  return out;
}

/** First day of a "YYYY-MM" month. */
export function monthStart(ym: string): string {
  return `${ym}-01`;
}

/** Last day of a "YYYY-MM" month. */
export function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map((x) => parseInt(x, 10));
  return `${ym}-${pad2(lastDayOfMonth(y, m - 1))}`;
}

/**
 * The period a trend opens on for a range. A range reaching back four or more
 * calendar years (the "5 years" and "All time" presets, or a custom range that
 * long) broken down monthly is 50+ bars on a phone, so it opens yearly; the
 * period chips stay free to change. Same rule as the web Reports page.
 */
export function defaultTrendPeriod(start: string, end: string): ReportPeriod {
  const years = parseInt(end.slice(0, 4), 10) - parseInt(start.slice(0, 4), 10);
  return years >= 4 ? "yearly" : "monthly";
}

/** Human label for a concrete range, e.g. "Jan 2026 – Jun 2026". */
export function formatRangeLabel(start: string, end: string): string {
  if (start <= ALL_TIME_START) return tr("reportDateRangeLib.allTime");
  const fmt = (d: string) => {
    const [y, m] = d.split("-");
    const mi = parseInt(m, 10) - 1;
    return mi >= 0 && mi <= 11 ? formatMonthYear(parseInt(y, 10), mi, "short") : `${m} ${y}`;
  };
  return tr("reportDateRangeLib.range", { start: fmt(start), end: fmt(end) });
}
