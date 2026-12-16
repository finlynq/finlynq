/**
 * npm run i18n:check — every messages/<code>.json matches messages/en.json
 * (same keys, same ICU arguments, valid syntax) and every registry language
 * has a catalog. Exits 1 on any problem. Same checks as
 * tests/i18n-catalogs.test.ts. See docs/localization.md.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { checkCatalog, type Catalog } from "../src/lib/i18n/catalog-check";
import { LOCALE_CODES } from "../src/lib/i18n/locales";

const dir = path.resolve(__dirname, "..", "messages");
const read = (code: string): Catalog =>
  JSON.parse(readFileSync(path.join(dir, `${code}.json`), "utf8")) as Catalog;

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));

const errors: string[] = [];
for (const code of LOCALE_CODES) {
  if (!files.includes(code)) errors.push(`${code}: registry language has no messages/${code}.json`);
}
for (const code of files) {
  if (!(LOCALE_CODES as readonly string[]).includes(code)) {
    errors.push(`${code}: messages/${code}.json is not in src/lib/i18n/locales.ts`);
  }
}

const en = read("en");
for (const code of files) {
  for (const p of checkCatalog(code, read(code), en)) errors.push(`${p.locale}: ${p.key}: ${p.problem}`);
}

if (errors.length) {
  console.error(`i18n:check found ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`i18n:check OK: ${files.join(", ")} match en.json.`);
