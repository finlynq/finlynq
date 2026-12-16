/**
 * GH #478: a Dark style choice (Black, Dim gray, Midnight blue). Dark mode
 * stays one mode; `data-dark-style` on <html> swaps the surface colours.
 * The option list, the before-paint script and the CSS must name the same
 * styles, or a choice would apply after a flash (or not at all).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DARK_STYLE_OPTIONS, DARK_STYLE_STORAGE_KEY, isDarkStyle } from "@/components/dark-style";

const layout = readFileSync("src/app/layout.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");
const nonDefault = DARK_STYLE_OPTIONS.map((o) => o.key).filter((k) => k !== "black");

describe("dark styles", () => {
  it("offers Black (today's), Dim and Midnight", () => {
    expect(DARK_STYLE_OPTIONS.map((o) => o.key)).toEqual(["black", "dim", "midnight"]);
    expect(isDarkStyle("dim")).toBe(true);
    expect(isDarkStyle("light")).toBe(false);
  });

  it("the before-paint script reads the same key and sets every non-default style", () => {
    expect(layout).toContain(`localStorage.getItem("${DARK_STYLE_STORAGE_KEY}")`);
    for (const k of nonDefault) expect(layout).toContain(`k==="${k}"`);
    expect(layout).toMatch(/fontBootScript\(localeDef\) \+ THEME_FOUC_SCRIPT/);
  });

  it("each non-default style has its colours, scoped to dark mode", () => {
    for (const k of nonDefault) {
      const block = css.match(new RegExp(`\\.dark\\[data-dark-style="${k}"\\] \\{([^}]*)\\}`));
      expect(block, k).toBeTruthy();
      for (const token of ["--background", "--card", "--popover", "--border", "--sidebar"]) {
        expect(block![1], `${k} ${token}`).toContain(`${token}:`);
      }
    }
  });

  it("the setting lives in Settings → General next to the font", () => {
    const page = readFileSync("src/app/(app)/settings/general/page.tsx", "utf8");
    expect(page).toMatch(/useDarkStyle\(\)/);
    expect(page).toMatch(/<Label>\{t\("darkStyle"\)\}<\/Label>/);
    const en = JSON.parse(readFileSync("messages/en.json", "utf8"));
    expect(en.settings.general.darkStyle).toBe("Dark style");
  });
});
