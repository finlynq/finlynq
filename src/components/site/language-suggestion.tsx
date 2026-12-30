/**
 * "This page is also available in Spanish", written in Spanish, for a visitor
 * whose chosen language (`pf-locale`) or browser language differs from the
 * page's. Never a redirect: search engines and shared links must get the page
 * they asked for. A crawler sends no Accept-Language and sees nothing here.
 * Server component.
 */
import { cookies, headers } from "next/headers";
import { loadMessages } from "@/i18n/messages";
import { LOCALE_COOKIE, getLocaleDef, isLocaleCode, negotiateLocale, type LocaleCode } from "@/lib/i18n/locales";
import { LOCALIZED_SITE_PAGES, SUGGESTION_COOKIE, sitePathIn, type SitePage } from "@/lib/i18n/site";
import { SuggestionBar } from "./suggestion-bar";

/** The language to offer, or null when the page already matches. */
export function suggestedLocale(
  pageLocale: LocaleCode,
  cookie: string | undefined,
  acceptLanguage: string | null,
): LocaleCode | null {
  const wanted = isLocaleCode(cookie) ? cookie : negotiateLocale(acceptLanguage);
  return wanted && wanted !== pageLocale ? wanted : null;
}

export async function LanguageSuggestion({ locale, page }: { locale: LocaleCode; page: SitePage }) {
  const jar = await cookies();
  if (jar.get(SUGGESTION_COOKIE)) return null;
  const other = suggestedLocale(locale, jar.get(LOCALE_COOKIE)?.value, (await headers()).get("accept-language"));
  if (!other) return null;
  const { chrome } = (await loadMessages(other)).site;
  return (
    <SuggestionBar
      locale={other}
      dir={getLocaleDef(other).dir}
      href={sitePathIn(other, LOCALIZED_SITE_PAGES[page])}
      text={chrome.suggest}
      action={chrome.suggestAction}
      dismiss={chrome.dismiss}
    />
  );
}
