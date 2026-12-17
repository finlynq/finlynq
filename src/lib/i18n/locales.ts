/**
 * THE locale registry (client-safe; one type-only import). Adding a language is:
 *
 *   1. copy `messages/en.json` to `messages/<code>.json` and translate it
 *      (keys you haven't reached yet can be left out: they show in English);
 *   2. add ONE entry below.
 *
 * Nothing else reads a hardcoded language list: the Settings picker, the
 * `<html lang dir>` attributes, the number/date formatters, the
 * Accept-Language negotiation, the right-to-left switch and the font picker's
 * per-language list all come from here.
 * See docs/localization.md.
 */

import type { FontKey, FontLocale, FontScript } from "@/lib/fonts/registry";

export type TextDirection = "ltr" | "rtl";

export interface LocaleDef extends FontLocale {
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
   * Scripts a UI font must cover to be offered in this language's font picker
   * (src/lib/fonts/registry.ts). For Chinese, Japanese and Korean only
   * `latin`: their characters come from `fontFallback`, never a picker font.
   */
  scripts: readonly FontScript[];
  /** Languages in one group share the stored font choice (`pf-font`). */
  fontGroup: string;
  /** The UI font until the person picks one; must cover `scripts`. */
  defaultFont: FontKey;
  /**
   * System fonts (a CSS font-family list) appended AFTER the UI font, for a
   * script nobody self-hosts (Chinese: the fonts are several megabytes each).
   * Latin text and digits keep the picker font; the script's characters fall
   * through to these.
   */
  fontFallback: string | null;
  /** Shown as "Beta" in the language picker until the translation is reviewed. */
  beta: boolean;
}

/*
 * System fonts per script (macOS/iOS, Windows, Linux/Android), for scripts
 * nobody self-hosts here: CJK fonts are several megabytes each. Hindi and
 * Bengali fonts are self-hosted (src/fonts) instead.
 */
const CJK_SC_FONTS =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "WenQuanYi Micro Hei", sans-serif';
const CJK_TC_FONTS =
  '"PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", sans-serif';
const JA_FONTS =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Yu Gothic", "Meiryo", "Noto Sans CJK JP", "Noto Sans JP", sans-serif';
const KO_FONTS = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR", sans-serif';

