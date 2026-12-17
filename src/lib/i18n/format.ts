/**
 * Shared locale-aware date and number display (client-safe).
 *
 * Every display call that used `toLocaleDateString` / `toLocaleTimeString` /
 * `toLocaleString` goes through these instead. Each takes the English tag the
 * call site used before (`"en-CA"`, `"en-US"`, or `null` for the
 * browser's own locale), so English output is byte-identical; in any other
 * language the registry's Intl tag is used (Arabic: `ar-u-nu-latn`, Western
 * digits, Gregorian calendar).
 *
 * These return plain strings. Wrap them in `<Ltr>` (src/components/ltr.tsx)
 * when they sit inside right-to-left text, so "-$1,234.50" or "2026-03-05"
 * never has its sign or separators reordered.
 */

import { intlTag } from "./format-locale";

type DateInput = Date | string | number;

function toDate(value: DateInput): Date {
  if (value instanceof Date) return value;
  // A bare YYYY-MM-DD is a calendar day, not UTC midnight.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00`);
  }
  return new Date(value);
}

/** `date.toLocaleDateString(tag, opts)` in the active language. */
export function formatDateLocale(
  value: DateInput,
  opts?: Intl.DateTimeFormatOptions,
  englishTag: string | null = "en-CA",
): string {
  return toDate(value).toLocaleDateString(intlTag(englishTag), opts);
}

/** `date.toLocaleTimeString(tag, opts)` in the active language. */
export function formatTimeLocale(
  value: DateInput,
  opts?: Intl.DateTimeFormatOptions,
  englishTag: string | null = "en-CA",
): string {
  return toDate(value).toLocaleTimeString(intlTag(englishTag), opts);
}

/** `date.toLocaleString(tag, opts)` (date and time) in the active language. */
export function formatDateTimeLocale(
  value: DateInput,
  opts?: Intl.DateTimeFormatOptions,
  englishTag: string | null = "en-CA",
): string {
  return toDate(value).toLocaleString(intlTag(englishTag), opts);
}

/** `n.toLocaleString(tag, opts)` for a plain number in the active language. */
export function formatNumberLocale(
  value: number,
  opts?: Intl.NumberFormatOptions,
  englishTag: string | null = "en-CA",
): string {
  return value.toLocaleString(intlTag(englishTag), opts);
}

/** A localized month name list (January..December or the active language's). */
export function monthNames(
  style: "long" | "short" = "long",
  englishTag: string | null = "en-CA",
): string[] {
  const fmt = new Intl.DateTimeFormat(intlTag(englishTag), { month: style });
  return Array.from({ length: 12 }, (_, m) => fmt.format(new Date(2000, m, 1)));
}

/** Localized weekday names, Sunday first. */
export function weekdayNames(
  style: "long" | "short" | "narrow" = "short",
  englishTag: string | null = "en-CA",
): string[] {
  const fmt = new Intl.DateTimeFormat(intlTag(englishTag), { weekday: style });
  // 2000-01-02 was a Sunday.
  return Array.from({ length: 7 }, (_, d) => fmt.format(new Date(2000, 0, 2 + d)));
}
