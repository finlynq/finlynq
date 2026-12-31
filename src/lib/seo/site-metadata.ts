/**
 * Metadata of the translated public pages (src/lib/i18n/site.ts): one builder
 * for the English page and its translations, so title, canonical and the
 * hreflang set can't drift apart. SERVER ONLY.
 */
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, getLocaleDef, type LocaleCode } from "@/lib/i18n/locales";
import { LOCALIZED_SITE_PAGES, siteAlternates, sitePathIn, type SitePage } from "@/lib/i18n/site";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";
import { metaDescription } from "./site";

/** Open Graph wants language_REGION: "es" → "es_ES", "zh-Hant" → "zh_TW". */
export function openGraphLocale(locale: LocaleCode): string {
  const { language, region } = new Intl.Locale(getLocaleDef(locale).intlTag).maximize();
  return `${language}_${region}`;
}

export async function siteMetadata(page: SitePage, locale: LocaleCode): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: `site.meta.${page}` });
  const url = sitePathIn(locale, LOCALIZED_SITE_PAGES[page]);
  return {
    title: t("title"),
    description: metaDescription(t("description", { http: MCP_TOOL_COUNTS.http, stdio: MCP_TOOL_COUNTS.stdio })),
    alternates: { canonical: url, languages: siteAlternates(page) },
    openGraph: {
      title: t("ogTitle"),
      description: t("ogDescription"),
      url,
      type: page === "guide" ? "article" : "website",
      siteName: "Finlynq",
      ...(locale === DEFAULT_LOCALE ? {} : { locale: openGraphLocale(locale) }),
    },
    twitter: {
      card: "summary_large_image",
      title: t("twitterTitle"),
      description: t("twitterDescription"),
    },
  };
}
