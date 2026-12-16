/**
 * THE locale registry (client-safe, no imports). Adding a language is:
 *
 *   1. copy `messages/en.json` to `messages/<code>.json` and translate it;
 *   2. add ONE entry below (and one line to `MESSAGE_LOADERS` in
 *      `src/i18n/messages.ts`, which is the same import pattern for every
 *      language and is pinned by `tests/i18n-catalogs.test.ts`).
 *
 * Nothing else reads a hardcoded language list: the Settings picker, the
 * `<html lang dir>` attributes, the number/date formatters, the
 * Accept-Language negotiation and the right-to-left switch all come from here.
 * See docs/localization.md.
 */

export type TextDirection = "ltr" | "rtl";

export interface LocaleDef {
  /** BCP 47 language code; also the catalog file name (`messages/<code>.json`). */
  code: string;
  /** The language's name in itself, shown in the picker. */
  nativeName: string;
  /** The English name, shown under the native name in the picker. */
  englishName: string;
  dir: TextDirection;
  /**
   * The `Intl` locale tag every number and date formatter uses. English keeps
   * `en-CA`, the tag `formatCurrency` always used, so English output is
   * byte-identical. Arabic pins Western digits (`-u-nu-latn`); the calendar is
   * Gregorian by default for `ar`.
   */
  intlTag: string;
  /**
   * CSS variable of a self-hosted font (src/fonts) that carries this script,
   * or null when the picker fonts already cover it. When set, it replaces the
   * UI font for this language (the picker fonts have no glyphs for it).
   */
  font: string | null;
}

export const LOCALES = [
  {
    code: "en",
    nativeName: "English",
    englishName: "English",
    dir: "ltr",
    intlTag: "en-CA",
    font: null,
  },
  {
    code: "ar",
    nativeName: "العربية",
    englishName: "Arabic",
    dir: "rtl",
    intlTag: "ar-u-nu-latn",
    font: "--font-ibm-plex-sans-arabic",
  },
] as const satisfies readonly LocaleDef[];

export type LocaleCode = (typeof LOCALES)[number]["code"];

export const DEFAULT_LOCALE: LocaleCode = "en";

/** Cookie that mirrors `settings.locale` so the server can render in it. */
export const LOCALE_COOKIE = "pf-locale";

/** `settings` key holding a signed-in user's language. */
export const LOCALE_SETTING_KEY = "locale";

export const LOCALE_CODES: readonly LocaleCode[] = LOCALES.map((l) => l.code);

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === "string" && (LOCALE_CODES as readonly string[]).includes(value);
}

export function getLocaleDef(code: string | null | undefined): LocaleDef {
  return LOCALES.find((l) => l.code === code) ?? LOCALES[0];
}

/**
 * Pick the best supported locale from an `Accept-Language` header
 * ("ar-SA,ar;q=0.9,en;q=0.8" → "ar"). Matches on the primary language
 * subtag, highest q first; anything unsupported → null.
 */
export function negotiateLocale(acceptLanguage: string | null | undefined): LocaleCode | null {
  if (!acceptLanguage) return null;
  const ranked = acceptLanguage
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params
        .map((p) => p.trim())
        .find((p) => p.startsWith("q="));
      const weight = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim().toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, i };
    })
    .filter((r) => r.tag && r.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.i - b.i);
  for (const { tag } of ranked) {
    const primary = tag.split("-")[0];
    if (isLocaleCode(primary)) return primary;
  }
  return null;
}
