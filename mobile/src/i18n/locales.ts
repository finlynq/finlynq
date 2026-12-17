/**
 * THE phone's locale registry. Adding a language is:
 *
 *   1. add `src/i18n/messages/<code>.json` (keys left out show in English);
 *   2. add ONE entry below, and the catalog's line in `catalogs.ts`;
 *   3. the same language must already exist on the web (pf-app
 *      `src/lib/i18n/locales.ts`): the account setting is shared.
 *
 * MIRRORED from the web registry (code, names, direction, Intl tag, Beta),
 * not imported: the web file also carries the web's font picker data, and
 * Metro would have to bundle a file from outside the app. The mirror is pinned
 * field by field by `__tests__/i18nLocales.test.ts`, so the two cannot drift.
 * See docs/localization.md ("Phone app").
 */

export type TextDirection = "ltr" | "rtl";

export interface LocaleDef {
  /** BCP 47 code; also the catalog file name and the value of `settings.locale`. */
  code: string;
  /** The language's name in itself, shown in the picker. */
  nativeName: string;
  /** The English name, shown under the native name in the picker. */
  englishName: string;
  dir: TextDirection;
  /**
   * The `Intl` tag the formatters use. English keeps `en-CA`, the tag the phone
   * always used, so English output is byte-identical. Arabic, Urdu, Hindi and
   * Bengali pin Western digits (`-u-nu-latn`).
   */
  intlTag: string;
  /** Shown as "Beta" in the picker until a native speaker reviews it. */
  beta: boolean;
}

export const LOCALES = [
  { code: "en", nativeName: "English", englishName: "English", dir: "ltr", intlTag: "en-CA", beta: false },
  { code: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl", intlTag: "ar-u-nu-latn", beta: true },
  { code: "fr", nativeName: "Français", englishName: "French", dir: "ltr", intlTag: "fr-FR", beta: true },
  { code: "es", nativeName: "Español", englishName: "Spanish", dir: "ltr", intlTag: "es", beta: true },
  { code: "pt-BR", nativeName: "Português (Brasil)", englishName: "Portuguese (Brazil)", dir: "ltr", intlTag: "pt-BR", beta: true },
  { code: "de", nativeName: "Deutsch", englishName: "German", dir: "ltr", intlTag: "de-DE", beta: true },
  { code: "ru", nativeName: "Русский", englishName: "Russian", dir: "ltr", intlTag: "ru-RU", beta: true },
  { code: "zh-Hans", nativeName: "简体中文", englishName: "Chinese (Simplified)", dir: "ltr", intlTag: "zh-Hans-CN", beta: true },
  { code: "zh-Hant", nativeName: "繁體中文", englishName: "Chinese (Traditional)", dir: "ltr", intlTag: "zh-Hant-TW", beta: true },
  { code: "ja", nativeName: "日本語", englishName: "Japanese", dir: "ltr", intlTag: "ja-JP", beta: true },
  { code: "ko", nativeName: "한국어", englishName: "Korean", dir: "ltr", intlTag: "ko-KR", beta: true },
  { code: "id", nativeName: "Bahasa Indonesia", englishName: "Indonesian", dir: "ltr", intlTag: "id-ID", beta: true },
  { code: "ms", nativeName: "Bahasa Melayu", englishName: "Malay", dir: "ltr", intlTag: "ms-MY", beta: true },
  { code: "fil", nativeName: "Filipino", englishName: "Filipino", dir: "ltr", intlTag: "fil-PH", beta: true },
  { code: "hi", nativeName: "हिन्दी", englishName: "Hindi", dir: "ltr", intlTag: "hi-IN-u-nu-latn", beta: true },
  { code: "bn", nativeName: "বাংলা", englishName: "Bengali", dir: "ltr", intlTag: "bn-BD-u-nu-latn", beta: true },
  { code: "ur", nativeName: "اردو", englishName: "Urdu", dir: "rtl", intlTag: "ur-PK-u-nu-latn", beta: true },
  { code: "tr", nativeName: "Türkçe", englishName: "Turkish", dir: "ltr", intlTag: "tr-TR", beta: true },
  { code: "pl", nativeName: "Polski", englishName: "Polish", dir: "ltr", intlTag: "pl-PL", beta: true },
] as const satisfies readonly LocaleDef[];

export type LocaleCode = (typeof LOCALES)[number]["code"];

export const DEFAULT_LOCALE: LocaleCode = "en";

export const LOCALE_CODES: readonly LocaleCode[] = LOCALES.map((l) => l.code);

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === "string" && (LOCALE_CODES as readonly string[]).includes(value);
}

export function getLocaleDef(code: string | null | undefined): LocaleDef {
  return LOCALES.find((l) => l.code === code) ?? LOCALES[0];
}

/** Traditional-Chinese tags, which must be answered with Traditional, never Simplified. */
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/;

/** Older or alternative tags devices still report for a registry language. */
const TAG_ALIASES: Record<string, string> = { tl: "fil", in: "id" };

/**
 * One device language tag → a registry code: exact match, else the same
 * language ("pt-PT" → "pt-BR", "zh-CN" → "zh-Hans", "zh-TW" → "zh-Hant",
 * "ar-EG" → "ar"); anything unsupported → null. Same rule as the web's
 * Accept-Language negotiation (`negotiateLocale`).
 */
export function matchLocaleTag(raw: string): LocaleCode | null {
  const tag = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!tag) return null;
  const exact = LOCALES.find((l) => l.code.toLowerCase() === tag);
  if (exact) return exact.code;
  // iOS reports Chinese as "zh-Hans-US" / "zh-Hant-TW": the script decides.
  if (/^zh-hans\b/.test(tag)) return "zh-Hans";
  if (/^zh-hant\b/.test(tag) || TRADITIONAL_CHINESE.test(tag)) return "zh-Hant";
  const head = tag.split("-")[0];
  const primary = TAG_ALIASES[head] ?? head;
  const same = LOCALES.find((l) => l.code.toLowerCase().split("-")[0] === primary);
  return same ? same.code : null;
}

/** The first of the device's preferred languages the app has, else English. */
export function matchDeviceLocales(tags: readonly string[]): LocaleCode {
  for (const tag of tags) {
    const code = matchLocaleTag(tag);
    if (code) return code;
  }
  return DEFAULT_LOCALE;
}
