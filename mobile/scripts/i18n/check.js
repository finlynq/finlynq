// The phone's catalog gate (same rules as the web's `npm run i18n:check`):
// every src/i18n/messages/<code>.json against en.json. Errors fail (extra keys,
// broken ICU, placeholders that differ from English, plurals missing a CLDR
// form of the language); a key not translated yet is a warning (it shows in
// English). Run: `node scripts/i18n/check.js [--warnings]`. Also run by
// src/__tests__/i18nCatalogs.test.ts.
const fs = require("fs");
const path = require("path");
const { checkCatalog } = require("./catalog-check.js");

const DIR = path.join(__dirname, "..", "..", "src", "i18n", "messages");

function checkAll() {
  const en = JSON.parse(fs.readFileSync(path.join(DIR, "en.json"), "utf8"));
  const out = [];
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
    const code = file.replace(/\.json$/, "");
    const catalog = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
    out.push(...checkCatalog(code, catalog, en));
  }
  return out;
}

module.exports = { checkAll };

if (require.main === module) {
  const problems = checkAll();
  const errors = problems.filter((p) => p.severity === "error");
  const warnings = problems.filter((p) => p.severity === "warning");
  for (const p of errors) console.log(`ERROR ${p.locale} ${p.key}: ${p.problem}`);
  if (process.argv.includes("--warnings")) for (const p of warnings) console.log(`warn  ${p.locale} ${p.key}: ${p.problem}`);
  const byLocale = {};
  for (const p of warnings) byLocale[p.locale] = (byLocale[p.locale] || 0) + 1;
  console.log(`${errors.length} error(s); untranslated keys per language: ${JSON.stringify(byLocale)}`);
  process.exit(errors.length ? 1 : 0);
}
