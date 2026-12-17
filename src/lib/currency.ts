import { intlTag, isEnglishFormat, ltrIsolate } from "./i18n/format-locale";

/**
 * Custom symbols for the "dollar family" so CAD renders as `C$` and USD as the
 * bare `$`. `Intl.NumberFormat` can only produce `$` / `CA$` / `CAD` for CAD —
 * never `C$` — so the dollar currencies are formatted as plain decimals with a
 * hand-picked symbol prefix. Every other currency keeps its native Intl symbol
 * (EUR → €, GBP → £, JPY → ¥, …).
 */
const DOLLAR_SYMBOLS: Record<string, string> = {
  USD: "$",
  CAD: "C$",
  AUD: "A$",
  NZD: "NZ$",
  HKD: "HK$",
  SGD: "S$",
  MXN: "MX$",
};

/**
 * ISO 4217 minor-unit count for a currency (VND/JPY/KRW → 0, USD/EUR → 2),
 * read from Intl so zero-decimal currencies don't render a meaningless ".00".
 * Custom / non-ISO codes that Intl rejects fall back to 2.
 *
 * Memoized per code: `formatCurrency` runs for every money cell in every
 * table, and constructing an `Intl.NumberFormat` just to read this back would
 * double its cost.
 */
const decimalsByCurrency = new Map<string, number>();
export function currencyDecimals(currency: string): number {
  const cached = decimalsByCurrency.get(currency);
  if (cached !== undefined) return cached;
  let decimals = 2;
  try {
    decimals =
      new Intl.NumberFormat("en-CA", { style: "currency", currency })
        .resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    // Not a well-formed currency code — keep the 2-decimal default.
  }
  decimalsByCurrency.set(currency, decimals);
  return decimals;
}

/**
 * An amount as the text of a form field (GH #491): padded to the currency's
 * usual decimals, so -6 reads "-6.00" in USD, "-6" in JPY and "-6.000" in KWD.
 * Extra decimals are never cut (a saved 1.2345 stays 1.2345) and text that is
 * not a plain number, or empty, comes back unchanged. No symbol or separators:
 * number fields accept neither.
 */
export function amountInputValue(amount: number | string, currency: string): string {
  const raw = String(amount).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw)) return raw;
  const typedDecimals = raw.split(".")[1]?.length ?? 0;
  const decimals = currencyDecimals(currency);
  return typedDecimals >= decimals ? raw : Number(raw).toFixed(decimals);
}

/**
 * THE money formatter. Formats in the active UI language (en-CA in English,
 * byte-identical to before localization; src/lib/i18n/format-locale.ts). In
 * a right-to-left language the result is wrapped in a left-to-right isolate
 * (`ltrIsolate`), so the sign and symbol stay put inside Arabic text.
 */
export function formatCurrency(
  amount: number,
  currency: string = "USD",
  opts?: { decimals?: number }
): string {
  return ltrIsolate(formatCurrencyRaw(amount, currency, opts));
}

export interface FormatPercentOptions {
  /** Exactly this many decimals (min = max), like `x.toFixed(n)`. */
  decimals?: number;
  /** Fewest decimals (default 0). Ignored when `decimals` is set. */
  minDecimals?: number;
  /**
   * Most decimals (default 20 = "print the digits the number has", like a
   * bare `${x}%`). Ignored when `decimals` is set.
   */
  maxDecimals?: number;
  /**
   * Show a "+" for positive values: `true` = also for zero (the
   * `x >= 0 ? "+" : ""` call sites), `"positive"` = only above zero (the
   * `x > 0 ? "+" : ""` ones). Negative values always carry their minus.
   */
  signed?: boolean | "positive";
  /**
   * Digit grouping ("1,234%"). Default: off in English (the old strings never
   * grouped), on in other languages. Pass `true` where the number used to go
   * through an ICU `{arg}` (next-intl groups numbers).
   */
  grouping?: boolean;
}

/**
 * Move the decimal point two places left on the number's shortest decimal
 * text ("36.62" → "0.3662") instead of dividing (36.62 / 100 is
 * 0.36619999999999997, which Intl would print as "36.619999999999997%").
 * Returned as a decimal string, which Intl formats exactly (an older engine
 * reads it as a number, which is still the shortest double for it).
 */
function percentToFraction(value: number): `${number}` {
  const text = String(Math.abs(value));
  if (!/^\d+(\.\d+)?$/.test(text)) return `${value / 100}`; // exponent form: rare, divide
  const [int, frac = ""] = text.split(".");
  const digits = int + frac;
  const point = int.length - 2;
  const shifted = point <= 0
    ? `0.${"0".repeat(-point)}${digits}`
    : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return `${value < 0 || Object.is(value, -0) ? "-" : ""}${shifted}` as `${number}`;
}

