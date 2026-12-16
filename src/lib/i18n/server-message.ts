/**
 * Show a server- or lib-built sentence in the user's language.
 *
 * The code that builds the sentence keeps its English text (APIs, MCP tools and
 * the English UI read it) and also hands over a catalog key + values. English
 * shows the original text unchanged; any other language renders the key, with
 * string values isolated left-to-right (dates, tickers, codes inside an RTL
 * sentence). A missing key falls back to the English text.
 */
import { ltrIsolate } from "./format-locale";

/** The two methods used from a next-intl translator (`useTranslations(...)`). */
export interface MessageTranslator {
  (key: never, values?: never): string;
  has(key: never): boolean;
}

export function localizedServerText(
  t: MessageTranslator,
  english: boolean,
  fallback: string,
  key: string | null | undefined,
  values?: Record<string, string | number>,
): string {
  if (english || !key || !t.has(key as never)) return fallback;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(values ?? {})) out[k] = typeof v === "string" ? ltrIsolate(v) : v;
  return t(key as never, out as never);
}
