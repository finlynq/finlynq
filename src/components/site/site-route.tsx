/**
 * Builds the `page.tsx` exports of a translated public page, for the English
 * route and for `src/app/[locale]/...`. SERVER ONLY.
 */
import { notFound, permanentRedirect } from "next/navigation";
import { DEFAULT_LOCALE, type LocaleCode } from "@/lib/i18n/locales";
import { LOCALIZED_SITE_PAGES, localeFromSlug, sitePathIn, type SitePage } from "@/lib/i18n/site";
import { siteMetadata } from "@/lib/seo/site-metadata";
import { SITE_PAGE_COMPONENTS } from "./site-pages";

export function englishSiteRoute(page: SitePage) {
  const Page = SITE_PAGE_COMPONENTS[page];
  return {
    generateMetadata: () => siteMetadata(page, DEFAULT_LOCALE),
    Page: () => <Page locale={DEFAULT_LOCALE} />,
  };
}

type Params = { params: Promise<{ locale: string }> };

/** The page's language; `/en/...` and `/pt-BR` go to the one real address, anything else is a 404. */
async function resolveLocale(page: SitePage, { params }: Params): Promise<LocaleCode> {
  const { locale: slug } = await params;
  const lower = slug.toLowerCase();
  const path = LOCALIZED_SITE_PAGES[page];
  if (lower === DEFAULT_LOCALE) permanentRedirect(path);
  const locale = localeFromSlug(lower);
  if (!locale) notFound();
  if (slug !== lower) permanentRedirect(sitePathIn(locale, path));
  return locale;
}

export function translatedSiteRoute(page: SitePage) {
  const Page = SITE_PAGE_COMPONENTS[page];
  return {
    generateMetadata: async (props: Params) => siteMetadata(page, await resolveLocale(page, props)),
    Page: async (props: Params) => <Page locale={await resolveLocale(page, props)} />,
  };
}
