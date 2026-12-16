/**
 * npm run i18n:check — every messages/<code>.json agrees with messages/en.json
 * (no extra keys, same ICU arguments, valid syntax, every plural form the
 * language has) and every registry language has a catalog. Exits 1 on any
 * error. Keys a translation hasn't reached yet are listed as warnings (the
 * app shows them in English); `--verbose` names each one. Same checks as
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

const verbose = process.argv.includes("--verbose");
const en = read("en");
const untranslated: string[] = [];
for (const code of files) {
  const problems = checkCatalog(code, read(code), en);
  for (const p of problems) {
    if (p.severity === "error") errors.push(`${p.locale}: ${p.key}: ${p.problem}`);
  }
  const missing = problems.filter((p) => p.severity === "warning");
  if (missing.length) {
    untranslated.push(`${code}: ${missing.length} key(s) not translated yet (shown in English)`);
    if (verbose) for (const p of missing) untranslated.push(`  ${p.key}`);
  }
}

if (untranslated.length) {
  console.warn("i18n:check warnings:");
  for (const w of untranslated) console.warn(`  ${w}`);
  if (!verbose) console.warn("  (npm run i18n:check -- --verbose lists the keys)");
}

if (errors.length) {
  console.error(`i18n:check found ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`i18n:check OK: ${files.join(", ")} agree with en.json.`);
