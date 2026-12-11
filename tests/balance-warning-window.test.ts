/**
 * The "Bank balance check" banner lists only mismatches from the last six
 * months. Pins the cutoff maths and that both the banner and its caller apply
 * the one helper.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  balanceWarningCutoff,
  recentBalanceWarnings,
} from "@/lib/reconcile/balance-warning-window";

describe("balanceWarningCutoff", () => {
  it("is six calendar months before today", () => {
    expect(balanceWarningCutoff("2026-12-11")).toBe("2026-06-11");
    expect(balanceWarningCutoff("2027-02-03")).toBe("2026-08-03");
  });

  it("clamps the day to the target month's length", () => {
    expect(balanceWarningCutoff("2026-08-31")).toBe("2026-02-28");
    expect(balanceWarningCutoff("2028-08-31")).toBe("2028-02-29");
  });
});

describe("recentBalanceWarnings", () => {
  const rows = [
    { date: "2026-06-10" },
    { date: "2026-06-11" },
    { date: "2026-07-20" },
    { date: "2026-07-31" },
  ];

  it("keeps the cutoff day and everything after it", () => {
    expect(recentBalanceWarnings(rows, "2026-12-11").map((r) => r.date)).toEqual([
      "2026-06-11",
      "2026-07-20",
      "2026-07-31",
    ]);
  });

  it("drops a day once it is more than six months old", () => {
    expect(recentBalanceWarnings(rows, "2027-01-25").map((r) => r.date)).toEqual([
      "2026-07-31",
    ]);
    expect(recentBalanceWarnings(rows, "2027-02-01")).toEqual([]);
  });
});

describe("wiring", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

  it("the banner filters what it is given", () => {
    expect(read("src/components/staging/balance-warning-banner.tsx")).toContain(
      "recentBalanceWarnings(allWarnings, localDateISO())",
    );
  });

  it("the review surface decides which banner to show from the filtered list", () => {
    const src = read("src/components/import/staged-review-surface.tsx");
    expect(src).toContain("recentBalanceWarnings(detail?.balanceWarnings ?? [], localDateISO())");
    expect(src).toContain("fileWarnings.length === 0 &&");
  });
});
