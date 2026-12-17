/**
 * Right-to-left layout guardrails (docs/localization.md, Phase 3).
 *
 * 1. No file under src/ gains a direction-specific Tailwind class beyond
 *    scripts/physical-classes-baseline.ts (it only shrinks).
 * 2. The codemod rules map each physical class to its logical twin.
 * 3. `cn()` merges logical classes the way it merged the physical ones, so the
 *    switch can't change what English renders when a caller overrides padding
 *    or margin (`px-2` over a component's `pe-3`).
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { findPhysicalClasses, toLogicalClasses } from "../scripts/rtl-physical-classes";
import { PHYSICAL_CLASS_BASELINE } from "../scripts/physical-classes-baseline";
import { cn } from "@/lib/utils";

const ROOT = path.resolve(__dirname, "..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(tsx?|css)$/.test(name) ? [full] : [];
  });
}

describe("logical Tailwind classes", () => {
  it("no file under src/ has more physical classes than its baseline", () => {
    const over: string[] = [];
    const counts: Record<string, number> = {};
    for (const file of walk(path.join(ROOT, "src"))) {
      const rel = path.relative(ROOT, file).split(path.sep).join("/");
      const found = findPhysicalClasses(readFileSync(file, "utf8"));
      if (!found.length) continue;
      counts[rel] = found.length;
      if (found.length > (PHYSICAL_CLASS_BASELINE[rel] ?? 0)) {
        over.push(`${rel}: ${found.join(", ")} (use ms-/me-/ps-/pe-/start-/end-/text-start/text-end/border-s/border-e/rounded-s/rounded-e)`);
      }
    }
    expect(over).toEqual([]);
    // The baseline only shrinks: an entry above the real count must come down.
    for (const [rel, allowed] of Object.entries(PHYSICAL_CLASS_BASELINE)) {
      expect(counts[rel] ?? 0, `${rel}: lower its baseline to ${counts[rel] ?? 0}`).toBe(allowed);
    }
  });

  it("maps each physical class to its logical twin", () => {
    const pairs: [string, string][] = [
      ["ml-2", "ms-2"], ["-mr-1", "-me-1"], ["pl-2.5", "ps-2.5"], ["pr-[3px]", "pe-[3px]"],
      ["md:ml-auto", "md:ms-auto"], ["hover:pl-4", "hover:ps-4"],
      ["left-0", "start-0"], ["right-full", "end-full"], ["-left-1", "-start-1"],
      ["text-left", "text-start"], ["text-right", "text-end"],
      ["border-l", "border-s"], ["border-r-2", "border-e-2"], ["border-l-primary/40", "border-s-primary/40"],
      ["rounded-l-md", "rounded-s-md"], ["rounded-tr-lg", "rounded-se-lg"], ["rounded-bl", "rounded-es"],
      ["float-right", "float-end"],
    ];
    for (const [from, to] of pairs) {
      expect(toLogicalClasses(`"flex ${from} gap-2"`), from).toBe(`"flex ${to} gap-2"`);
    }
  });

  it("leaves centering, prose and look-alikes alone", () => {
    for (const keep of [
      '"left-1/2 -translate-x-1/2"',
      '"reads left-to-right"',
      '"the right-hand side"',
      '"px-2 mx-auto inset-x-0"',
      "// shift left by 2",
    ]) {
      expect(findPhysicalClasses(keep), keep).toEqual([]);
    }
  });

  it("cn() merges logical classes like it merged physical ones", () => {
    const cases = [
      "pr-3 px-2", "px-2 pr-3", "ml-2 mx-0", "mx-0 ml-2", "left-2 inset-x-0",
      "p-3 pl-2", "pl-2 p-3", "border-l-2 border-x-0", "border-l-primary border-x-transparent",
      "rounded-l-md rounded-none", "text-left text-center", "pl-2 pl-4", "mr-1 m-0",
    ];
    for (const physical of cases) {
      expect(cn(toLogicalClasses(physical)), physical).toBe(toLogicalClasses(cn(physical)));
    }
  });
});
