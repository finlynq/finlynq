/**
 * The phone's translation layer (docs/localization.md, "Phone app").
 *
 *   const t = useT("accounts");      // in a component: re-renders on a language change
 *   t("title")                       // → "Accounts" / "الحسابات"
 *   t("count", { count: 3 })         // ICU plurals, see icu.ts
 *   tr("common.cancel")              // outside React (Alert callbacks, lib code)
 *
 * Catalogs: `src/i18n/messages/<code>.json`, nested by screen like the web's
 * `messages/*.json`. English is the source; every other catalog is merged over
 * it, so a key not translated yet shows in English (the catalog test warns).
 *
 * Which language: the account's `settings.locale` (the same setting the web
 * uses, GET/PUT /api/settings/locale) once signed in; before that, or while
 * the account has no choice, the device's languages (exact tag, then the same
 * language, then English). The last language used is cached on the device so
 * the app starts in it before the network answers.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CATALOGS } from "./catalogs";
import { activeLocale, isEnglish, latinDigits, ltrIsolate, setActiveLocale } from "./active";
import { renderMessage, type MessageValues } from "./icu";
import {
  DEFAULT_LOCALE,
  getLocaleDef,
  isLocaleCode,
  matchDeviceLocales,
  type LocaleCode,
  type LocaleDef,
} from "./locales";
import { applyDirection, deviceLanguageTags } from "./native";

export type { LocaleCode, LocaleDef } from "./locales";
export { LOCALES } from "./locales";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = "", out = new Map<string, string>()): Map<string, string> {
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else flatten(v, key, out);
  }
  return out;
}

const flat = new Map<string, Map<string, string>>();

function messages(code: string): Map<string, string> {
  let m = flat.get(code);
  if (!m) {
    m = flatten((CATALOGS[code] ?? {}) as Tree);
    flat.set(code, m);
  }
  return m;
}

/** A plain number inside a message: as before in English (`String(n)`), grouped otherwise. */
function formatMessageNumber(n: number): string {
  if (isEnglish()) return String(n);
  try {
    return latinDigits(new Intl.NumberFormat(activeLocale().intlTag, { maximumFractionDigits: 20 }).format(n));
  } catch {
    return String(n);
  }
}

/** Whether a key exists in English (every key the app uses must). */
export function hasMessage(key: string): boolean {
  return messages(DEFAULT_LOCALE).has(key);
}

/**
 * Translate a full key ("accounts.title") in the active language, falling
 * back to English, then to the key itself (a missing key is a bug the catalog
 * test reports; it must never crash a screen).
 */
export function tr(key: string, values?: MessageValues): string {
  const code = activeLocale().code;
  const text = messages(code).get(key) ?? messages(DEFAULT_LOCALE).get(key) ?? key;
  return renderMessage(text, values, code, formatMessageNumber);
}

/**
 * Text the server wrote, in the active language: the web's `localizedServerText`.
 * The server sends English plus a message key (and values); English shows the
 * server's text as it is, other languages the catalog's message (string values
 * LTR-isolated), and an unknown key falls back to the English text.
 */
export function localizedServerText(
  fallback: string,
  key: string | null | undefined,
  values?: Record<string, string | number>,
): string {
  if (isEnglish() || !key || !hasMessage(key)) return fallback;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(values ?? {})) out[k] = typeof v === "string" ? ltrIsolate(v) : v;
  return tr(key, out);
}

export type Translator = (key: string, values?: MessageValues) => string;

/** A translator for keys under `namespace` (or full keys with no namespace). */
export function translator(namespace?: string): Translator {
  return (key, values) => tr(namespace ? `${namespace}.${key}` : key, values);
}

// ── React ────────────────────────────────────────────────────────────────

const LOCALE_CACHE_KEY = "pf_locale";

interface I18nContextValue {
  locale: LocaleDef;
  /**
   * Show the app in `code`. Returns "restart" when the text direction changes
   * (Arabic/Urdu ↔ the rest): the app then restarts itself, which React Native
   * needs to lay every screen out the other way round.
   */
  setLocale: (code: LocaleCode) => Promise<"ok" | "restart">;
}

const I18nContext = createContext<I18nContextValue>({
  locale: getLocaleDef(DEFAULT_LOCALE),
  setLocale: async () => "ok",
});

/** The language the app starts in: the cached one, else the device's. */
export async function initialLocale(): Promise<LocaleCode> {
  try {
    const cached = await AsyncStorage.getItem(LOCALE_CACHE_KEY);
    if (isLocaleCode(cached)) return cached;
  } catch {
    // fall through to the device
  }
  return matchDeviceLocales(deviceLanguageTags());
}

/** The device's language as a registry code (for an account with no choice yet). */
export function deviceLocale(): LocaleCode {
  return matchDeviceLocales(deviceLanguageTags());
}

export function I18nProvider({
  initial,
  children,
}: {
  initial: LocaleCode;
  children: ReactNode;
}) {
  const [code, setCode] = useState<LocaleCode>(() => {
    setActiveLocale(initial);
    return initial;
  });

  // The direction React Native lays out in must match the language; if the
  // cached language says otherwise (first start on an Arabic phone), fix it.
  useEffect(() => {
    applyDirection(getLocaleDef(initial).dir === "rtl", false);
  }, [initial]);

  const setLocale = useCallback(async (next: LocaleCode) => {
    AsyncStorage.setItem(LOCALE_CACHE_KEY, next).catch(() => {});
    const restart = applyDirection(getLocaleDef(next).dir === "rtl", true);
    setActiveLocale(next);
    setCode(next);
    return restart ? "restart" : "ok";
  }, []);

  const value = useMemo(() => ({ locale: getLocaleDef(code), setLocale }), [code, setLocale]);
  // Not keyed by language: a switch keeps the navigation state, and every
  // component that reads `useT()` re-renders with the new context value.
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The active language and the setter (Settings → Language, account sync). */
export function useLocale(): I18nContextValue {
  return useContext(I18nContext);
}

/** `t` for a component: re-renders when the language changes. */
export function useT(namespace?: string): Translator {
  const { locale } = useContext(I18nContext);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => translator(namespace), [namespace, locale.code]);
}
