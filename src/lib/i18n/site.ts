/**
 * Public pages that exist in every app language (client-safe, also used by the
 * middleware). See docs/localization.md, "Public pages".
 *
 * English keeps its address (`/cloud`); every other language has its own,
 * prefixed with the lower-case language code (`/es/cloud`, `/pt-br`). A page is
 * never switched by cookie or Accept-Language: the address decides, and a
 * visitor who prefers another language gets a suggestion instead.
 *
 * Translating another public page = one entry in LOCALIZED_SITE_PAGES, its text
 * under `site` in messages/en.json, and `src/app/[locale]/<path>/page.tsx`.
 */

import { DEFAULT_LOCALE, LOCALES, LOCALE_COOKIE, type LocaleCode } from "./locales";

export const LOCALIZED_SITE_PAGES = {
  landing: "/",
  cloud: "/cloud",
  selfHosted: "/self-hosted",
  guide: "/mcp-guide",
} as const;

export type SitePage = keyof typeof LOCALIZED_SITE_PAGES;

const TRANSLATED_PATHS: readonly string[] = Object.values(LOCALIZED_SITE_PAGES);

/** The language part of a public address: "pt-BR" → "pt-br". */
export function siteSlug(locale: LocaleCode): string {
  return locale.toLowerCase();
}

const BY_SLUG = new Map<string, LocaleCode>(
  LOCALES.filter((l) => l.code !== DEFAULT_LOCALE).map((l) => [siteSlug(l.code), l.code]),
);

/** "es" → "es", "pt-br" → "pt-BR", "en" or anything unknown → null. */
export function localeFromSlug(slug: string): LocaleCode | null {
  return BY_SLUG.get(slug) ?? null;
}

/** Split a pathname into its public-site language and the English path behind it. */
export function splitSitePath(pathname: string): { locale: LocaleCode | null; path: string } {
  const [, first = "", ...rest] = pathname.split("/");
  const locale = localeFromSlug(first);
  if (!locale) return { locale: null, path: pathname };
  const path = `/${rest.join("/")}`.replace(/(.)\/$/, "$1");
  return TRANSLATED_PATHS.includes(path) ? { locale, path } : { locale: null, path: pathname };
}

/** The language a public page's address asks for; null when it isn't a translated address. */
export function siteLocaleOf(pathname: string | null | undefined): LocaleCode | null {
  return pathname ? splitSitePath(pathname).locale : null;
}

/** Is there a version of this link in every language? (`?query` and `#hash` ignored.) */
export function isTranslatedSitePath(href: string): boolean {
  return TRANSLATED_PATHS.includes(href.split(/[?#]/)[0]);
}

/** A public link in the given language; pages without a translation keep their English address. */
export function sitePathIn(locale: string, href: string): string {
  if (locale === DEFAULT_LOCALE || !isTranslatedSitePath(href)) return href;
  const slug = `/${siteSlug(locale as LocaleCode)}`;
  return href.startsWith("/?") || href.startsWith("/#") || href === "/" ? slug + href.slice(1) : slug + href;
}

/** hreflang → path for one page: every language plus `x-default` (English). */
export function siteAlternates(page: SitePage): Record<string, string> {
  const path = LOCALIZED_SITE_PAGES[page];
  return {
    ...Object.fromEntries(LOCALES.map((l) => [l.code, sitePathIn(l.code, path)])),
    "x-default": path,
  };
}

/** Every non-English public address, for the sitemap and IndexNow. */
export function translatedSitePaths(): { page: SitePage; locale: LocaleCode; path: string }[] {
  return (Object.keys(LOCALIZED_SITE_PAGES) as SitePage[]).flatMap((page) =>
    [...BY_SLUG.values()].map((locale) => ({ page, locale, path: sitePathIn(locale, LOCALIZED_SITE_PAGES[page]) })),
  );
}

/** Cookie set by dismissing the "also available in ..." suggestion. */
export const SUGGESTION_COOKIE = "pf-lang-suggestion";

const YEAR = 60 * 60 * 24 * 365;

function writeCookie(name: string, value: string): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${value}; Path=/; Max-Age=${YEAR}; SameSite=Lax${secure}`;
}

/**
 * Browser only. Carry the public site's language into the app through the
 * `pf-locale` cookie. `explicit` = the person picked it from the menu;
 * otherwise a language already chosen on this browser is kept.
 */
export function rememberSiteLocale(locale: string, explicit = false): void {
  const has = document.cookie.split("; ").some((c) => c.startsWith(`${LOCALE_COOKIE}=`));
  if (explicit || !has) writeCookie(LOCALE_COOKIE, locale);
}

/** Browser only. */
export function dismissLanguageSuggestion(): void {
  writeCookie(SUGGESTION_COOKIE, "off");
}
