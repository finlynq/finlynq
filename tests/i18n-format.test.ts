/**
 * Locale-aware display formatting (docs/localization.md, Phase 2).
 *
 * English output is byte-identical to before localization (the formatters'
 * own tests pin the exact strings); here: the same helpers in Arabic use
 * `ar-u-nu-latn` (Western digits), and switching back restores English.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatCurrency, formatDate, getMonthLabel } from "@/lib/currency";
import { formatCompactNumber } from "@/lib/utils/number";
import { formatFxRate } from "@/lib/fx/rate-view";
import { intlTag, isEnglishFormat, setFormatLocale, stripIsolates } from "@/lib/i18n/format-locale";
import { formatDateLocale, monthNames, weekdayNames } from "@/lib/i18n/format";

const g = globalThis as { window?: unknown };
let hadWindow = false;

beforeEach(() => {
  hadWindow = "window" in g;
  if (!hadWindow) g.window = {};
});
afterEach(() => {
  setFormatLocale("en");
  if (!hadWindow) delete g.window;
});

describe("English stays as it was", () => {
  it("keeps the legacy tags and strings", () => {
    setFormatLocale("en");
    expect(isEnglishFormat()).toBe(true);
    expect(intlTag()).toBe("en-CA");
    expect(intlTag("en-US")).toBe("en-US");
    expect(intlTag(null)).toBeUndefined(); // the browser's own locale, as before
    expect(formatCurrency(-1234.5, "USD")).toBe("-$1,234.50");
    expect(formatCurrency(1234.5, "EUR")).toBe(new Intl.NumberFormat("en-CA", { style: "currency", currency: "EUR" }).format(1234.5));
    expect(formatCompactNumber(1_240_000)).toBe("1.2m");
    expect(formatFxRate(18039.2, "USD", "IDR", false)).toBe("1 USD = 18,039.2 IDR");
    expect(formatDate("2026-03-05")).toBe(new Date("2026-03-05T00:00:00").toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" }));
  });

  it("the server never switches language (no window)", () => {
    const w = g.window;
    delete g.window;
    setFormatLocale("ar");
    expect(isEnglishFormat()).toBe(true);
    g.window = w;
  });
});

describe("Arabic", () => {
  beforeEach(() => setFormatLocale("ar"));

  it("formats with Western digits", () => {
    expect(intlTag("en-US")).toBe("ar-u-nu-latn");
    expect(intlTag(null)).toBe("ar-u-nu-latn");
    // Dollar family keeps its hand-picked symbol prefix; digits stay 0-9.
    expect(formatCurrency(-1234.5, "USD")).toBe("\u2066-$1,234.50\u2069");
    expect(stripIsolates(formatCurrency(-1234.5, "USD"))).toBe("-$1,234.50");
    const eur = formatCurrency(1234.5, "EUR");
    expect(eur).toMatch(/1,234\.50/);
    expect(eur).toContain("€");
    expect(eur).not.toMatch(/[٠-٩]/);
  });

  it("uses the language's compact numbers, month and weekday names", () => {
    expect(stripIsolates(formatCompactNumber(1_240_000))).toBe(new Intl.NumberFormat("ar-u-nu-latn", { notation: "compact", maximumFractionDigits: 1 }).format(1_240_000));
    expect(formatCompactNumber(1_240_000)).not.toBe("1.2m");
    // Number + Arabic word: isolated right to left so "1.2 مليون" reads in order in an LTR chart.
    expect(formatCompactNumber(1_240_000).startsWith("\u2067")).toBe(true);
    expect(getMonthLabel("2026-03")).toContain("2026");
    expect(getMonthLabel("2026-03")).toContain("مارس");
    expect(formatDateLocale("2026-03-05", { year: "numeric", month: "short", day: "numeric" })).toContain("مارس");
    expect(monthNames("long")[0]).toBe("يناير");
    expect(weekdayNames("long")[0]).toBe("الأحد");
  });

  it("FX rates keep Western digits", () => {
    const rate = formatFxRate(1.35, "USD", "CAD", false);
    expect(rate.startsWith("\u2066") && rate.endsWith("\u2069")).toBe(true);
    expect(stripIsolates(rate)).toMatch(/^1 USD = .*1\.35.* CAD$/);
  });

  it("switching back restores English exactly", () => {
    setFormatLocale("en");
    expect(formatCompactNumber(1_240_000)).toBe("1.2m");
    expect(monthNames("short")[0]).toBe("Jan");
  });
});
