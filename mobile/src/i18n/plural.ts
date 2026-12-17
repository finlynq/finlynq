/**
 * CLDR cardinal plural rules for the registry's languages.
 *
 * Hermes (the phone's JavaScript engine) has no `Intl.PluralRules`, so the
 * rules are written out here from CLDR (plurals.xml). `__tests__/i18nPlural.test.ts`
 * checks every language against Node's `Intl.PluralRules` for 0..2000 and a
 * set of decimals, so a mistake cannot ship.
 */

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

interface Operands {
  /** absolute value */
  n: number;
  /** integer digits */
  i: number;
  /** number of visible fraction digits */
  v: number;
  /** visible fraction digits as an integer */
  f: number;
}

function operands(value: number): Operands {
  const n = Math.abs(value);
  const text = String(n);
  if (/e/i.test(text)) return { n, i: Math.floor(n), v: 0, f: 0 };
  const [int, frac = ""] = text.split(".");
  return { n, i: Number(int), v: frac.length, f: frac ? Number(frac) : 0 };
}

const between = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi;

/** French/Spanish/Portuguese "many": a whole million (1 000 000, 2 000 000 …). */
const isMillions = ({ i, v }: Operands) => v === 0 && i !== 0 && i % 1_000_000 === 0;

const RULES: Record<string, (o: Operands) => PluralCategory> = {
  en: ({ i, v }) => (i === 1 && v === 0 ? "one" : "other"),
  de: ({ i, v }) => (i === 1 && v === 0 ? "one" : "other"),
  ur: ({ i, v }) => (i === 1 && v === 0 ? "one" : "other"),
  tr: ({ n }) => (n === 1 ? "one" : "other"),
  hi: ({ i, n }) => (i === 0 || n === 1 ? "one" : "other"),
  bn: ({ i, n }) => (i === 0 || n === 1 ? "one" : "other"),
  fr: (o) => (o.i === 0 || o.i === 1 ? "one" : isMillions(o) ? "many" : "other"),
  "pt-BR": (o) => (o.i === 0 || o.i === 1 ? "one" : isMillions(o) ? "many" : "other"),
  es: (o) => (o.n === 1 ? "one" : isMillions(o) ? "many" : "other"),
  ar: ({ n }) => {
    if (n === 0) return "zero";
    if (n === 1) return "one";
    if (n === 2) return "two";
    const mod = n % 100;
    if (between(mod, 3, 10)) return "few";
    if (between(mod, 11, 99)) return "many";
    return "other";
  },
  ru: ({ i, v }) => {
    if (v !== 0) return "other";
    const m10 = i % 10;
    const m100 = i % 100;
    if (m10 === 1 && m100 !== 11) return "one";
    if (m10 >= 2 && m10 <= 4 && !(m100 >= 12 && m100 <= 14)) return "few";
    return "many";
  },
  pl: ({ i, v }) => {
    if (v !== 0) return "other";
    if (i === 1) return "one";
    const m10 = i % 10;
    const m100 = i % 100;
    if (m10 >= 2 && m10 <= 4 && !(m100 >= 12 && m100 <= 14)) return "few";
    return "many";
  },
  fil: ({ i, v, f }) => {
    if (v === 0 && (i === 1 || i === 2 || i === 3)) return "one";
    if (v === 0 && ![4, 6, 9].includes(i % 10)) return "one";
    if (v !== 0 && ![4, 6, 9].includes(f % 10)) return "one";
    return "other";
  },
  "zh-Hans": () => "other",
  "zh-Hant": () => "other",
  ja: () => "other",
  ko: () => "other",
  id: () => "other",
  ms: () => "other",
};

/** The plural category of `value` in `locale` (a registry code). */
export function pluralCategory(locale: string, value: number): PluralCategory {
  const rule = RULES[locale] ?? RULES.en;
  return rule(operands(value));
}

/** The languages this file has rules for (the test checks it covers the registry). */
export const PLURAL_LOCALES = Object.keys(RULES);
