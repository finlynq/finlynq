/**
 * The locale every shared display formatter uses (client-safe, no React).
 *
 * `formatCurrency`, `formatCompactNumber`, `formatFxRate` and the date helpers
 * in `src/lib/i18n/format.ts` are plain functions called from hundreds of
 * places, so instead of threading a locale through every call they read the
 * active locale from here. `<LocaleSync>` (src/components/locale-sync.tsx)
 * sets it in the browser from the resolved request locale before the app
 * renders. On the server it stays English: the app's money and dates are
 * rendered client-side after data loads, and English is the safe default for
 * the rest (API responses, emails, CSV exports never call this).
 */

import { DEFAULT_LOCALE, getLocaleDef, type LocaleDef } from "./locales";

let active: LocaleDef = getLocaleDef(DEFAULT_LOCALE);

/** Set the formatting locale (browser only; a no-op on the server). */
export function setFormatLocale(code: string): void {
  if (typeof window === "undefined") return;
  active = getLocaleDef(code);
}

/** The active locale's definition (English unless the browser set another). */
export function formatLocale(): LocaleDef {
  return active;
}

/** True while formatting in English: helpers keep their exact legacy output. */
export function isEnglishFormat(): boolean {
  return active.code === DEFAULT_LOCALE;
}

/**
 * The Intl tag to format with. English call sites pass the tag they always
 * used (`en-CA`, `en-US`, or `null` = the browser's own locale) so their
 * output is byte-identical; any other language uses its registry tag.
 */
export function intlTag(englishTag: string | null = active.intlTag): string | undefined {
  if (!isEnglishFormat()) return active.intlTag;
  return englishTag ?? undefined;
}

/** Unicode LEFT-TO-RIGHT ISOLATE ... POP DIRECTIONAL ISOLATE. */
const LRI = "\u2066";
const RLI = "\u2067";
const PDI = "\u2069";

/**
 * Wrap a formatted number in a left-to-right isolate when the UI is
 * right-to-left, so "-$1,234.50" keeps its sign and symbol where they belong
 * wherever the string lands (text, SVG chart labels, tooltips, title
 * attributes). A no-op in left-to-right languages, so English is unchanged.
 */
export function ltrIsolate(text: string): string {
  return active.dir === "rtl" ? `${LRI}${text}${PDI}` : text;
}

/**
 * Isolate text that mixes a number with words of the active language (compact
 * numbers like "17.5 ألف") in that language's own direction, so it reads in
 * order even inside a left-to-right chart. A no-op in left-to-right languages.
 */
export function localeIsolate(text: string): string {
  return active.dir === "rtl" ? `${RLI}${text}${PDI}` : text;
}

/**
 * The arrow for "from X to Y" in the reading direction: "→" in left-to-right
 * languages, "←" in right-to-left ones. English is unchanged.
 */
export function flowArrow(): string {
  return active.dir === "rtl" ? "\u2190" : "\u2192";
}

/** Remove the isolate marks again (for code that parses a formatted value). */
export function stripIsolates(text: string): string {
  return text.replace(/[\u2066-\u2069]/g, "");
}
