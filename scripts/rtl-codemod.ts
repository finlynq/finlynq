/**
 * One-off codemod (2026-12-16): physical Tailwind classes → logical ones
 * across src/ (docs/localization.md). Idempotent; kept so a large branch
 * written before the switch can be converted the same way:
 *
 *   npx tsx scripts/rtl-codemod.ts            # rewrite src/
 *   npx tsx scripts/rtl-codemod.ts --dry-run  # count only
 *
 * The rules live in scripts/rtl-physical-classes.ts.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { findPhysicalClasses, toLogicalClasses } from "./rtl-physical-classes";

const SRC = path.resolve(__dirname, "..", "src");
const dry = process.argv.includes("--dry-run");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(tsx?|css)$/.test(name) ? [full] : [];
  });
}

let files = 0;
let tokens = 0;
for (const file of walk(SRC)) {
  const text = readFileSync(file, "utf8");
  const found = findPhysicalClasses(text);
  if (!found.length) continue;
  files++;
  tokens += found.length;
  if (!dry) writeFileSync(file, toLogicalClasses(text));
}
console.log(`${dry ? "would convert" : "converted"} ${tokens} class(es) in ${files} file(s)`);
