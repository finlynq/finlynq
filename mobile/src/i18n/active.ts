/**
 * The active language for code that is not a React component (formatters,
 * lib helpers, Alert text built in callbacks). `I18nProvider` sets it before
 * the tree renders with a new language; components read it through `useT()`
 * so they also re-render. Mirrors the web's `src/lib/i18n/format-locale.ts`.
 */

import { DEFAULT_LOCALE, getLocaleDef, type LocaleDef } from "./locales";

let active: LocaleDef = getLocaleDef(DEFAULT_LOCALE);

export function setActiveLocale(code: string): void {
  active = getLocaleDef(code);
}

export function activeLocale(): LocaleDef {
  return active;
}

/** True in English: every formatter keeps its exact pre-localization output. */
export function isEnglish(): boolean {
  return active.code === DEFAULT_LOCALE;
}

export function isRtl(): boolean {
  return active.dir === "rtl";
}

/**
 * The Intl tag to format with: in English the tag the call site always used
 * (byte-identical output), in any other language the registry's tag.
 */
export function intlTag(englishTag = "en-CA"): string {
  return isEnglish() ? englishTag : active.intlTag;
}

const LRI = "⁦";
const RLI = "⁧";
const PDI = "⁩";

/**
 * Wrap a formatted number, date or code in a left-to-right isolate when the UI
 * is right-to-left, so "-$1,234.50" keeps its sign and symbol in place inside
 * Arabic or Urdu text. A no-op in left-to-right languages (English unchanged).
 */
export function ltrIsolate(text: string): string {
  return active.dir === "rtl" ? `${LRI}${text}${PDI}` : text;
}

/** Isolate text mixing a number with words ("17.5 ألف") in the language's own direction. */
export function localeIsolate(text: string): string {
  return active.dir === "rtl" ? `${RLI}${text}${PDI}` : text;
}

/** Remove the isolate marks (for code that parses a formatted value back). */
export function stripIsolates(text: string): string {
  return text.replace(/[⁦-⁩]/g, "");
}

/** "→" for "from X to Y" in the reading direction ("←" right to left). */
export function flowArrow(): string {
  return active.dir === "rtl" ? "←" : "→";
}

/** The "go into this row" chevron character: "›", or "‹" right to left. */
export function rowChevron(): string {
  return active.dir === "rtl" ? "‹" : "›";
}

/** The "back" chevron character: "‹", or "›" right to left. */
export function backChevron(): string {
  return active.dir === "rtl" ? "›" : "‹";
}

const DIGIT_BLOCKS = [0x0660, 0x06f0, 0x0966, 0x09e6]; // Arabic-Indic, Persian/Urdu, Devanagari, Bengali

/**
 * Western digits and separators, whatever the phone's Intl did with
 * `-u-nu-latn`. Hermes formats with the platform (ICU on Android, Foundation
 * on iOS), and an older Android may ignore the numbering-system extension and
 * print "١٬٢٣٤٫٥٠". Amounts must read like the bank's statement, so this maps
 * native digits back to 0-9 and the Arabic separators to the Latin ones that
 * `ar-u-nu-latn` uses. Applied to every non-English formatter result.
 */
export function latinDigits(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const block = DIGIT_BLOCKS.find((b) => code >= b && code <= b + 9);
    if (block != null) out += String(code - block);
    else if (ch === "٫") out += "."; // ARABIC DECIMAL SEPARATOR
    else if (ch === "٬") out += ","; // ARABIC THOUSANDS SEPARATOR
    else out += ch;
  }
  return out;
}
