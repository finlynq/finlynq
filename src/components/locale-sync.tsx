"use client";

/**
 * Keeps the browser side of localization in step (docs/localization.md):
 *
 * - sets the formatting locale used by formatCurrency & co. during render, so
 *   the first client render already formats in the user's language, and the
 *   translated failed-save messages parseSaveError returns;
 * - on client-side navigation between a translated app page and a page that
 *   always renders English (landing, sign-in, admin), flips `<html lang dir>`
 *   the formatting locale and the UI font (the stored choice for that
 *   language's script, src/lib/fonts/registry.ts), since the root layout
 *   doesn't re-render then.
 */

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useMessages } from "next-intl";
import { DEFAULT_LOCALE, getLocaleDef, localeFontFamily } from "@/lib/i18n/locales";
import { isLocalizedPath } from "@/lib/i18n/scope";
import { setFormatLocale } from "@/lib/i18n/format-locale";
import { setSaveErrorMessages } from "@/lib/save-error";
import { applyStoredFont } from "@/lib/fonts/registry";

export function LocaleSync() {
  const locale = useLocale();
  const pathname = usePathname();
  const effective = !pathname || isLocalizedPath(pathname) ? locale : DEFAULT_LOCALE;
  const messages = useMessages();
  // During render, not in an effect: children format money in this same pass.
  setFormatLocale(effective);
  // Failed-save messages (parseSaveError) in this language. English keeps the
  // server's own error text, so it registers nothing.
  setSaveErrorMessages(
    effective === DEFAULT_LOCALE
      ? null
      : {
          dekLocked: messages.errors.dekLocked,
          generic: messages.errors.generic,
          codes: messages.errors.codes,
        },
  );

  useEffect(() => {
    const def = getLocaleDef(effective);
    const html = document.documentElement;
    if (html.lang !== def.code) html.lang = def.code;
    if (html.dir !== def.dir) html.dir = def.dir;
    applyStoredFont(def);
    const font = localeFontFamily(def);
    if (font) {
      html.style.setProperty("--font-locale", font);
      html.setAttribute("data-locale-font", "");
    } else {
      html.style.removeProperty("--font-locale");
      html.removeAttribute("data-locale-font");
    }
  }, [effective]);

  return null;
}
