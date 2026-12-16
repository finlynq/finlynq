/**
 * The font picker is honest for every language (docs/localization.md "Fonts").
 *
 * src/lib/fonts/registry.ts says which scripts each UI font covers and each
 * language (src/lib/i18n/locales.ts) says which scripts it needs. This checks
 * those claims against the real woff2 files in src/fonts (their character
 * maps) and the letters every catalog actually uses, so the picker can never
 * offer a font that would drop a language's letters to a browser fallback.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import {
  FONTS,
  fontBootScript,
  fontsForLocale,
  getFontDef,
  parseStoredFonts,
  resolveFont,
  writingSystemOf,
  type FontDef,
  type FontScript,
} from "@/lib/fonts/registry";
import { LOCALES, type LocaleDef } from "@/lib/i18n/locales";

const ROOT = path.resolve(__dirname, "..");
const FONTS_DIR = path.join(ROOT, "src", "fonts");
const fontsTs = readFileSync(path.join(FONTS_DIR, "fonts.ts"), "utf8");
const fontsCss = readFileSync(path.join(FONTS_DIR, "fonts.css"), "utf8");
const globalsCss = readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");

// ── woff2 → the set of code points the font maps to a glyph ──────────────────

function readBase128(buf: Buffer, pos: { at: number }): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf[pos.at++];
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return value;
  }
  throw new Error("bad UIntBase128");
}

/** The cmap table of a woff2 file (it is never transformed, so it is stored as is). */
function woff2Cmap(file: string): Buffer {
  const buf = readFileSync(file);
  expect(buf.toString("latin1", 0, 4), file).toBe("wOF2");
  const numTables = buf.readUInt16BE(12);
  const compressedSize = buf.readUInt32BE(20);
  const pos = { at: 48 };
  const tables: { tag: number | string; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = buf[pos.at++];
    const tagIndex = flags & 0x3f;
    const version = flags >> 6;
    let tag: number | string = tagIndex;
    if (tagIndex === 63) {
      tag = buf.toString("latin1", pos.at, pos.at + 4);
      pos.at += 4;
    }
    const origLength = readBase128(buf, pos);
    // glyf (10) and loca (11) are transformed at version 0; anything else at a non-zero version.
    const transformed = tagIndex === 10 || tagIndex === 11 ? version === 0 : version !== 0;
    const length = transformed ? readBase128(buf, pos) : origLength;
    tables.push({ tag, length });
  }
  const data = brotliDecompressSync(buf.subarray(pos.at, pos.at + compressedSize));
  let offset = 0;
  for (const t of tables) {
    if (t.tag === 0) return data.subarray(offset, offset + t.length); // 0 = cmap
    offset += t.length;
  }
  throw new Error(`no cmap in ${file}`);
}

function codePoints(file: string): Set<number> {
  const cmap = woff2Cmap(file);
  const out = new Set<number>();
  const n = cmap.readUInt16BE(2);
  for (let i = 0; i < n; i++) {
    const sub = cmap.subarray(cmap.readUInt32BE(4 + i * 8 + 4));
    const format = sub.readUInt16BE(0);
    if (format === 12) {
      const groups = sub.readUInt32BE(12);
      for (let g = 0; g < groups; g++) {
        const start = sub.readUInt32BE(16 + g * 12);
        const end = sub.readUInt32BE(20 + g * 12);
        for (let c = start; c <= end; c++) out.add(c);
      }
    } else if (format === 4) {
      const segX2 = sub.readUInt16BE(6);
      const ends = 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = sub.readUInt16BE(ends + s * 2);
        const start = sub.readUInt16BE(starts + s * 2);
        const delta = sub.readUInt16BE(deltas + s * 2);
        const rangeOffset = sub.readUInt16BE(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let glyph: number;
          if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
          else {
            const at = ranges + s * 2 + rangeOffset + (c - start) * 2;
            glyph = sub.readUInt16BE(at);
            if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph !== 0) out.add(c);
        }
      }
    }
  }
  return out;
}

/** joined variable in fonts.css → its per-subset variables → the files their localFont calls name. */
function filesOf(font: FontDef): string[] {
  const joinedVar = font.family.match(/^var\((--font-[\w-]+)\)$/)?.[1];
  if (!joinedVar) return [];
  const decl = fontsCss.match(new RegExp(`${joinedVar}:\\s*([^;]+);`))?.[1];
  expect(decl, joinedVar).toBeTruthy();
  const subsetVars = [...decl!.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);
  return subsetVars.flatMap((v) => {
    const call = [...fontsTs.matchAll(/localFont\(\{([\s\S]*?)\n\}\);/g)].find((m) =>
      m[1].includes(`variable: "${v}"`),
    );
    expect(call, v).toBeTruthy();
    return [...call![1].matchAll(/(?:src|path): "(\.\/[^"]+)"/g)].map((m) => path.join(FONTS_DIR, m[1]));
  });
}

const coverage = new Map<string, Set<number>>();
for (const font of FONTS) {
  const set = new Set<number>();
  for (const f of filesOf(font)) for (const c of codePoints(f)) set.add(c);
  coverage.set(font.key, set);
}

