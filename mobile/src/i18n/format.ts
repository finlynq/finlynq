/**
 * Language-aware numbers, percentages and dates for the phone.
 *
 * English keeps every string exactly as before localization (the helpers
 * take the English output as a function or keep the old code path), pinned by
 * `__tests__/i18nFormat.test.ts`. Any other language formats with the
 * registry's Intl tag, the same tag and options as the web, so a figure reads
 * the same in both apps (the test compares with the web's output under
 * Node's full ICU), then:
 *   - `latinDigits` forces Western digits whatever the phone's Intl did with
 *     `-u-nu-latn` (Hermes formats with Android ICU / iOS Foundation);
 *   - `ltrIsolate` keeps signs and symbols in place inside Arabic/Urdu text.
 *
 * What Hermes offers (checked against the Hermes Intl docs, RN 0.81): Intl.
 * NumberFormat, Intl.DateTimeFormat, Intl.Collator and the toLocale*String
 * methods, backed by the platform. NOT Intl.PluralRules (plural.ts has the
 * CLDR rules), RelativeTimeFormat, ListFormat or DisplayNames. Compact
 * notation is not relied on: compact amounts use COMPACT_UNITS below.
 */

import { intlTag, isEnglish, latinDigits, localeIsolate, ltrIsolate, activeLocale } from "./active";

type DateInput = Date | string | number;

