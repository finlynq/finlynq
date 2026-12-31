/**
 * Localization catalogs and registry (docs/localization.md).
 *
 * Same checks as `npm run i18n:check`: every messages/<code>.json has exactly
 * en.json's keys, valid ICU syntax, and the same arguments; every registry
 * language has a catalog and vice versa. Also pins the parts of the framework
 * that make "add a language = one catalog file + one registry line" true.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { checkCatalog, parseIcu, pluralForms, type Catalog } from "@/lib/i18n/catalog-check";
import { LOCALES, LOCALE_CODES, negotiateLocale, getLocaleDef, localeFontFamily } from "@/lib/i18n/locales";
import { LOCALIZED_ROUTE_PREFIXES, isLocalizedPath } from "@/lib/i18n/scope";
import { mergeOverFallback } from "@/i18n/messages";
import { getFontDef } from "@/lib/fonts/registry";

const ROOT = path.resolve(__dirname, "..");
const MESSAGES = path.join(ROOT, "messages");
const read = (code: string): Catalog =>
  JSON.parse(readFileSync(path.join(MESSAGES, `${code}.json`), "utf8")) as Catalog;
const files = readdirSync(MESSAGES)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));

describe("message catalogs", () => {
  it("every registry language has a catalog, and every catalog is registered", () => {
    expect([...files].sort()).toEqual([...LOCALE_CODES].sort());
  });

  for (const code of files) {
    it(`${code}.json agrees with en.json (no extra keys, ICU syntax, arguments, plural forms)`, () => {
      const problems = checkCatalog(code, read(code), read("en"));
      const missing = problems.filter((p) => p.severity === "warning");
      if (missing.length) {
        // Not a failure: the app shows English for these (mergeOverFallback).
        console.warn(`${code}.json: ${missing.length} key(s) not translated yet`);
      }
      expect(problems.filter((p) => p.severity === "error")).toEqual([]);
    });
  }

  it("flags changed rich-text tags and an apostrophe that would print a tag as text", () => {
    const problem = (en: string, tr: string) => checkCatalog("fr", { k: tr }, { k: en }).map((p) => p.problem);
    const en = "Open <b>Settings</b><br></br>now";
    expect(problem(en, "Ouvrez <b>Réglages</b>")).toEqual([]); // a line break may go
    expect(problem(en, "Ouvrez Réglages")).toEqual(["tags are [], English has [b]"]);
    expect(problem(en, "Ouvrez <b>Réglages")[0]).toMatch(/<b> is not closed/);
    expect(problem(en, "Ouvrez l'<b>app</b>")[0]).toMatch(/apostrophe right before a tag/);
  });

  it("en.json itself has no problems", () => {
    expect(checkCatalog("en", read("en"), read("en"))).toEqual([]);
  });

  it("flags a missing key, an extra key and a dropped argument", () => {
    const en = { a: { b: "Hi {name}", c: "x" } };
    const bad = { a: { b: "مرحبا", d: "y" } };
    const problems = checkCatalog("xx", bad, en).map((p) => `${p.key}: ${p.problem}`);
    expect(problems).toContain("a.c: missing");
    const severity = Object.fromEntries(checkCatalog("xx", bad, en).map((p) => [p.key, p.severity]));
    expect(severity["a.c"]).toBe("warning"); // a missing translation shows in English
    expect(severity["a.d"]).toBe("error");
    expect(problems).toContain("a.d: extra key (not in en.json)");
    expect(problems).toContain("a.b: drops {name}");
  });

  it("reads ICU plurals, and requires an `other` branch", () => {
    const p = parseIcu("{count, plural, one {# item} other {# items}} in {place}");
    expect([...p.args].sort()).toEqual(["count", "place"]);
    expect(p.plurals[0].branches).toEqual(["one", "other"]);
    const problems = checkCatalog("xx", { k: "{count, plural, one {#}}" }, { k: "{count, plural, one {#} other {#}}" });
    expect(problems.map((x) => x.problem)).toContain('plural {count} has no "other" branch');
    expect(() => parseIcu("{oops")).toThrow();
  });

  it("a translation's plurals must carry every form its language has", () => {
    expect([...pluralForms("ru")].sort()).toEqual(["few", "many", "one", "other"]);
    expect([...pluralForms("ar")].sort()).toEqual(["few", "many", "one", "other", "two", "zero"]);
    expect(pluralForms("zh-Hans")).toEqual(["other"]);
    const en = { k: "{count, plural, one {# row} other {# rows}}" };
    const ru = { k: "{count, plural, one {# строка} other {# строки}}" };
    expect(checkCatalog("ru", ru, en).map((p) => p.problem)).toEqual(["plural {count} lacks few, many"]);
    const ruOk = { k: "{count, plural, one {# строка} few {# строки} many {# строк} other {# строки}}" };
    expect(checkCatalog("ru", ruOk, en)).toEqual([]);
    expect(checkCatalog("zh-Hans", { k: "{count, plural, other {# 行}}" }, en)).toEqual([]);
  });

  it("Arabic plurals cover the six Arabic forms", () => {
    for (const [key, value] of Object.entries(flattenStrings(read("ar")))) {
      for (const p of parseIcu(value).plurals) {
        if (p.ordinal) continue;
        for (const form of ["zero", "one", "two", "few", "many", "other"]) {
          expect(p.branches, `${key}: ${form}`).toContain(form);
        }
      }
    }
  });

  it("a non-English catalog is merged over English (unreached keys fall back)", () => {
    expect(mergeOverFallback({ a: { b: "B", c: "C" } }, { a: { b: "ب" } })).toEqual({ a: { b: "ب", c: "C" } });
  });
});

function flattenStrings(tree: Catalog, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else Object.assign(out, flattenStrings(v, key));
  }
  return out;
}

describe("locale registry", () => {
  it("English formats with en-CA (formatCurrency's historic tag) and is the default", () => {
    expect(LOCALES[0].code).toBe("en");
    expect(LOCALES[0].intlTag).toBe("en-CA");
    expect(getLocaleDef("zz").code).toBe("en");
  });

  it("Arabic is right-to-left with Western digits and its own font", () => {
    const ar = getLocaleDef("ar");
    expect(ar.dir).toBe("rtl");
    expect(ar.intlTag).toBe("ar-u-nu-latn");
    expect(new Intl.NumberFormat(ar.intlTag).format(1234.5)).toMatch(/1,234\.5/);
  });

  it("every language's default font is a self-hosted font variable defined in src/fonts/fonts.css", () => {
    const css = readFileSync(path.join(ROOT, "src", "fonts", "fonts.css"), "utf8");
    for (const l of LOCALES) {
      const v = getFontDef(l.defaultFont).family.match(/^var\((--font-[\w-]+)\)$/)?.[1];
      expect(v, l.code).toBeTruthy();
      expect(css, l.code).toContain(`${v}:`);
    }
  });

  it("negotiates Accept-Language by primary subtag and q-weight", () => {
    expect(negotiateLocale("ar-SA,ar;q=0.9,en;q=0.8")).toBe("ar");
    expect(negotiateLocale("fr-FR,fr;q=0.9,en;q=0.5,ar;q=0.4")).toBe("fr");
    expect(negotiateLocale("en;q=0.2, ar;q=0.8")).toBe("ar");
    expect(negotiateLocale("pt-BR")).toBe("pt-BR");
    expect(negotiateLocale("pt-PT,pt;q=0.9")).toBe("pt-BR");
    expect(negotiateLocale("zh-CN,zh;q=0.9")).toBe("zh-Hans");
    expect(negotiateLocale("zh-Hans-SG")).toBe("zh-Hans");
    expect(negotiateLocale("zh-TW,en;q=0.5")).toBe("zh-Hant");
    expect(negotiateLocale("zh-HK")).toBe("zh-Hant");
    expect(negotiateLocale("zh-Hant")).toBe("zh-Hant");
    expect(negotiateLocale("zh")).toBe("zh-Hans");
    expect(negotiateLocale("de-AT")).toBe("de");
    expect(negotiateLocale("ja-JP")).toBe("ja");
    expect(negotiateLocale("tl-PH")).toBe("fil");
    expect(negotiateLocale("in")).toBe("id");
    expect(negotiateLocale("ur-IN")).toBe("ur");
    expect(negotiateLocale("sw")).toBeNull();
    expect(negotiateLocale("")).toBeNull();
    expect(negotiateLocale(null)).toBeNull();
  });

  it("every language but English is marked Beta, and Chinese brings a system CJK font stack", () => {
    for (const l of LOCALES) expect(l.beta, l.code).toBe(l.code !== "en");
    const zh = getLocaleDef("zh-Hans");
    expect(zh.defaultFont).toBe("geist");
    expect(localeFontFamily(zh)).toMatch(/^var\(--font-sans\), "PingFang SC"/);
    // Arabic, Urdu, Hindi and Bengali fonts are self-hosted picker fonts (data-font), not a --font-locale override.
    expect(localeFontFamily(getLocaleDef("ar"))).toBeNull();
    expect(getLocaleDef("ar").defaultFont).toBe("ibm-plex-sans-arabic");
    expect(localeFontFamily(getLocaleDef("hi"))).toBeNull();
    expect(localeFontFamily(getLocaleDef("fr"))).toBeNull();
    expect(localeFontFamily(getLocaleDef("zh-Hant"))).toMatch(/"PingFang TC"/);
    expect(localeFontFamily(getLocaleDef("ur"))).toBeNull();
    expect(getLocaleDef("ur").dir).toBe("rtl");
    // Western digits wherever the language's default numbering system is not latn.
    for (const code of ["bn", "ur", "hi"]) {
      const tag = getLocaleDef(code).intlTag;
      expect(new Intl.NumberFormat(tag).format(1234), code).toMatch(/^1[,.\u00a0\u202f]?234$/);
    }
  });

  it("messages are loaded by code with no per-language import list", () => {
    const loader = readFileSync(path.join(ROOT, "src", "i18n", "messages.ts"), "utf8");
    expect(loader).toContain("import(`../../messages/${locale}.json`)");
  });
});

describe("localized scope", () => {
  it("the translated pages are exactly the (app) folders minus /admin", () => {
    const appDir = path.join(ROOT, "src", "app", "(app)");
    const folders = readdirSync(appDir)
      .filter((n) => statSync(path.join(appDir, n)).isDirectory() && n !== "admin")
      .map((n) => `/${n}`)
      .sort();
    expect([...LOCALIZED_ROUTE_PREFIXES].sort()).toEqual(folders);
  });

  it("marketing, sign-in and admin stay English", () => {
    expect(isLocalizedPath("/dashboard")).toBe(true);
    expect(isLocalizedPath("/settings/general")).toBe(true);
    expect(isLocalizedPath("/")).toBe(false);
    expect(isLocalizedPath("/cloud")).toBe(false);
    expect(isLocalizedPath("/admin")).toBe(false);
    expect(isLocalizedPath("/vs/actual")).toBe(false);
    expect(isLocalizedPath("/transactionsX")).toBe(false);
  });

  it("the root layout sets lang and dir from the resolved locale", () => {
    const layout = readFileSync(path.join(ROOT, "src", "app", "layout.tsx"), "utf8");
    expect(layout).toMatch(/lang=\{localeDef\.code\}/);
    expect(layout).toMatch(/dir=\{localeDef\.dir\}/);
    expect(layout).not.toMatch(/lang="en"/);
    expect(existsSync(path.join(ROOT, "src", "i18n", "request.ts"))).toBe(true);
  });
});
