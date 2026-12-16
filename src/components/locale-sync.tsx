"use client";

/**
 * Keeps the browser side of localization in step (docs/localization.md):
 *
 * - sets the formatting locale used by formatCurrency & co. during render, so
 *   the first client render already formats in the user's language;
 * - on client-side navigation between a translated app page and a page that
 *   always renders English (landing, sign-in, admin), flips `<html lang dir>`
 *   and the formatting locale, since the root layout doesn't re-render then.
 */

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useLocale } from "next-intl";
import { DEFAULT_LOCALE, getLocaleDef } from "@/lib/i18n/locales";
import { isLocalizedPath } from "@/lib/i18n/scope";
import { setFormatLocale } from "@/lib/i18n/format-locale";

export function LocaleSync() {
  const locale = useLocale();
  const pathname = usePathname();
  const effective = !pathname || isLocalizedPath(pathname) ? locale : DEFAULT_LOCALE;
  // During render, not in an effect: children format money in this same pass.
  setFormatLocale(effective);

  useEffect(() => {
    const def = getLocaleDef(effective);
    const html = document.documentElement;
    if (html.lang !== def.code) html.lang = def.code;
    if (html.dir !== def.dir) html.dir = def.dir;
    if (def.font) {
      html.style.setProperty("--font-locale", `var(${def.font})`);
      html.setAttribute("data-locale-font", "");
    } else {
      html.style.removeProperty("--font-locale");
      html.removeAttribute("data-locale-font");
    }
  }, [effective]);

  return null;
}
