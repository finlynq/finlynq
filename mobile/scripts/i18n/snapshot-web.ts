/**
 * Snapshot what the phone mirrors from the web into a test fixture:
 *   - the locale registry (code, names, direction, Intl tag, Beta);
 *   - the web's language negotiation for a list of device tags;
 *   - the web's formatCurrency / formatPercent output in every language;
 *   - the dark-style surface tokens (OKLCH, from globals.css).
 *
 * The web code lives on the `dev` branch, not on `mobile-dev`, so the phone's
 * tests compare against this fixture (src/__tests__/fixtures/web-i18n.json),
 * the same "copy the web's cases" pattern the other mirror tests use. Re-run
 * whenever the web's registry, formatters or dark tokens change:
 *
 *   cd <pf-app checkout on dev>
 *   npx tsx <pf-mobile>/mobile/scripts/i18n/snapshot-web.ts <pf-mobile>/mobile/src/__tests__/fixtures/web-i18n.json
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

(globalThis as { window?: unknown }).window = {}; // setFormatLocale is browser-only

const root = process.cwd();
const out = process.argv[2];
if (!out) throw new Error("usage: snapshot-web.ts <output.json>");

async function main() {
  const { LOCALES, negotiateLocale } = await import(pathToFileURL(path.join(root, "src/lib/i18n/locales.ts")).href);
  const { setFormatLocale } = await import(pathToFileURL(path.join(root, "src/lib/i18n/format-locale.ts")).href);
  const { formatCurrency, formatPercent } = await import(pathToFileURL(path.join(root, "src/lib/currency.ts")).href);

  const locales = LOCALES.map((l: Record<string, unknown>) => ({
    code: l.code, nativeName: l.nativeName, englishName: l.englishName, dir: l.dir, intlTag: l.intlTag, beta: l.beta,
  }));

  const tags = ["en-US", "en_GB", "ar-SA", "ar_EG", "fr-CA", "es-MX", "pt-PT", "pt-BR", "de-AT", "ru", "zh-CN", "zh-TW", "zh-HK",
    "zh-Hans-US", "zh-Hant-TW", "ja-JP", "ko-KR", "id-ID", "in-ID", "ms-MY", "fil-PH", "tl-PH", "hi-IN", "bn-BD", "bn-IN",
    "ur-PK", "ur-IN", "tr-TR", "pl-PL", "nl-NL", "sv-SE", ""];
  const negotiate: Record<string, string | null> = {};
  for (const t of tags) negotiate[t] = t ? negotiateLocale(t.replace(/_/g, "-")) : null;

  const currencies = ["USD", "CAD", "EUR", "GBP", "JPY", "KWD", "INR", "PKR", "BDT", "SAR", "BRL", "XAU", "TEST"];
  const amounts = [0, 1234.5, -1234567.891, 0.5, -0.004];
  const percents: Array<[number, Record<string, unknown>]> = [
    [36.62, { decimals: 2 }], [-4.5, { decimals: 1 }], [12.5, { decimals: 1, signed: true }], [0, { decimals: 0, signed: "positive" }], [1234.5, { decimals: 1 }],
  ];
  const money: Record<string, Record<string, string>> = {};
  const pct: Record<string, string[]> = {};
  for (const l of locales) {
    setFormatLocale(l.code as string);
    const m: Record<string, string> = {};
    for (const c of currencies) for (const a of amounts) m[`${c} ${a}`] = formatCurrency(a, c);
    m["USD 1234.5 d0"] = formatCurrency(1234.5, "USD", { decimals: 0 });
    money[l.code as string] = m;
    pct[l.code as string] = percents.map(([v, o]) => formatPercent(v, o));
  }
  setFormatLocale("en");

  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  const block = (sel: string) => {
    const start = css.indexOf(`${sel} {`);
    const body = css.slice(start, css.indexOf("}", start));
    return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*(oklch\([^)]*\))/g)].map((m) => [m[1], m[2]]));
  };
  const darkStyles = { dim: block('.dark[data-dark-style="dim"]'), midnight: block('.dark[data-dark-style="midnight"]') };

  const git = (() => {
    try {
      return require("node:child_process").execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim();
    } catch {
      return "unknown";
    }
  })();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    JSON.stringify({ source: `pf-app ${git}`, locales, negotiate, currencies, amounts, money, percents, pct, darkStyles }, null, 1) + "\n",
  );
  console.log("wrote", out, "from", git);
}

main();
