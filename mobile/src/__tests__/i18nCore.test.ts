// The phone's translation layer against the web (docs/localization.md,
// "Phone app"). The web side is a fixture snapshotted from pf-app `dev` by
// scripts/i18n/snapshot-web.ts (the web's i18n code is not on mobile-dev);
// re-run that script when the web's registry, formatters or dark tokens change.
import web from "./fixtures/web-i18n.json";
import { LOCALES, matchLocaleTag, matchDeviceLocales, getLocaleDef } from "../i18n/locales";
import { pluralCategory, PLURAL_LOCALES } from "../i18n/plural";
import { renderMessage } from "../i18n/icu";
import { setActiveLocale, latinDigits, stripIsolates } from "../i18n/active";
import { formatPercent, compactNumber, COMPACT_UNITS, monthNames } from "../i18n/format";
import { formatCurrency, formatCompactMoney, formatWholeMoney } from "../lib/format";
import { darkColors, darkColorsFor, DARK_STYLE_SURFACES } from "../theme/colors";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { compactUnits } = require("../../scripts/i18n/compact-units.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { oklchToHex } = require("../../scripts/oklch.js");

afterEach(() => setActiveLocale("en"));

describe("locale registry mirrors the web", () => {
  it("has the web's languages with the same names, direction, Intl tag and Beta flag", () => {
    expect(LOCALES.map((l) => ({ ...l }))).toEqual(web.locales);
  });

  it("matches a device language like the web's Accept-Language negotiation", () => {
    for (const [tag, expected] of Object.entries(web.negotiate)) {
      expect([tag, tag ? matchLocaleTag(tag) : null]).toEqual([tag, expected]);
    }
  });

  it("tells iOS the app speaks every registry language", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const app = require("../../app.json");
    expect([...app.expo.ios.infoPlist.CFBundleLocalizations].sort()).toEqual(LOCALES.map((l) => l.code).sort());
  });

  it("takes the first preferred device language the app has, else English", () => {
    expect(matchDeviceLocales(["nl-NL", "ar-EG", "en-US"])).toBe("ar");
    expect(matchDeviceLocales(["sv-SE"])).toBe("en");
    expect(matchDeviceLocales([])).toBe("en");
  });
});

describe("plural rules (Hermes has no Intl.PluralRules)", () => {
  it("cover every registry language", () => {
    expect([...PLURAL_LOCALES].sort()).toEqual(LOCALES.map((l) => l.code).sort());
  });

  it("agree with CLDR (Node's Intl.PluralRules) for whole numbers and decimals", () => {
    const values = [
      ...Array.from({ length: 2001 }, (_, i) => i),
      1_000_000, 2_000_000, 0.5, 1.5, 2.5, 0.1, 1.1, 3.25, 10.4, 21.7, 101.01,
    ];
    for (const l of LOCALES) {
      const rules = new Intl.PluralRules(l.intlTag);
      for (const v of values) {
        expect([l.code, v, pluralCategory(l.code, v)]).toEqual([l.code, v, rules.select(v)]);
      }
    }
  });
});

describe("ICU messages", () => {
  const n = (x: number) => String(x);
  it("renders values, plurals with # and =0, and select", () => {
    const msg = "{count, plural, =0 {No rows} one {# row} other {# rows}} in {name}";
    expect(renderMessage(msg, { count: 0, name: "A" }, "en", n)).toBe("No rows in A");
    expect(renderMessage(msg, { count: 1, name: "A" }, "en", n)).toBe("1 row in A");
    expect(renderMessage(msg, { count: 7, name: "A" }, "en", n)).toBe("7 rows in A");
    const sel = "{kind, select, expense {Spent} income {Earned} other {Moved}}";
    expect(renderMessage(sel, { kind: "income" }, "en", n)).toBe("Earned");
    expect(renderMessage(sel, { kind: "x" }, "en", n)).toBe("Moved");
  });

  it("uses the language's plural forms (Arabic six, Russian four)", () => {
    const ar = "{count, plural, zero {z} one {o} two {t} few {f} many {m} other {x}}";
    expect([0, 1, 2, 3, 11, 100].map((c) => renderMessage(ar, { count: c }, "ar", n))).toEqual(["z", "o", "t", "f", "m", "x"]);
    const ru = "{count, plural, one {# строка} few {# строки} many {# строк} other {# строки}}";
    expect([1, 2, 5, 21].map((c) => renderMessage(ru, { count: c }, "ru", n))).toEqual(["1 строка", "2 строки", "5 строк", "21 строка"]);
  });

  it("keeps ICU quoting and apostrophes", () => {
    expect(renderMessage("Couldn't save", {}, "en", n)).toBe("Couldn't save");
    expect(renderMessage("Use '{name}' literally", { name: "x" }, "en", n)).toBe("Use {name} literally");
    expect(renderMessage("It''s {a}", { a: "ok" }, "en", n)).toBe("It's ok");
  });
});

