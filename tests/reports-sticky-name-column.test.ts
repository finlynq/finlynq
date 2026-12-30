/**
 * Feedback #39: the name column of every report table stays in place while the
 * period columns scroll sideways. Read from the source, because jsdom has no
 * layout: a new row that forgets the classes would leave a hole in the frozen
 * column, which only shows on a narrow screen with data in it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as sticky from "@/app/(app)/reports/_components/sticky-name";

const SOURCE = readFileSync(path.join(process.cwd(), "src/app/(app)/reports/page.tsx"), "utf8");

type Row = { line: number; row: string; cells: string[] };

/** Every table row of the page: its own opening tag and its first two cells' opening tags. */
function tableRows(source: string): Row[] {
  return source
    .split(/(?=<TableRow\b)/)
    .slice(1)
    .map((chunk) => ({
      line: source.slice(0, source.indexOf(chunk)).split("\n").length,
      row: chunk.slice(0, chunk.search(/<Table(Cell|Head)\b/)),
      cells: chunk.split(/(?=<Table(?:Cell|Head)\b)/).slice(1, 3).map((c) => c.split("</Table")[0]),
    }));
}

/** The Balance Sheet has four columns that fit any screen, with a label spanning three; it does not scroll. */
const isBalanceSheet = (r: Row) => r.cells.some((c) => c.includes("balanceSheet."));

describe("report tables keep the name column in place", () => {
  const rows = tableRows(SOURCE).filter((r) => !isBalanceSheet(r));

  it("covers the rows of every period table", () => {
    expect(rows.length).toBeGreaterThanOrEqual(14);
  });

  it("freezes the name cell of every row, and the open/close cell before it", () => {
    const missing = rows
      .filter(({ cells: [first, second] }) =>
        first.includes("STICKY_TOGGLE")
          ? !/STICKY_NAME_AFTER_TOGGLE/.test(second ?? "")
          : !/\bSTICKY_NAME\b/.test(first))
      .map((r) => `page.tsx:${r.line} ${r.cells[0]?.trim().slice(0, 80)}`);
    expect(missing).toEqual([]);
  });

  it("gives every frozen cell the background that matches its row", () => {
    const wrong = rows
      .filter(({ row, cells }) => {
        const want = row.includes("bg-muted/40") ? "total"
          : row.includes("bg-muted/10") ? "nested"
          : row.includes("hover:bg-muted/30") ? "row"
          : "plain";
        const frozen = cells.filter((c) => c.includes("STICKY_"));
        return frozen.some((c) => !c.includes(`STICKY_TINT.${want}`)) || (want !== "total" && !row.includes("REPORT_ROW"));
      })
      .map((r) => `page.tsx:${r.line}`);
    expect(wrong).toEqual([]);
  });

  it("paints frozen cells opaque, so the figures do not show through", () => {
    for (const [name, classes] of Object.entries(sticky.STICKY_TINT)) {
      const backgrounds = classes.split(" ").map((c) => c.slice(c.indexOf("bg-")));
      expect(backgrounds.length, name).toBeGreaterThan(0);
      for (const bg of backgrounds) {
        expect(bg, name).toMatch(/^bg-(card|\[color-mix\(in_srgb,var\(--muted\)_\d+%,var\(--card\)\)\])$/);
      }
    }
  });

  it("follows the reading direction", () => {
    for (const c of [sticky.STICKY_TOGGLE, sticky.STICKY_NAME, sticky.STICKY_NAME_AFTER_TOGGLE]) {
      expect(c).toMatch(/(^| )sticky /);
      expect(c).toMatch(/(^| )start-\d/);
      expect(c).not.toMatch(/(^| )(left|right)-/);
    }
  });
});
