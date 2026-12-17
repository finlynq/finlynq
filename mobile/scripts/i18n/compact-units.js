// Derives the compact-amount units (thousand, lakh, 万, million …) for every
// non-English language from CLDR via Node's full ICU. Used by
// __tests__/i18nFormat.test.ts to pin COMPACT_UNITS in src/i18n/format.ts, and
// run by hand (`node scripts/i18n/compact-units.js`) to print a new table.
const TAGS = { ar: "ar-u-nu-latn", fr: "fr-FR", es: "es", "pt-BR": "pt-BR", de: "de-DE", ru: "ru-RU", "zh-Hans": "zh-Hans-CN", "zh-Hant": "zh-Hant-TW", ja: "ja-JP", ko: "ko-KR", id: "id-ID", ms: "ms-MY", fil: "fil-PH", hi: "hi-IN-u-nu-latn", bn: "bn-BD-u-nu-latn", ur: "ur-PK-u-nu-latn", tr: "tr-TR", pl: "pl-PL" };
function compactUnits() {
  const out = {};
  for (const [code, tag] of Object.entries(TAGS)) {
    const rows = [];
    for (let e = 3; e <= 9; e++) {
      const v = 1.5 * 10 ** e;
      const parts = new Intl.NumberFormat(tag, { notation: "compact", maximumFractionDigits: 1 }).formatToParts(v);
      const numText = parts.filter((p) => ["integer", "decimal", "fraction"].includes(p.type)).map((p) => (p.type === "decimal" ? "." : p.value)).join("");
      const tpl = parts.map((p) => (["integer", "decimal", "fraction", "group"].includes(p.type) ? "\u0000" : p.value)).join("").replace(/\u0000+/, "{n}");
      rows.push([e, Math.round(v / Number(numText)), tpl]);
    }
    out[code] = rows;
  }
  return out;
}
module.exports = { compactUnits, TAGS };
if (require.main === module) {
  for (const [k, v] of Object.entries(compactUnits())) console.log(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
}
