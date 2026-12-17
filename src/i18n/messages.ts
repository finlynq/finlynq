/**
 * Message catalog loading (SERVER ONLY). One JSON file per language in
 * `messages/<code>.json` at the repo root (outside src/ so the mobile app can
 * read the same files later). `messages/en.json` is the source catalog.
 *
 * A non-English catalog is deep-merged over English, so a key a translator
 * hasn't reached yet renders in English instead of as a raw key. CI keeps the
 * files in step anyway (`npm run i18n:check`, tests/i18n-catalogs.test.ts).
 */

import type { LocaleCode } from "@/lib/i18n/locales";
import en from "../../messages/en.json";

export type Messages = typeof en;

type Tree = { [key: string]: string | Tree };

export function mergeOverFallback(fallback: Tree, primary: Tree): Tree {
  const out: Tree = { ...fallback };
  for (const [key, value] of Object.entries(primary)) {
    const base = out[key];
    out[key] =
      typeof value === "object" && value !== null && typeof base === "object" && base !== null
        ? mergeOverFallback(base, value)
        : value;
  }
  return out;
}

export async function loadMessages(locale: LocaleCode): Promise<Messages> {
  if (locale === "en") return en;
  const mod = (await import(`../../messages/${locale}.json`)) as { default: Tree };
  return mergeOverFallback(en as Tree, mod.default) as Messages;
}