/**
 * THE percentage formatter for anything the UI shows. `value` is in percent
 * units (36.62 means 36.62%). Formats in the active UI language ("36,62 %" in
 * German, "%36,62" in Turkish) and, like `formatCurrency`, wraps the result in
 * a left-to-right isolate in a right-to-left language. English output equals
 * the old hand-built strings (`${x.toFixed(2)}%`): no digit grouping, "+" by
 * the `signed` rule (pinned in tests/format-percent.test.ts).
 */
export function formatPercent(value: number, opts: FormatPercentOptions = {}): string {
  const v = value === 0 ? 0 : value; // -0 prints like 0, as toFixed does
  const min = opts.decimals ?? opts.minDecimals ?? 0;
  const max = Math.max(min, opts.decimals ?? opts.maxDecimals ?? 20);
  const plus = (opts.signed === true && v >= 0) || (opts.signed === "positive" && v > 0);
  const text = new Intl.NumberFormat(intlTag(), {
    style: "percent",
    minimumFractionDigits: min,
    maximumFractionDigits: max,
    useGrouping: opts.grouping ?? !isEnglishFormat(),
    signDisplay: plus ? "always" : "auto",
  }).format(percentToFraction(
    // Round the way the old `toFixed` strings did (binary, so 1.005 → "1.00"),
    // which keeps English byte-identical even on ties; "-0.00" stays "-0.00".
    opts.decimals != null ? Number(v.toFixed(opts.decimals)) : v,
  ));
  return ltrIsolate(text);
}

/** True when `amount` prints as zero at `decimals` places (also true for -0). */
export function roundsToZero(amount: number, decimals: number): boolean {
  return Math.abs(amount) < 0.5 * 10 ** -decimals;
}

function formatCurrencyRaw(
  amount: number,
  currency: string = "USD",
  opts?: { decimals?: number }
): string {
  const decimals = opts?.decimals ?? currencyDecimals(currency);
  // GH #536: an amount that rounds to zero at the shown decimals (a stored
  // -0, or -0.001 left over from a sum) is zero, never "-$0.00".
  if (roundsToZero(amount, decimals)) amount = 0;
  const symbol = DOLLAR_SYMBOLS[currency];
  if (symbol) {
    const num = new Intl.NumberFormat(intlTag(), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Math.abs(amount));
    return `${amount < 0 ? "-" : ""}${symbol}${num}`;
  }
  try {
    return new Intl.NumberFormat(intlTag(), {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch {
    // Custom / non-ISO-4217 currency code. Users can add arbitrary 3-4 letter
    // codes via Settings → "Currencies you use" (+ a custom FX rate), and
    // `Intl.NumberFormat({ style: "currency", currency })` throws
    // `RangeError: Invalid currency code` for codes that aren't well-formed
    // ISO 4217 (e.g. a 4-letter "TEST"). Fall back to a plain decimal with the
    // code as a prefix so a custom-currency row never crashes the page.
    const num = new Intl.NumberFormat(intlTag(), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(Math.abs(amount));
    const code = (currency || "").trim().toUpperCase();
    return `${amount < 0 ? "-" : ""}${code ? `${code} ` : ""}${num}`;
  }
}

/**
 * Returns the appropriate number of decimal places for a magnitude-adaptive
 * display of a numeric value (currency amount or quantity):
 *   |value| > 10        → 0 decimals  (large amounts — no fractional noise)
 *   0.1 ≤ |value| ≤ 10 → 2 decimals  (mid-range — standard precision)
 *   |value| < 0.1       → 3 decimals  (small values — need extra precision)
 *
 * Used by `formatCurrencyAdaptive` and the quantity formatter in the
 * All Holdings table (FINLYNQ-244). CSV exports stay at full precision.
 */
export function magnitudeDecimals(value: number): 0 | 2 | 3 {
  const abs = Math.abs(value);
  if (abs > 10) return 0;
  if (abs >= 0.1) return 2;
  return 3;
}

/**
 * Format a currency amount with magnitude-adaptive decimal places.
 * Wraps `formatCurrency` — chooses decimals via `magnitudeDecimals(value)`.
 * Keep CSV exports and other precision-sensitive surfaces on `formatCurrency`
 * directly (do NOT route those through this helper).
 */
export function formatCurrencyAdaptive(value: number, currency: string): string {
  return formatCurrency(value, currency, { decimals: magnitudeDecimals(value) });
}

export function formatNumber(amount: number): string {
  return new Intl.NumberFormat(intlTag(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDate(date: string): string {
  return new Date(date + "T00:00:00").toLocaleDateString(intlTag(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function getMonthLabel(month: string): string {
  const [year, m] = month.split("-");
  const date = new Date(parseInt(year), parseInt(m) - 1);
  return date.toLocaleDateString(intlTag(), { year: "numeric", month: "short" });
}
