/**
 * THE UI font registry (client-safe, no imports). The font picker in
 * Settings, the before-first-paint script in the root layout, the CSS rules in
 * globals.css and the tests all read this list; nothing else names fonts.
 *
 * Each font says which scripts it really covers (checked against the font
 * files and every catalog's letters by tests/font-coverage.test.ts), and each
 * language says which scripts it needs (`scripts` in src/lib/i18n/locales.ts).
 * The picker for a language offers only the fonts that cover all of them.
 * See docs/localization.md "Fonts".
 */

/**
 * A script a picker font can cover.
 * - `latin`: the letters English, French, Spanish, Portuguese, German,
 *   Indonesian, Malay and Filipino use (Basic Latin + Latin-1 + œ).
 * - `latin-ext`: Latin Extended-A/B on top (Polish ą ł ż, Turkish ğ ş İ ı).
 * - `cyrillic`, `arabic`, `devanagari`, `bengali`: the whole block the
 *   language's catalog uses (Urdu's extra letters included in `arabic`).
 */
export type FontScript = "latin" | "latin-ext" | "cyrillic" | "arabic" | "devanagari" | "bengali";

/** A font's main writing system; Latin-script fonts here also carry Cyrillic. */
export type WritingSystem = "latin" | "arabic" | "devanagari" | "bengali" | "any";

export type FontKey =
  | "geist"
  | "inter"
  | "ibm-plex-sans"
  | "atkinson"
  | "noto-sans"
  | "source-sans-3"
  | "roboto"
  | "ibm-plex-sans-arabic"
  | "noto-sans-arabic"
  | "cairo"
  | "noto-naskh-arabic"
  | "noto-nastaliq-urdu"
  | "noto-sans-devanagari"
  | "mukta"
  | "noto-sans-bengali"
  | "anek-bangla"
  | "system";

export interface FontDef {
  key: FontKey;
  /** The font's own name (not translated). "System" is labelled by the page. */
  label: string;
  /**
   * The joined CSS variable in src/fonts/fonts.css, or a plain font-family
   * list for the device's own font (`system`).
   */
  family: string;
  /** Scripts the font's self-hosted files cover. `system` covers whatever the device has. */
  covers: readonly FontScript[] | "device";
  /**
   * The writing system the font is made for. Arabic, Devanagari and Bengali
   * fonts carry Latin letters too (for mixed text), but they are offered only
   * in their own languages, never in English or Russian.
   */
  madeFor: WritingSystem;
  /**
   * Offer the font only in these languages, even where another language shares
   * its script: Nastaliq is how Urdu is written, not how Arabic is.
   */
  onlyFor?: readonly string[];
}

const SYSTEM_STACK = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const FONTS: readonly FontDef[] = [
  { key: "geist", label: "Geist", family: "var(--font-geist-sans)", covers: ["latin", "latin-ext", "cyrillic"] , madeFor: "latin" },
  { key: "inter", label: "Inter", family: "var(--font-inter)", covers: ["latin", "latin-ext", "cyrillic"] , madeFor: "latin" },
  {
    key: "ibm-plex-sans",
    label: "IBM Plex Sans",
    family: "var(--font-ibm-plex-sans)",
    covers: ["latin", "latin-ext", "cyrillic"],
    madeFor: "latin",
  },
  { key: "noto-sans", label: "Noto Sans", family: "var(--font-noto-sans)", covers: ["latin", "latin-ext", "cyrillic"] , madeFor: "latin" },
  {
    key: "source-sans-3",
    label: "Source Sans 3",
    family: "var(--font-source-sans-3)",
    covers: ["latin", "latin-ext", "cyrillic"],
    madeFor: "latin",
  },
  { key: "roboto", label: "Roboto", family: "var(--font-roboto)", covers: ["latin", "latin-ext", "cyrillic"] , madeFor: "latin" },
  // Upstream has no Cyrillic, and its Latin Extended lacks Turkish İ.
  { key: "atkinson", label: "Atkinson Hyperlegible", family: "var(--font-atkinson)", covers: ["latin"], madeFor: "latin" },
  {
    key: "ibm-plex-sans-arabic",
    label: "IBM Plex Sans Arabic",
    family: "var(--font-ibm-plex-sans-arabic)",
    covers: ["latin", "arabic"],
    madeFor: "arabic",
  },
  {
    key: "noto-sans-arabic",
    label: "Noto Sans Arabic",
    family: "var(--font-noto-sans-arabic)",
    covers: ["latin", "arabic"],
    madeFor: "arabic",
  },
  { key: "cairo", label: "Cairo", family: "var(--font-cairo)", covers: ["latin", "arabic"], madeFor: "arabic" },
  {
    key: "noto-naskh-arabic",
    label: "Noto Naskh Arabic",
    family: "var(--font-noto-naskh-arabic)",
    covers: ["latin", "arabic"],
    madeFor: "arabic",
  },
  {
    key: "noto-nastaliq-urdu",
    label: "Noto Nastaliq Urdu",
    family: "var(--font-noto-nastaliq-urdu)",
    covers: ["latin", "arabic"],
    madeFor: "arabic",
    onlyFor: ["ur"],
  },
  {
    key: "noto-sans-devanagari",
    label: "Noto Sans Devanagari",
    family: "var(--font-noto-sans-devanagari)",
    covers: ["latin", "devanagari"],
    madeFor: "devanagari",
  },
  { key: "mukta", label: "Mukta", family: "var(--font-mukta)", covers: ["latin", "devanagari"], madeFor: "devanagari" },
  {
    key: "noto-sans-bengali",
    label: "Noto Sans Bengali",
    family: "var(--font-noto-sans-bengali)",
    covers: ["latin", "bengali"],
    madeFor: "bengali",
  },
  { key: "anek-bangla", label: "Anek Bangla", family: "var(--font-anek-bangla)", covers: ["latin", "bengali"], madeFor: "bengali" },
  { key: "system", label: "System UI", family: SYSTEM_STACK, covers: "device", madeFor: "any" },
];