// ── scripts ──────────────────────────────────────────────────────────────────

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const chars = (s: string) => [...s].map((c) => c.codePointAt(0)!);

/** The letters a font must have to claim a script. */
const SCRIPT_PROBES: Record<FontScript, number[]> = {
  latin: [...range(0x41, 0x5a), ...range(0x61, 0x7a), ...range(0x30, 0x39), ...chars("ÀÉÍÓÚàáâãçéêíñóôõúüßœ")],
  "latin-ext": chars("ĄąĆćĘęŁłŃńŚśŹźŻżĞğİıŞş"),
  cyrillic: [...range(0x410, 0x44f), 0x401, 0x451],
  // Arabic letters plus the ones Urdu adds (ٹ ڈ ڑ ں ھ ہ ی ے and پ چ ژ ک گ).
  arabic: [...range(0x621, 0x63a), ...range(0x641, 0x64a), ...chars("پچژکگٹڈڑںھہیےۓ۔،؟")],
  devanagari: [...range(0x905, 0x914), ...range(0x915, 0x939), ...range(0x93e, 0x94d)],
  bengali: [...chars("অআইঈউঊঋএঐওঔকখগঘঙচছজঝঞটঠডঢণতথদধনপফবভমযরলশষসহড়ঢ়য়"), ...range(0x9be, 0x9c4)],
};

/** Which script a letter belongs to, for the scripts the picker knows (others → null). */
function scriptOf(c: number): "latin" | "cyrillic" | "arabic" | "devanagari" | "bengali" | null {
  if (c <= 0x24f || (c >= 0x1e00 && c <= 0x1eff)) return "latin";
  if (c >= 0x400 && c <= 0x52f) return "cyrillic";
  if ((c >= 0x600 && c <= 0x6ff) || (c >= 0x750 && c <= 0x77f) || (c >= 0xfb50 && c <= 0xfeff)) return "arabic";
  if (c >= 0x900 && c <= 0x97f) return "devanagari";
  if (c >= 0x980 && c <= 0x9ff) return "bengali";
  return null;
}

/** Every letter and mark a catalog uses (the text people read in that language). */
function catalogLetters(code: string): Set<number> {
  const out = new Set<number>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      for (const ch of v) if (/[\p{L}\p{M}]/u.test(ch)) out.add(ch.codePointAt(0)!);
    } else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(JSON.parse(readFileSync(path.join(ROOT, "messages", `${code}.json`), "utf8")));
  return out;
}

const hex = (cs: number[]) => cs.map((c) => `${String.fromCodePoint(c)} U+${c.toString(16).toUpperCase()}`);

