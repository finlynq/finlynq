/**
 * GH #512 — "take me back where I was" for pages opened from a list.
 *
 * The opener adds `?returnTo=<same-origin path>` to the link (`withReturnTo`);
 * the opened page reads it back with `readReturnTo`, which only accepts a
 * same-origin path (`isSafeNext`), so the param can never send the user to
 * another site. Pure + client-safe.
 *
 * Used by the portfolio operation forms (`/portfolio/new?op=&editId=`): their
 * Cancel and post-save navigation go to `returnTo` when it is there.
 */

import { isSafeNext } from "@/lib/auth/safe-redirect";

export const RETURN_TO_PARAM = "returnTo";

/** `href` with `returnTo` added (or `href` unchanged when there is none). */
export function withReturnTo(href: string, returnTo: string | null | undefined): string {
  if (!isSafeNext(returnTo)) return href;
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}${RETURN_TO_PARAM}=${encodeURIComponent(returnTo)}`;
}

/** The `returnTo` path from a page's query, or null when absent or unsafe. */
export function readReturnTo(params: Pick<URLSearchParams, "get"> | null | undefined): string | null {
  const value = params?.get(RETURN_TO_PARAM) ?? null;
  return isSafeNext(value) ? value : null;
}
