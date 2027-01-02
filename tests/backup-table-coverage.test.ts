/**
 * Every table that holds a user's data is in a backup, or left out on purpose.
 *
 * The settings page tells people the file holds all their data, and for a long
 * time it didn't: budgets by group, attributes, scenarios, saved views, manual
 * prices and more were added to the app without a thought for the backup, and a
 * restore dropped or orphaned them (2027-01). This is the alarm for the next
 * one. PURE: it reads the schema and the routes as text, no database.
 *
 * When it fails for a table you added, see `src/lib/backup/tables.ts`.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { BACKUP_TABLES } from "@/lib/backup/tables";
import { MORE_SECTIONS } from "@/lib/backup/more-sections";
import { fitToLimit, OPTIONAL_SECTIONS } from "@/lib/backup/limits";
import { isPortableSection, portableEncryptedColumns, portableTextFields } from "@/lib/backup/portable";

const read = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8");

/** Table name in code → its source, for every `pgTable` in the schema. */
function tables(): Map<string, string> {
  const source = read("src/db/schema-pg.ts").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  const marks = [...source.matchAll(/^export const (\w+) = (pgTable\()?/gm)];
  return new Map(
    marks.flatMap((m, i) => (m[2] ? [[m[1], source.slice(m.index, marks[i + 1]?.index ?? source.length)] as const] : [])),
  );
}

/** Tables with a `user_id`, and the ones hanging off those. */
function userTables(): string[] {
  const all = tables();
  const found = new Set([...all].filter(([, body]) => body.includes('"user_id"')).map(([name]) => name));
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const [name, body] of all) {
      for (const [, parent] of body.matchAll(/=>\s*(\w+)\.id\b/g)) if (found.has(parent) && name !== "users") found.add(name);
    }
  }
  return [...found].sort();
}

const exported = Object.entries(BACKUP_TABLES).flatMap(([table, d]) => ("section" in d ? [[table, d.section] as const] : []));

describe("what a backup contains", () => {
  it("decides for every table with user data", () => {
    const listed = userTables();
    expect(listed.length).toBeGreaterThan(70);
    expect(listed).toContain("transactionSplits");
    expect(listed.filter((t) => !(t in BACKUP_TABLES)), "add these to src/lib/backup/tables.ts").toEqual([]);
    expect(Object.keys(BACKUP_TABLES).filter((t) => !listed.includes(t)), "no longer a user table").toEqual([]);
  });

  it("writes and restores every table it says is in the file", () => {
    const more = new Set(MORE_SECTIONS.map((s) => s.key));
    const exportRoute = read("src/app/api/data/export/route.ts");
    const importRoute = read("src/app/api/data/import/route.ts");
    const extras = read("src/lib/backup/more-sections.ts");
    for (const [table, section] of exported) {
      if (more.has(section)) {
        // Read and deleted from the list; the insert is its own code.
        expect(extras, `${table}: no insert in more-sections.ts`).toMatch(new RegExp(`(insert\\w*(<number>)?\\(\\s*schema\\.${table}\\b|\\["${section}", schema\\.${table}\\])`));
        continue;
      }
      expect(exportRoute, `${table}: not exported`).toMatch(new RegExp(`\\b${section}\\b`));
      if (section === "settings") expect(importRoute).toContain("restoreSettings(ctx)");
      else expect(importRoute, `${table}: not restored`).toMatch(new RegExp(`\\bd\\.${section}\\b|\\(d as \\{ ${section}\\b`));
    }
    for (const s of MORE_SECTIONS) expect(exported.map(([, section]) => section)).toContain(s.key);
  });

  it("gives a reason for every table it leaves out", () => {
    for (const [table, d] of Object.entries(BACKUP_TABLES)) {
      if ("leftOut" in d) expect(d.leftOut.length, table).toBeGreaterThan(10);
    }
  });

  it("turns every encrypted column of the added sections into readable text", () => {
    for (const { key, table } of MORE_SECTIONS) {
      const encrypted = Object.keys(getTableColumns(table)).filter((c) => /(Ct|Lookup)$/.test(c));
      const readable = isPortableSection(key) ? [...portableEncryptedColumns(key), ...portableTextFields(key)] : [];
      expect(encrypted.filter((c) => !readable.includes(c)), getTableName(table)).toEqual([]);
    }
  });
});

describe("a backup that would be too large to restore", () => {
  const rows = (bytes: number) => [{ image: "x".repeat(bytes) }];

  it("loses pictures and saved results before anything else, and only as many as needed", () => {
    const data: Record<string, unknown> = {
      transactions: rows(5_000), payeeLogos: rows(10_000), forecastSnapshots: rows(10_000), accountLogos: rows(1_000),
    };
    expect(fitToLimit(data, 21_000)).toEqual(["payeeLogos"]);
    expect(Object.keys(data)).toEqual(["transactions", "forecastSnapshots", "accountLogos"]);
  });

  it("stays complete when it fits, or when leaving those out would not help", () => {
    const small: Record<string, unknown> = { transactions: rows(100), payeeLogos: rows(100) };
    expect(fitToLimit(small, 100_000)).toEqual([]);
    const huge: Record<string, unknown> = { transactions: rows(50_000), payeeLogos: rows(10_000) };
    expect(fitToLimit(huge, 20_000)).toEqual([]);
    expect(Object.keys(huge)).toContain("payeeLogos");
  });

  it("only gives up sections an account can keep or do without", () => {
    for (const key of OPTIONAL_SECTIONS) expect(MORE_SECTIONS.find((s) => s.key === key)?.whenAbsent).not.toBe("gone");
  });
});