describe("font coverage", () => {
  it("every self-hosted font's files map at least its probe letters", () => {
    for (const font of FONTS) {
      if (font.covers === "device") continue;
      expect(coverage.get(font.key)!.size, font.key).toBeGreaterThan(50);
      for (const script of font.covers) {
        const missing = SCRIPT_PROBES[script].filter((c) => !coverage.get(font.key)!.has(c));
        expect(hex(missing), `${font.key} claims ${script}`).toEqual([]);
      }
    }
  });

  it("reads real character maps: Atkinson Hyperlegible has no Cyrillic and no Turkish İ", () => {
    const atkinson = coverage.get("atkinson")!;
    expect(atkinson.has(0x41)).toBe(true);
    expect(atkinson.has(0x416)).toBe(false); // Ж
    expect(atkinson.has(0x130)).toBe(false); // İ
    expect(coverage.get("inter")!.has(0x416)).toBe(true);
    expect(coverage.get("noto-nastaliq-urdu")!.has(0x6d2)).toBe(true); // ے
  });

  it("the picker only offers fonts made for the language's writing system", () => {
    for (const locale of LOCALES) {
      for (const font of fontsForLocale(locale)) {
        if (font.covers === "device") continue;
        expect(font.madeFor, `${font.key} in ${locale.code}`).toBe(writingSystemOf(locale));
      }
    }
  });

  it("the picker never offers a font that lacks a letter the language's catalog uses", () => {
    for (const locale of LOCALES) {
      const needed = [...catalogLetters(locale.code)].filter((c) => {
        const s = scriptOf(c);
        return s !== null && (locale.scripts as readonly string[]).some((ls) => ls === s || (ls === "latin-ext" && s === "latin"));
      });
      for (const font of fontsForLocale(locale)) {
        if (font.covers === "device") continue;
        const missing = needed.filter((c) => !coverage.get(font.key)!.has(c));
        expect(hex(missing), `${font.key} offered in ${locale.code}`).toEqual([]);
      }
    }
  });

  it("a language's letters outside every picker script come from the device (fontFallback)", () => {
    for (const locale of LOCALES) {
      const orphan = [...catalogLetters(locale.code)].filter((c) => scriptOf(c) === null && !/\p{Script=Greek}/u.test(String.fromCodePoint(c)));
      if (orphan.length > 0) expect(locale.fontFallback, `${locale.code} has ${orphan.length} letters no picker font covers`).toBeTruthy();
    }
  });

  it("every language has at least one self-hosted font for its script, and its default is one it offers", () => {
    for (const locale of LOCALES) {
      const offered = fontsForLocale(locale);
      expect(offered.filter((f) => f.covers !== "device").length, locale.code).toBeGreaterThan(0);
      expect(offered.map((f) => f.key), locale.code).toContain(locale.defaultFont);
      expect(offered.map((f) => f.key), locale.code).toContain("system");
    }
  });

  it("languages sharing a font group need the same scripts (one stored choice fits them all)", () => {
    const byGroup = new Map<string, Set<string>>();
    for (const l of LOCALES) {
      const set = byGroup.get(l.fontGroup) ?? new Set();
      set.add(l.scripts.filter((s) => s !== "latin-ext").join(","));
      byGroup.set(l.fontGroup, set);
    }
    for (const [group, set] of byGroup) expect(set.size, group).toBe(1);
  });

  it("the expected lists: Russian loses Atkinson, Arabic gets only Arabic fonts, Nastaliq is Urdu-only", () => {
    const keys = (code: string) => fontsForLocale(LOCALES.find((l) => l.code === code)!).map((f) => f.key);
    const latin = ["geist", "inter", "ibm-plex-sans", "noto-sans", "source-sans-3", "roboto"];
    // Arabic, Hindi and Bengali fonts carry Latin letters but are never offered in a Latin-script language.
    expect(keys("en")).toEqual([...latin, "atkinson", "system"]);
    expect(keys("fr")).toEqual(keys("en"));
    expect(keys("pl")).toEqual([...latin, "system"]);
    expect(keys("ru")).toEqual([...latin, "system"]);
    expect(keys("ru")).not.toContain("atkinson");
    expect(keys("tr")).not.toContain("atkinson");
    expect(keys("ar")).toEqual(["ibm-plex-sans-arabic", "noto-sans-arabic", "cairo", "noto-naskh-arabic", "system"]);
    expect(keys("ur")).toContain("noto-nastaliq-urdu");
    expect(keys("ar")).not.toContain("noto-nastaliq-urdu");
    expect(keys("hi")).toEqual(["noto-sans-devanagari", "mukta", "system"]);
    expect(keys("bn")).toEqual(["noto-sans-bengali", "anek-bangla", "system"]);
    // Chinese, Japanese and Korean: the picker picks the Latin font; the script comes from the device.
    expect(keys("ja")).toEqual(keys("en"));
  });

  it("globals.css has one data-font rule per font, pointing at its family", () => {
    for (const font of FONTS) {
      const rule = globalsCss.match(new RegExp(`\\[data-font="${font.key}"\\] \\{\\s*--font-sans: ([^;]+);`));
      expect(rule?.[1], font.key).toBe(font.family);
    }
  });
});

describe("stored font choice", () => {
  const en: LocaleDef = LOCALES.find((l) => l.code === "en")!;
  const ar: LocaleDef = LOCALES.find((l) => l.code === "ar")!;
  const ru: LocaleDef = LOCALES.find((l) => l.code === "ru")!;

  it("keeps one choice per script group", () => {
    const stored = parseStoredFonts(JSON.stringify({ latin: "inter", arabic: "cairo" }));
    expect(resolveFont(stored, en)).toBe("inter");
    expect(resolveFont(stored, ar)).toBe("cairo");
  });

  it("reads the old single-key value as the Latin choice", () => {
    expect(parseStoredFonts("atkinson")).toEqual({ latin: "atkinson" });
    expect(parseStoredFonts("nonsense")).toEqual({});
    expect(parseStoredFonts("{bad json")).toEqual({});
    expect(parseStoredFonts(JSON.stringify({ latin: "not-a-font", arabic: "cairo" }))).toEqual({ arabic: "cairo" });
  });

  it("a stored font that doesn't cover the language falls back to the language's default", () => {
    // Russian shares nothing with "latin", but a stale cross-group value must still be refused.
    expect(resolveFont({ cyrillic: "atkinson" }, ru)).toBe(ru.defaultFont);
    expect(resolveFont({ arabic: "inter" }, ar)).toBe("ibm-plex-sans-arabic");
    expect(getFontDef(resolveFont({}, ar)).covers).toContain("arabic");
  });

  it("the boot script applies the same rule before first paint", () => {
    const run = (stored: string | null, locale: typeof en) => {
      const attrs: Record<string, string> = {};
      const document = { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } };
      const localStorage = { getItem: () => stored };
      new Function("document", "localStorage", fontBootScript(locale))(document, localStorage);
      return attrs["data-font"];
    };
    expect(run(null, ar)).toBe("ibm-plex-sans-arabic");
    expect(run("inter", en)).toBe("inter");
    expect(run("inter", ar)).toBe("ibm-plex-sans-arabic");
    expect(run(JSON.stringify({ latin: "inter", arabic: "cairo" }), ar)).toBe("cairo");
    expect(run(JSON.stringify({ cyrillic: "atkinson" }), ru)).toBe(ru.defaultFont);
  });
});
