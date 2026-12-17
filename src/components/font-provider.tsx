"use client";

/**
 * FontProvider — user-selectable UI font preference (FINLYNQ-225).
 *
 * The choice is stored per script group in localStorage (`pf-font`, browser
 * only, no server sync; the Settings UI says so), so picking a font in Arabic
 * doesn't change English and back. The fonts offered, the default and the
 * groups all come from src/lib/fonts/registry.ts and each language's
 * `scripts` / `fontGroup` / `defaultFont` (src/lib/i18n/locales.ts).
 *
 * FOUC prevention: the root layout's inline script (fontBootScript) sets
 * `data-font` on <html> before first paint; LocaleSync re-applies it when the
 * language changes on client navigation. This provider reads the same state.
 *
 * Usage:
 *   const { font, fonts, setFont } = useFont();
 *   setFont("inter"); // applies immediately + persists for this script group
 */

import { createContext, useContext, useEffect, useState, useCallback, useMemo, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useLocale } from "next-intl";
import { DEFAULT_LOCALE, getLocaleDef, type LocaleDef } from "@/lib/i18n/locales";
import { isLocalizedPath } from "@/lib/i18n/scope";
import {
  applyStoredFont,
  fontsForLocale,
  writeStoredFont,
  type FontDef,
  type FontKey,
} from "@/lib/fonts/registry";

export type { FontKey } from "@/lib/fonts/registry";

type FontContextValue = {
  /** The font in use for the current language. */
  font: FontKey;
  /** The fonts that cover the current language's script, in picker order. */
  fonts: FontDef[];
  /** The current language (its `fontFallback` says the script comes from the device). */
  locale: LocaleDef;
  setFont: (key: FontKey) => void;
};

const FontContext = createContext<FontContextValue | null>(null);

/** The language the page renders in (English on the pages that are never translated). */
function useEffectiveLocale(): LocaleDef {
  const locale = useLocale();
  const pathname = usePathname();
  return getLocaleDef(!pathname || isLocalizedPath(pathname) ? locale : DEFAULT_LOCALE);
}

export function FontProvider({ children }: { children: ReactNode }) {
  const locale = useEffectiveLocale();
  const [font, setFontState] = useState<FontKey>(locale.defaultFont);
  const fonts = useMemo(() => fontsForLocale(locale), [locale]);

  // After hydration (and whenever the language changes), read what the boot
  // script / LocaleSync applied, so server and client render the same first.
  useEffect(() => {
    setFontState(applyStoredFont(locale));
  }, [locale]);

  const setFont = useCallback(
    (key: FontKey) => {
      if (!fonts.some((f) => f.key === key)) return;
      writeStoredFont(locale, key);
      setFontState(applyStoredFont(locale));
    },
    [fonts, locale],
  );

  return <FontContext.Provider value={{ font, fonts, locale, setFont }}>{children}</FontContext.Provider>;
}

export function useFont(): FontContextValue {
  const ctx = useContext(FontContext);
  const fallbackLocale = getLocaleDef(DEFAULT_LOCALE);
  if (!ctx) {
    // Outside provider — return a no-op stub.
    return {
      font: fallbackLocale.defaultFont,
      fonts: fontsForLocale(fallbackLocale),
      locale: fallbackLocale,
      setFont: () => {},
    };
  }
  return ctx;
}
