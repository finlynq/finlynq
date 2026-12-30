"use client";

/**
 * Language menu of the translated public pages. Plain links (`hreflang`, full
 * page load), so search engines can follow them and the whole document,
 * including `<html lang dir>` and the fonts, comes back in the new language.
 */
import { useEffect, useRef } from "react";
import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LOCALES, getLocaleDef } from "@/lib/i18n/locales";
import { LOCALIZED_SITE_PAGES, rememberSiteLocale, sitePathIn, type SitePage } from "@/lib/i18n/site";
import { cn } from "@/lib/utils";

export function LanguageMenu({ page, className }: { page: SitePage; className?: string }) {
  const t = useTranslations("site.chrome");
  const locale = useLocale();
  const ref = useRef<HTMLDetailsElement>(null);
  const current = getLocaleDef(locale);

  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    // On a phone the menu hangs off the bar (a positioned parent), not the button, so it stays on screen.
    <details ref={ref} className={cn("text-sm sm:relative", className)}>
      <summary
        aria-label={t("chooseLanguage")}
        className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-md border border-border px-2.5 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"
      >
        <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden whitespace-nowrap sm:inline">{current.nativeName}</span>
      </summary>
      <ul className="absolute end-0 top-full max-sm:mx-[var(--fl-gutter,0px)] z-50 mt-2 grid max-h-[70vh] w-max max-w-[calc(100vw-2rem)] grid-cols-2 gap-x-1 overflow-y-auto rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-lg">
        {LOCALES.map((l) => (
          <li key={l.code}>
            <a
              href={sitePathIn(l.code, LOCALIZED_SITE_PAGES[page])}
              hrefLang={l.code}
              lang={l.code}
              dir={l.dir}
              aria-current={l.code === locale ? "page" : undefined}
              onClick={() => rememberSiteLocale(l.code, true)}
              className="block rounded px-3 py-2 hover:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-primary"
            >
              {l.nativeName}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
