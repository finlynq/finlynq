/**
 * Which pages render in the user's language (client-safe).
 *
 * The signed-in app follows the user's language: the `(app)` route group minus
 * `/admin`. Every other page is English AND left-to-right whatever the browser
 * prefers, except the translated public pages, whose ADDRESS carries the
 * language (`/es/cloud`, src/lib/i18n/site.ts).
 *
 * `tests/i18n-catalogs.test.ts` pins this list to the `(app)` folders, so a new
 * app page is localized by default.
 */

import { DEFAULT_LOCALE, type LocaleCode } from "./locales";
import { siteLocaleOf } from "./site";

export const LOCALIZED_ROUTE_PREFIXES = [
  "/accounts",
  "/api-docs",
  "/budgets",
  "/categories",
  "/chat",
  "/connect",
  "/dashboard",
  "/feedback",
  "/fire",
  "/forecast",
  "/goals",
  "/import",
  "/loans",
  "/portfolio",
  "/reports",
  "/scenarios",
  "/settings",
  "/subscriptions",
  "/tax",
  "/transactions",
  "/whats-new",
] as const;

/** Request header the middleware sets to the request's pathname. */
export const PATHNAME_HEADER = "x-pf-pathname";

/** Strip NEXT_BASE_PATH (the managed `/app` mount) if present. */
function withoutBasePath(pathname: string): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? process.env.NEXT_BASE_PATH ?? "";
  return base && pathname.startsWith(base) ? pathname.slice(base.length) || "/" : pathname;
}

/** The language of the page at this path, given the language the app is in. */
export function effectiveLocale(pathname: string | null | undefined, appLocale: LocaleCode): LocaleCode {
  if (!pathname || isLocalizedPath(pathname)) return appLocale;
  return siteLocaleOf(pathname) ?? DEFAULT_LOCALE;
}

export function isLocalizedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = withoutBasePath(pathname);
  return LOCALIZED_ROUTE_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}