export const FONT_KEYS: readonly FontKey[] = FONTS.map((f) => f.key);

export function isFontKey(value: unknown): value is FontKey {
  return typeof value === "string" && (FONT_KEYS as readonly string[]).includes(value);
}

export function getFontDef(key: FontKey): FontDef {
  return FONTS.find((f) => f.key === key)!;
}

/** What the font picker needs to know about a language (a subset of LocaleDef). */
export interface FontLocale {
  code: string;
  /** Scripts a picker font must cover to be offered in this language. */
  scripts: readonly FontScript[];
  /** Languages in one group share the stored font choice. */
  fontGroup: string;
  /** The font used until the person picks one; must cover `scripts`. */
  defaultFont: FontKey;
}

/** The writing system a language is written in (Cyrillic is served by the Latin-script fonts). */
export function writingSystemOf(locale: FontLocale): WritingSystem {
  for (const s of locale.scripts) if (s === "arabic" || s === "devanagari" || s === "bengali") return s;
  return "latin";
}

/** Is this font made for the language's writing system, and does it cover everything the language needs? */
export function fontCovers(font: FontDef, locale: FontLocale): boolean {
  if (font.onlyFor && !font.onlyFor.includes(locale.code)) return false;
  if (font.covers === "device") return true;
  if (font.madeFor !== writingSystemOf(locale)) return false;
  const covers = font.covers;
  return locale.scripts.every((s) => covers.includes(s));
}

/** The picker's list for a language, in registry order. */
export function fontsForLocale(locale: FontLocale): FontDef[] {
  return FONTS.filter((f) => fontCovers(f, locale));
}

/** Stored choices: `pf-font` holds `{ [fontGroup]: FontKey }`. */
export const FONT_STORAGE_KEY = "pf-font";

export type StoredFonts = Partial<Record<string, FontKey>>;

/**
 * Parse `pf-font`. Before 2026-12-16 it held one bare key for every language;
 * that choice was made in a Latin-script language, so it becomes the `latin`
 * group's choice.
 */
export function parseStoredFonts(raw: string | null): StoredFonts {
  if (!raw) return {};
  if (isFontKey(raw)) return { latin: raw };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: StoredFonts = {};
    for (const [group, key] of Object.entries(parsed as Record<string, unknown>)) {
      if (isFontKey(key)) out[group] = key;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * The font to use: the group's stored choice when it covers this language,
 * else the language's default (never a browser fallback).
 */
export function resolveFont(stored: StoredFonts, locale: FontLocale): FontKey {
  const chosen = stored[locale.fontGroup];
  if (chosen && fontCovers(getFontDef(chosen), locale)) return chosen;
  return locale.defaultFont;
}

/**
 * The inline script that sets `data-font` on <html> before first paint, for
 * one language (the root layout renders it per request, so the language is
 * known). It carries only that language's group, default and allowed keys.
 */
export function fontBootScript(locale: FontLocale): string {
  const allowed = fontsForLocale(locale).map((f) => f.key);
  const cfg = JSON.stringify({ g: locale.fontGroup, d: locale.defaultFont, a: allowed });
  return (
    `(function(){try{var c=${cfg},s={},r=localStorage.getItem(${JSON.stringify(FONT_STORAGE_KEY)});` +
    `if(r){if(r.charAt(0)==="{"){s=JSON.parse(r)}else{s={latin:r}}}` +
    `var k=s[c.g];if(!k||c.a.indexOf(k)===-1)k=c.d;` +
    `document.documentElement.setAttribute("data-font",k)}catch(e){}})();`
  );
}

/** Read `pf-font` (an empty object when storage is blocked). Browser only. */
export function readStoredFonts(): StoredFonts {
  try {
    return parseStoredFonts(localStorage.getItem(FONT_STORAGE_KEY));
  } catch {
    return {};
  }
}

/** Save one group's choice; the language's default is stored as no choice. Browser only. */
export function writeStoredFont(locale: FontLocale, key: FontKey): void {
  const stored = readStoredFonts();
  if (key === locale.defaultFont) delete stored[locale.fontGroup];
  else stored[locale.fontGroup] = key;
  try {
    if (Object.keys(stored).length === 0) localStorage.removeItem(FONT_STORAGE_KEY);
    else localStorage.setItem(FONT_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage blocked: the choice applies until the page reloads.
  }
}

/** Set `data-font` on <html> to the stored choice for this language, else its default. Browser only. */
export function applyStoredFont(locale: FontLocale): FontKey {
  const key = resolveFont(readStoredFonts(), locale);
  const html = document.documentElement;
  if (html.getAttribute("data-font") !== key) html.setAttribute("data-font", key);
  return key;
}