describe("formatting follows the language like the web", () => {
  it("formats money exactly like the web in every language", () => {
    for (const l of LOCALES) {
      setActiveLocale(l.code);
      const expected = (web.money as Record<string, Record<string, string>>)[l.code];
      for (const c of web.currencies) {
        for (const a of web.amounts) {
          if (l.code === "en" && c === "TEST") continue; // English keeps the phone's own fallback (below)
          expect([l.code, c, a, formatCurrency(a, c)]).toEqual([l.code, c, a, expected[`${c} ${a}`]]);
        }
      }
      expect(formatCurrency(1234.5, "USD", { decimals: 0 })).toBe(expected["USD 1234.5 d0"]);
    }
  });

  it("keeps English byte-identical to the phone's old output", () => {
    setActiveLocale("en");
    expect(formatCurrency(-1234.5, "USD")).toBe("-$1,234.50");
    expect(formatCurrency(1234.5, "CAD")).toBe("C$1,234.50");
    expect(formatCurrency(1234.5, "EUR")).toBe("€1,234.50");
    expect(formatCurrency(1234.5, "JPY")).toBe("JP¥1,235");
    expect(formatCurrency(1234.5, "TEST")).toBe("TEST 1234.50");
    expect(formatWholeMoney(8056.6, "USD")).toBe("$8,057");
    expect(formatWholeMoney(0.4, "USD")).toBe("<$1");
    expect(formatCompactMoney(39_900, "USD")).toBe("$39.9k");
    expect(formatCompactMoney(1_200_000, "CAD")).toBe("$1.2M");
    expect(formatPercent(36.62, { decimals: 2 })).toBe("36.62%");
    expect(formatPercent(12.5, { decimals: 1, signed: true })).toBe("+12.5%");
    expect(formatPercent(0, { decimals: 0, signed: "positive" })).toBe("0%");
    expect(monthNames("short")[2]).toBe("Mar");
  });

  it("formats percentages like the web outside English", () => {
    for (const l of LOCALES) {
      if (l.code === "en") continue;
      setActiveLocale(l.code);
      const got = web.percents.map(([v, o]) => formatPercent(v as number, o as unknown as Parameters<typeof formatPercent>[1]));
      expect([l.code, got]).toEqual([l.code, (web.pct as Record<string, string[]>)[l.code]]);
    }
  });

  it("writes Western digits in every language", () => {
    for (const l of LOCALES) {
      setActiveLocale(l.code);
      const text = stripIsolates(formatCurrency(-1234567.5, "EUR") + formatPercent(12.5, { decimals: 1 }) + monthNames("short").join(""));
      expect([l.code, /[٠-٩۰-۹०-९০-৯]/.test(text)]).toEqual([l.code, false]);
    }
    expect(latinDigits("١٬٢٣٤٫٥٠ ۱۲ १२ ১২")).toBe("1,234.50 12 12 12");
  });

  it("uses CLDR's compact units (lakh, 万, Mio.) from the table", () => {
    expect(COMPACT_UNITS).toEqual(compactUnits());
    // The same text as Intl's own compact notation (CLDR uses no-break spaces).
    const cldr = (tag: string, v: number) =>
      new Intl.NumberFormat(tag, { notation: "compact", maximumFractionDigits: 1 }).format(v);
    for (const [code, v] of [["hi", 150_000], ["ja", 39_900], ["de", 2_500_000], ["ar", 12_300], ["ko", 1_200_000], ["ur", 45_000_000]] as const) {
      setActiveLocale(code);
      expect([code, stripIsolates(compactNumber(v))]).toEqual([code, cldr(getLocaleDef(code).intlTag, v)]);
    }
    setActiveLocale("de");
    expect(stripIsolates(formatCompactMoney(2_500_000, "EUR"))).toBe(`${cldr("de-DE", 2_500_000)}\u00a0€`);
  });

  it("isolates amounts right to left so signs stay in place", () => {
    setActiveLocale("ur");
    expect(formatCurrency(-5, "USD")).toMatch(/^⁦.*⁩$/);
    setActiveLocale("fr");
    expect(formatCurrency(-5, "USD")).not.toMatch(/⁦/);
  });

  it("knows each language's direction", () => {
    expect(getLocaleDef("ar").dir).toBe("rtl");
    expect(getLocaleDef("ur").dir).toBe("rtl");
    expect(LOCALES.filter((l) => l.dir === "rtl").map((l) => l.code)).toEqual(["ar", "ur"]);
  });
});

describe("dark styles match the web", () => {
  it("Dim and Midnight surfaces are the web's tokens", () => {
    const map: Record<string, string> = {
      background: "background", card: "card", popover: "elevated", secondary: "secondary", muted: "muted",
      "muted-foreground": "mutedForeground", accent: "accent", border: "border", input: "input",
      sidebar: "sidebar", "sidebar-border": "sidebarBorder",
    };
    for (const style of ["dim", "midnight"] as const) {
      const tokens = (web.darkStyles as Record<string, Record<string, string>>)[style];
      for (const [cssName, phoneName] of Object.entries(map)) {
        const [, L, C, H] = tokens[cssName].match(/oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/)!;
        const hex = oklchToHex(Number(L), Number(C), Number(H));
        expect([style, phoneName, DARK_STYLE_SURFACES[style][phoneName as keyof typeof darkColors]]).toEqual([style, phoneName, hex]);
      }
    }
  });

  it("Black is the dark palette unchanged and only surfaces change", () => {
    expect(darkColorsFor("black")).toBe(darkColors);
    for (const style of ["dim", "midnight"] as const) {
      const c = darkColorsFor(style);
      for (const key of ["foreground", "primary", "pos", "neg", "chart1", "chart2", "destructive", "sidebarPrimary"] as const) {
        expect(c[key]).toBe(darkColors[key]);
      }
    }
  });
});

describe("text the server writes", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { localizedServerText } = require("../i18n");
  it("shows the server's English in English and the catalog's message elsewhere", () => {
    setActiveLocale("en");
    expect(localizedServerText("3 accounts had problems.", "serverMessages.simplefinSync.problems", { count: 3 })).toBe("3 accounts had problems.");
    setActiveLocale("de");
    expect(localizedServerText("Server text", "no.such.key")).toBe("Server text");
    expect(localizedServerText("Server text", null)).toBe("Server text");
  });
});
