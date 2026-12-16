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
import { checkCatalog, parseIcu, type Catalog } from "@/lib/i18n/catalog-check";
import { LOCALES, LOCALE_CODES, negotiateLocale, getLocaleDef } from "@/lib/i18n/locales";
import { LOCALIZED_ROUTE_PREFIXES, isLocalizedPath } from "@/lib/i18n/scope";
import { mergeOverFallback } from "@/i18n/messages";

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
    it(`${code}.json matches en.json (keys, ICU syntax, arguments)`, () => {
      expect(checkCatalog(code, read(code), read("en"))).toEqual([]);
    });
  }

  it("flags a missing key, an extra key and a dropped argument", () => {
    const en = { a: { b: "Hi {name}", c: "x" } };
    const bad = { a: { b: "مرحبا", d: "y" } };
    const problems = checkCatalog("xx", bad, en).map((p) => `${p.key}: ${p.problem}`);
    expect(problems).toContain("a.c: missing");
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

  it("Arabic plurals cover the categories Arabic uses", () => {
    // Arabic has six plural forms; any `plural` in ar.json must at least have
    // the ones Intl actually selects for whole numbers it's likely to see.
    const ar = read("ar");
    const flat = JSON.stringify(ar);
    const plurals = [...flat.matchAll(/plural,/g)].length;
    if (plurals === 0) return;
    for (const [key, value] of Object.entries(flattenStrings(ar))) {
      for (const p of parseIcu(value).plurals) {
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

  it("every registry font is a self-hosted font variable defined in src/fonts/fonts.css", () => {
    const css = readFileSync(path.join(ROOT, "src", "fonts", "fonts.css"), "utf8");
    for (const l of LOCALES) {
      if (l.font) expect(css, l.code).toContain(`${l.font}:`);
    }
  });

  it("negotiates Accept-Language by primary subtag and q-weight", () => {
    expect(negotiateLocale("ar-SA,ar;q=0.9,en;q=0.8")).toBe("ar");
    expect(negotiateLocale("fr-FR,fr;q=0.9,en;q=0.5,ar;q=0.4")).toBe("en");
    expect(negotiateLocale("en;q=0.2, ar;q=0.8")).toBe("ar");
    expect(negotiateLocale("fr")).toBeNull();
    expect(negotiateLocale("")).toBeNull();
    expect(negotiateLocale(null)).toBeNull();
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
