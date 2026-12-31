"use client";

/**
 * A link on a translated public page: goes to the same language when the
 * target is translated, and says "EN" next to it when it is only in English.
 */
import Link from "next/link";
import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { isTranslatedSitePath, rememberSiteLocale, sitePathIn } from "@/lib/i18n/site";

type Props = Omit<ComponentProps<typeof Link>, "href"> & { href: string; children: ReactNode };

export function SiteLink({ href, children, onClick, ...rest }: Props) {
  const locale = useLocale();
  const t = useTranslations("site.chrome");
  // The demo opens the app itself, which speaks the visitor's language.
  const demo = href.startsWith("/try-demo");
  const englishOnly = locale !== DEFAULT_LOCALE && !demo && !isTranslatedSitePath(href);
  return (
    <Link
      {...rest}
      href={sitePathIn(locale, href)}
      hrefLang={englishOnly ? DEFAULT_LOCALE : undefined}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (demo && locale !== DEFAULT_LOCALE) rememberSiteLocale(locale);
        onClick?.(e);
      }}
    >
      {children}
      {englishOnly && (
        <span
          title={t("englishOnly")}
          className="ms-1.5 inline-block rounded border border-current px-1 align-middle font-mono text-[9px] leading-[1.5] opacity-60"
        >
          <span aria-hidden="true">EN</span>
          <span className="sr-only">({t("englishOnly")})</span>
        </span>
      )}
    </Link>
  );
}