export const LOCALES = [
  {
    code: "en",
    nativeName: "English",
    englishName: "English",
    dir: "ltr",
    intlTag: "en-CA",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: false,
  },
  {
    code: "ar",
    nativeName: "العربية",
    englishName: "Arabic",
    dir: "rtl",
    intlTag: "ar-u-nu-latn",
    scripts: ["latin", "arabic"],
    fontGroup: "arabic",
    defaultFont: "ibm-plex-sans-arabic",
    fontFallback: null,
    beta: true,
  },
  {
    code: "fr",
    nativeName: "Français",
    englishName: "French",
    dir: "ltr",
    intlTag: "fr-FR",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "es",
    nativeName: "Español",
    englishName: "Spanish",
    dir: "ltr",
    intlTag: "es",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "pt-BR",
    nativeName: "Português (Brasil)",
    englishName: "Portuguese (Brazil)",
    dir: "ltr",
    intlTag: "pt-BR",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "de",
    nativeName: "Deutsch",
    englishName: "German",
    dir: "ltr",
    intlTag: "de-DE",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "ru",
    nativeName: "Русский",
    englishName: "Russian",
    dir: "ltr",
    intlTag: "ru-RU",
    scripts: ["latin", "cyrillic"],
    fontGroup: "cyrillic",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "zh-Hans",
    nativeName: "简体中文",
    englishName: "Chinese (Simplified)",
    dir: "ltr",
    intlTag: "zh-Hans-CN",
    scripts: ["latin"],
    fontGroup: "cjk",
    defaultFont: "geist",
    fontFallback: CJK_SC_FONTS,
    beta: true,
  },
  {
    code: "zh-Hant",
    nativeName: "繁體中文",
    englishName: "Chinese (Traditional)",
    dir: "ltr",
    intlTag: "zh-Hant-TW",
    scripts: ["latin"],
    fontGroup: "cjk",
    defaultFont: "geist",
    fontFallback: CJK_TC_FONTS,
    beta: true,
  },
  {
    code: "ja",
    nativeName: "日本語",
    englishName: "Japanese",
    dir: "ltr",
    intlTag: "ja-JP",
    scripts: ["latin"],
    fontGroup: "cjk",
    defaultFont: "geist",
    fontFallback: JA_FONTS,
    beta: true,
  },
  {
    code: "ko",
    nativeName: "한국어",
    englishName: "Korean",
    dir: "ltr",
    intlTag: "ko-KR",
    scripts: ["latin"],
    fontGroup: "cjk",
    defaultFont: "geist",
    fontFallback: KO_FONTS,
    beta: true,
  },
  {
    code: "id",
    nativeName: "Bahasa Indonesia",
    englishName: "Indonesian",
    dir: "ltr",
    intlTag: "id-ID",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "ms",
    nativeName: "Bahasa Melayu",
    englishName: "Malay",
    dir: "ltr",
    intlTag: "ms-MY",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "fil",
    nativeName: "Filipino",
    englishName: "Filipino",
    dir: "ltr",
    intlTag: "fil-PH",
    scripts: ["latin"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "hi",
    nativeName: "हिन्दी",
    englishName: "Hindi",
    dir: "ltr",
    intlTag: "hi-IN-u-nu-latn",
    scripts: ["latin", "devanagari"],
    fontGroup: "devanagari",
    defaultFont: "noto-sans-devanagari",
    fontFallback: null,
    beta: true,
  },
  {
    code: "bn",
    nativeName: "বাংলা",
    englishName: "Bengali",
    dir: "ltr",
    // Western digits, like Arabic: amounts must read the same as the bank's.
    intlTag: "bn-BD-u-nu-latn",
    scripts: ["latin", "bengali"],
    fontGroup: "bengali",
    defaultFont: "noto-sans-bengali",
    fontFallback: null,
    beta: true,
  },
  {
    code: "ur",
    nativeName: "اردو",
    englishName: "Urdu",
    dir: "rtl",
    intlTag: "ur-PK-u-nu-latn",
    scripts: ["latin", "arabic"],
    fontGroup: "urdu",
    defaultFont: "ibm-plex-sans-arabic",
    fontFallback: null,
    beta: true,
  },
  {
    code: "tr",
    nativeName: "Türkçe",
    englishName: "Turkish",
    dir: "ltr",
    intlTag: "tr-TR",
    scripts: ["latin", "latin-ext"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
  },
  {
    code: "pl",
    nativeName: "Polski",
    englishName: "Polish",
    dir: "ltr",
    intlTag: "pl-PL",
    scripts: ["latin", "latin-ext"],
    fontGroup: "latin",
    defaultFont: "geist",
    fontFallback: null,
    beta: true,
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
 * The value for `--font-locale` on <html> (null = the picker font as is): the
 * picker font followed by system fonts for a script nobody self-hosts (CJK).
 * Used by the layout and by LocaleSync.
 */
export function localeFontFamily(def: LocaleDef): string | null {
  if (def.fontFallback) return `var(--font-sans), ${def.fontFallback}`;
  return null;
}

/** Traditional-Chinese tags, which must be answered with Traditional, never Simplified. */
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/;

/** Older or alternative tags browsers still send for a registry language. */
const TAG_ALIASES: Record<string, string> = { tl: "fil", in: "id" };

/** One Accept-Language tag → a registry code: exact match, else same language. */
function matchTag(tag: string): LocaleCode | null {
  const exact = LOCALES.find((l) => l.code.toLowerCase() === tag);
  if (exact) return exact.code;
  if (TRADITIONAL_CHINESE.test(tag)) return "zh-Hant";
  const head = tag.split("-")[0];
  const primary = TAG_ALIASES[head] ?? head;
  const same = LOCALES.find((l) => l.code.toLowerCase().split("-")[0] === primary);
  return same ? same.code : null;
}

/**
 * Pick the best supported locale from an `Accept-Language` header
 * ("ar-SA,ar;q=0.9,en;q=0.8" → "ar"). Highest q first; a tag matches a
 * registry code exactly or by its language ("pt-PT" → "pt-BR", "zh-CN" →
 * "zh-Hans", "zh-TW" → "zh-Hant"); anything unsupported → null.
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
    const code = matchTag(tag);
    if (code) return code;
  }
  return null;
}