function toDate(value: DateInput): Date {
  if (value instanceof Date) return value;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00`);
  return new Date(value);
}

/**
 * A date in the active language. `english` is the exact string the screen
 * showed before (kept byte-identical); other languages use Intl with `opts`.
 */
export function formatDateLocale(
  value: DateInput,
  opts: Intl.DateTimeFormatOptions,
  english: (d: Date) => string,
): string {
  const d = toDate(value);
  if (isEnglish()) return english(d);
  try {
    return ltrIsolateDate(latinDigits(d.toLocaleDateString(intlTag(), opts)));
  } catch {
    return english(d);
  }
}

/** Time of day in the active language (English unchanged). */
export function formatTimeLocale(
  value: DateInput,
  opts: Intl.DateTimeFormatOptions,
  english: (d: Date) => string,
): string {
  const d = toDate(value);
  if (isEnglish()) return english(d);
  try {
    return latinDigits(d.toLocaleTimeString(intlTag(), opts));
  } catch {
    return english(d);
  }
}

/** A date written with words stays in the language's direction; numeric parts are fine either way. */
function ltrIsolateDate(text: string): string {
  return /^[\d\s./-]+$/.test(text) ? ltrIsolate(text) : text;
}

const EN_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_WEEKDAYS_NARROW = ["S", "M", "T", "W", "T", "F", "S"];

/** Month names, January first: the English tables the phone always used, or the language's. */
export function monthNames(style: "long" | "short" = "long"): string[] {
  if (isEnglish()) return style === "long" ? EN_MONTHS_LONG : EN_MONTHS_SHORT;
  try {
    const fmt = new Intl.DateTimeFormat(intlTag(), { month: style });
    return Array.from({ length: 12 }, (_, m) => fmt.format(new Date(2000, m, 15)));
  } catch {
    return style === "long" ? EN_MONTHS_LONG : EN_MONTHS_SHORT;
  }
}

/** Weekday names, Sunday first. */
export function weekdayNames(style: "short" | "narrow" = "short"): string[] {
  if (isEnglish()) return style === "short" ? EN_WEEKDAYS_SHORT : EN_WEEKDAYS_NARROW;
  try {
    const fmt = new Intl.DateTimeFormat(intlTag(), { weekday: style });
    // 2000-01-02 was a Sunday.
    return Array.from({ length: 7 }, (_, d) => fmt.format(new Date(2000, 0, 2 + d)));
  } catch {
    return style === "short" ? EN_WEEKDAYS_SHORT : EN_WEEKDAYS_NARROW;
  }
}

/** "March 2026" / "Mar 2026" in the active language (English: the old "Month YYYY"). */
export function formatMonthYear(year: number, monthIndex: number, style: "long" | "short" = "long"): string {
  if (isEnglish()) return `${(style === "long" ? EN_MONTHS_LONG : EN_MONTHS_SHORT)[monthIndex]} ${year}`;
  return formatDateLocale(new Date(year, monthIndex, 15), { year: "numeric", month: style }, () => "");
}

/** A plain number in the active language ("1,234.5" / "1.234,5"); English as `english`. */
export function formatNumberLocale(
  value: number,
  opts: Intl.NumberFormatOptions = {},
  english: (n: number) => string = (n) => n.toLocaleString("en-CA", opts),
): string {
  if (isEnglish()) return english(value);
  try {
    return ltrIsolate(latinDigits(new Intl.NumberFormat(intlTag(), opts).format(value)));
  } catch {
    return english(value);
  }
}

export interface FormatPercentOptions {
  /** Exactly this many decimals, like `x.toFixed(n)`. */
  decimals?: number;
  /** `true`: "+" also for zero (`x >= 0`), `"positive"`: only above zero. */
  signed?: boolean | "positive";
}

/**
 * THE percentage formatter: `value` is in percent units (36.62 → "36.62%").
 * English is the old `${sign}${x.toFixed(n)}%`; other languages use Intl's
 * percent style ("36,62 %" in German, "%36,62" in Turkish).
 */
export function formatPercent(value: number, opts: FormatPercentOptions = {}): string {
  const v = value === 0 ? 0 : value;
  const plus = (opts.signed === true && v >= 0) || (opts.signed === "positive" && v > 0);
  if (isEnglish()) {
    const body = opts.decimals != null ? v.toFixed(opts.decimals) : String(v);
    return `${plus ? "+" : ""}${body}%`;
  }
  const rounded = opts.decimals != null ? Number(v.toFixed(opts.decimals)) : v;
  try {
    const text = new Intl.NumberFormat(intlTag(), {
      style: "percent",
      minimumFractionDigits: opts.decimals ?? 0,
      maximumFractionDigits: opts.decimals ?? 20,
      useGrouping: true, // like the web: grouped outside English ("1.234,5 %")
      signDisplay: plus ? "always" : "auto",
    }).format(rounded / 100);
    return ltrIsolate(latinDigits(text));
  } catch {
    return `${plus ? "+" : ""}${opts.decimals != null ? v.toFixed(opts.decimals) : v}%`;
  }
}

/**
 * Compact amounts ("39.9k" in English) per language: [exponent, divisor,
 * pattern] for 10^3 to 10^9, from CLDR's short compact patterns (Node's full
 * ICU; regenerate with `node scripts/i18n/compact-units.js`, pinned by
 * __tests__/i18nFormat.test.ts). A table, not `notation: "compact"`, which
 * Hermes does not promise. The units differ by language: Hindi, Bengali and
 * Urdu count in lakh (10^5) and crore (10^7); Chinese, Japanese and Korean in
 * 万 (10^4) and 億 (10^8); German, Chinese and Japanese write thousands in full.
 */
export const COMPACT_UNITS: Record<string, [number, number, string][]> = {
  "ar": [[3,1000,"{n} ألف"],[4,1000,"{n} ألف"],[5,1000,"{n} ألف"],[6,1000000,"{n} مليون"],[7,1000000,"{n} مليون"],[8,1000000,"{n} مليون"],[9,1000000000,"{n} مليار"]],
  "fr": [[3,1000,"{n} k"],[4,1000,"{n} k"],[5,1000,"{n} k"],[6,1000000,"{n} M"],[7,1000000,"{n} M"],[8,1000000,"{n} M"],[9,1000000000,"{n} Md"]],
  "es": [[3,1000,"{n} mil"],[4,1000,"{n} mil"],[5,1000,"{n} mil"],[6,1000000,"{n} M"],[7,1000000,"{n} M"],[8,1000000,"{n} M"],[9,1000000,"{n} M"]],
  "pt-BR": [[3,1000,"{n} mil"],[4,1000,"{n} mil"],[5,1000,"{n} mil"],[6,1000000,"{n} mi"],[7,1000000,"{n} mi"],[8,1000000,"{n} mi"],[9,1000000000,"{n} bi"]],
  "de": [[3,1,"{n}"],[4,1,"{n}"],[5,1,"{n}"],[6,1000000,"{n} Mio."],[7,1000000,"{n} Mio."],[8,1000000,"{n} Mio."],[9,1000000000,"{n} Mrd."]],
  "ru": [[3,1000,"{n} тыс."],[4,1000,"{n} тыс."],[5,1000,"{n} тыс."],[6,1000000,"{n} млн"],[7,1000000,"{n} млн"],[8,1000000,"{n} млн"],[9,1000000000,"{n} млрд"]],
  "zh-Hans": [[3,1,"{n}"],[4,10000,"{n}万"],[5,10000,"{n}万"],[6,10000,"{n}万"],[7,10000,"{n}万"],[8,100000000,"{n}亿"],[9,100000000,"{n}亿"]],
  "zh-Hant": [[3,1,"{n}"],[4,10000,"{n}萬"],[5,10000,"{n}萬"],[6,10000,"{n}萬"],[7,10000,"{n}萬"],[8,100000000,"{n}億"],[9,100000000,"{n}億"]],
  "ja": [[3,1,"{n}"],[4,10000,"{n}万"],[5,10000,"{n}万"],[6,10000,"{n}万"],[7,10000,"{n}万"],[8,100000000,"{n}億"],[9,100000000,"{n}億"]],
  "ko": [[3,1000,"{n}천"],[4,10000,"{n}만"],[5,10000,"{n}만"],[6,10000,"{n}만"],[7,10000,"{n}만"],[8,100000000,"{n}억"],[9,100000000,"{n}억"]],
  "id": [[3,1000,"{n} rb"],[4,1000,"{n} rb"],[5,1000,"{n} rb"],[6,1000000,"{n} jt"],[7,1000000,"{n} jt"],[8,1000000,"{n} jt"],[9,1000000000,"{n} M"]],
  "ms": [[3,1000,"{n}K"],[4,1000,"{n}K"],[5,1000,"{n}K"],[6,1000000,"{n}J"],[7,1000000,"{n}J"],[8,1000000,"{n}J"],[9,1000000000,"{n}B"]],
  "fil": [[3,1000,"{n}K"],[4,1000,"{n}K"],[5,1000,"{n}K"],[6,1000000,"{n}M"],[7,1000000,"{n}M"],[8,1000000,"{n}M"],[9,1000000000,"{n}B"]],
  "hi": [[3,1000,"{n} हज़ार"],[4,1000,"{n} हज़ार"],[5,100000,"{n} लाख"],[6,100000,"{n} लाख"],[7,10000000,"{n} क॰"],[8,10000000,"{n} क॰"],[9,1000000000,"{n} अ॰"]],
  "bn": [[3,1000,"{n} হা"],[4,1000,"{n} হা"],[5,100000,"{n} লা"],[6,100000,"{n} লা"],[7,10000000,"{n} কো"],[8,10000000,"{n} কো"],[9,10000000,"{n} কো"]],
  "ur": [[3,1000,"{n} ہزار"],[4,1000,"{n} ہزار"],[5,100000,"{n} لاکھ"],[6,100000,"{n} لاکھ"],[7,10000000,"{n} کروڑ"],[8,10000000,"{n} کروڑ"],[9,1000000000,"{n} ارب"]],
  "tr": [[3,1000,"{n} B"],[4,1000,"{n} B"],[5,1000,"{n} B"],[6,1000000,"{n} Mn"],[7,1000000,"{n} Mn"],[8,1000000,"{n} Mn"],[9,1000000000,"{n} Mr"]],
  "pl": [[3,1000,"{n} tys."],[4,1000,"{n} tys."],[5,1000,"{n} tys."],[6,1000000,"{n} mln"],[7,1000000,"{n} mln"],[8,1000000,"{n} mln"],[9,1000000000,"{n} mld"]],
};

/**
 * The compact form of a non-negative amount (1,000 or more) in the active,
 * non-English language: "39.900" in German, "4万" in Japanese, "1.5 लाख" in
 * Hindi. English callers keep their own k/M code.
 */
export function compactNumber(abs: number): string {
  const rows = COMPACT_UNITS[activeLocale().code] ?? COMPACT_UNITS.fr;
  const e = Math.min(9, Math.max(3, Math.floor(Math.log10(Math.max(abs, 1)))));
  const [, div, pattern] = rows.find((r) => r[0] === e) ?? rows[0];
  const n = latinDigits(
    new Intl.NumberFormat(intlTag(), { maximumFractionDigits: div === 1 ? 0 : 1 }).format(abs / div),
  );
  return localeIsolate(pattern.replace("{n}", n));
}

export { ltrIsolate } from "./active";
