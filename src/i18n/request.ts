/**
 * next-intl request config (no locale-prefixed routing; see
 * docs/localization.md). Wired in next.config.ts via createNextIntlPlugin.
 *
 * Locale resolution, first hit wins:
 *   1. pages outside the app (marketing, sign-in, admin) → English, always;
 *   2. the `pf-locale` cookie, which mirrors `settings.locale` (written by
 *      PUT /api/settings/locale and refreshed by GET /api/auth/session);
 *   3. the browser's Accept-Language;
 *   4. English.
 */

import { getRequestConfig } from "next-intl/server";
import { cookies, headers } from "next/headers";
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  isLocaleCode,
  negotiateLocale,
  type LocaleCode,
} from "@/lib/i18n/locales";
import { PATHNAME_HEADER, isLocalizedPath } from "@/lib/i18n/scope";
import { loadMessages } from "./messages";

export async function resolveRequestLocale(): Promise<LocaleCode> {
  const h = await headers();
  const pathname = h.get(PATHNAME_HEADER);
  // No pathname header = rendered outside the middleware (e.g. an error page);
  // treat it like an app page so a signed-in user keeps their language.
  if (pathname !== null && !isLocalizedPath(pathname)) return DEFAULT_LOCALE;
  const cookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocaleCode(cookie)) return cookie;
  return negotiateLocale(h.get("accept-language")) ?? DEFAULT_LOCALE;
}

export default getRequestConfig(async () => {
  const locale = await resolveRequestLocale();
  return {
    locale,
    messages: await loadMessages(locale),
  };
});
