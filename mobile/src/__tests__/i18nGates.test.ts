// Localization gates for the phone (docs/localization.md, "Phone app"):
//   1. catalogs: same rules as the web's `npm run i18n:check` (no extra keys,
//      valid ICU, same placeholders as English, every CLDR plural form of the
//      language); a key not translated yet is only a warning (shown in English);
//   2. no hardcoded English left in screens (scripts/i18n/literal-text.js);
//   3. right-to-left: physical left/right styles only where the baseline still
//      allows them, and the baseline only shrinks.
import fs from "fs";
import path from "path";
import { LOCALES } from "../i18n/locales";
import { CATALOGS } from "../i18n/catalogs";
import baseline from "../../scripts/i18n/physical-styles-baseline.json";

import { execFileSync } from "child_process";

const ROOT = path.join(__dirname, "..", "..");

// The checks run in a child node process (scripts/i18n/gates.js): loading the
// TypeScript compiler through jest's transformer takes minutes.
const gates: { catalogErrors: unknown[]; literals: string[]; physical: Record<string, number> } = JSON.parse(
  execFileSync(process.execPath, [path.join(ROOT, "scripts/i18n/gates.js")], { encoding: "utf8", maxBuffer: 64 << 20 }),
);
const countAll = () => gates.physical;

describe("catalogs", () => {
  it("one catalog per registry language, each bundled", () => {
    const files = fs.readdirSync(path.join(ROOT, "src/i18n/messages")).map((f) => f.replace(/\.json$/, "")).sort();
    expect(files).toEqual(LOCALES.map((l) => l.code).sort());
    expect(Object.keys(CATALOGS).sort()).toEqual(files);
  });

  it("have no errors (extra keys, broken ICU, placeholders, plural forms)", () => {
    expect(gates.catalogErrors).toEqual([]);
  });
});

describe("no hardcoded English in screens", () => {
  it("every UI string comes from the catalog", () => {
    expect(gates.literals).toEqual([]);
  });
});

describe("right-to-left styles", () => {
  it("no physical left/right styles beyond the baseline", () => {
    const counts: Record<string, number> = countAll();
    const allowed = baseline as Record<string, number>;
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (allowed[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (baseline ${allowed[file] ?? 0})`);
    expect(over).toEqual([]);
  });

  it("the baseline only shrinks (lower it when a file gets better)", () => {
    const counts: Record<string, number> = countAll();
    const stale = Object.entries(baseline as Record<string, number>)
      .filter(([file, n]) => (counts[file] ?? 0) < n)
      .map(([file, n]) => `${file}: baseline ${n}, now ${counts[file] ?? 0}`);
    expect(stale).toEqual([]);
  });
});
