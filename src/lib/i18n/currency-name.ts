/**
 * A currency's name in the active UI language.
 *
 * English keeps `currencyLabel(code)` exactly (the curated English names,
 * pinned by tests). Any other language asks `Intl.DisplayNames` for the
 * currency's name in that language, and falls back to the English label for
 * a code the runtime doesn't know (a custom currency, an old runtime).
 */
import { currencyLabel } from "@/lib/fx/supported-currencies";
import { intlTag, isEnglishFormat } from "./format-locale";

const namesByTag = new Map<string, Intl.DisplayNames | null>();

function displayNames(tag: string): Intl.DisplayNames | null {
  if (!namesByTag.has(tag)) {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([tag], { type: "currency", fallback: "none" });
    } catch {
      names = null;
    }
    namesByTag.set(tag, names);
  }
  return namesByTag.get(tag) ?? null;
}

export function currencyDisplayName(code: string): string {
  if (isEnglishFormat()) return currencyLabel(code);
  const tag = intlTag();
  const upper = code.trim().toUpperCase();
  if (tag && /^[A-Z]{3}$/.test(upper)) {
    try {
      const name = displayNames(tag)?.of(upper);
      if (name && name !== upper) return name;
    } catch {
      /* fall through to the English label */
    }
  }
  return currencyLabel(code);
}
