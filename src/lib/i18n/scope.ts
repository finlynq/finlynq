/**
 * Which pages render in the user's language (client-safe).
 *
 * Only the signed-in app is translated: the `(app)` route group minus
 * `/admin`. Marketing, blog, `/vs/*`, sign-in, OAuth consent and admin pages
 * stay English AND left-to-right, so an Arabic browser opening the landing
 * page doesn't get an English page laid out right to left.
 *
 * `tests/i18n-scope.test.ts` pins this list to the `(app)` folders, so a new
 * app page is localized by default.
 */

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

export function isLocalizedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = withoutBasePath(pathname);
  return LOCALIZED_ROUTE_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}
