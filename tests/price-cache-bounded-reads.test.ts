/**
 * `price_cache` is a shared table that grows every day, so a request must never
 * load all of it. GET /api/rebalancing did, then rescanned the rows once per
 * row; that is the likely cause of the 2026-12-24 production freeze (one
 * request held the event loop for minutes).
 *
 * Gate: every Drizzle read of the table is followed directly by `.where(`.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");
const READ = /\.from\(\s*(?:\w+\.)?priceCache\s*\)/g;

function unfilteredReads(src: string): number {
  return [...src.matchAll(READ)].filter((m) => !/^\s*\.where\(/.test(src.slice(m.index + m[0].length))).length;
}

const files = ["src", "mcp-server"].flatMap((dir) =>
  (readdirSync(path.join(ROOT, dir), { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("node_modules"))
    .map((f) => path.join(dir, f)),
);

describe("price_cache reads", () => {
  it("recognises an unfiltered read", () => {
    expect(unfilteredReads("db.select().from(schema.priceCache).all()")).toBe(1);
    expect(unfilteredReads("db.select().from(schema.priceCache)\n  .where(x)")).toBe(0);
  });

  it("are always filtered", () => {
    let reads = 0;
    const offenders: string[] = [];
    for (const file of files) {
      const src = readFileSync(path.join(ROOT, file), "utf8");
      reads += src.match(READ)?.length ?? 0;
      if (unfilteredReads(src) > 0) offenders.push(file);
    }
    expect(reads).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });
});
