// Generates src/i18n/currency-names.json: the phone's currency names in every
// non-English language, from Node's Intl.DisplayNames (type "currency") with
// each registry Intl tag. Hermes has no Intl.DisplayNames, so the app ships
// this table instead (src/i18n/currency-names.ts reads it; English stays the
// hand-written label table there).
//
//   node scripts/i18n/currency-names.js
//
// Codes come from ENGLISH_CURRENCY_NAMES in src/i18n/currency-names.ts and
// languages from LOCALES in src/i18n/locales.ts, so adding either is: edit that
// file, rerun this. Needs a Node with full ICU (the default build).
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const namesSrc = fs.readFileSync(path.join(root, "src/i18n/currency-names.ts"), "utf8");
const localesSrc = fs.readFileSync(path.join(root, "src/i18n/locales.ts"), "utf8");

const englishBlock = namesSrc.match(/ENGLISH_CURRENCY_NAMES[^=]*=\s*\{([\s\S]*?)\};/);
if (!englishBlock) throw new Error("ENGLISH_CURRENCY_NAMES not found in currency-names.ts");
const codes = [...englishBlock[1].matchAll(/^\s*([A-Z]{3}):/gm)].map((m) => m[1]);
if (codes.length === 0) throw new Error("no currency codes found");

const locales = [...localesSrc.matchAll(/\{\s*code:\s*"([^"]+)"[^}]*?intlTag:\s*"([^"]+)"/g)].map((m) => ({
  code: m[1],
  intlTag: m[2],
}));
if (!locales.some((l) => l.code === "en")) throw new Error("locale registry not parsed");

const out = {};
for (const { code, intlTag } of locales) {
  if (code === "en") continue;
  const names = new Intl.DisplayNames([intlTag], { type: "currency", fallback: "none" });
  const table = {};
  for (const ccy of codes) {
    const name = names.of(ccy);
    if (name && name !== ccy) table[ccy] = name;
  }
  out[code] = table;
}

const file = path.join(root, "src/i18n/currency-names.json");
fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
console.log(`${path.relative(root, file)}: ${Object.keys(out).length} languages x ${codes.length} codes, ${fs.statSync(file).size} bytes`);
