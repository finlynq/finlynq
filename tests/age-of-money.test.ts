/**
 * GH #475: Age of Money walks EVERY expense through the income pool, oldest
 * money first. It used to match only the last 10 expenses against all income
 * ever received, so the figure grew to roughly "days since the first
 * paycheck".
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ageOfMoneyWindowStart, computeAgeOfMoney, type AgeFlow } from "@/lib/age-of-money";

/** Paid 3,000 on the 1st and 15th, spending it all within about two weeks, for `months` months. */
function paycheckToPaycheck(months: number): AgeFlow[] {
  const out: AgeFlow[] = [];
  for (let i = 0; i < months; i++) {
    const y = 2025 + Math.floor(i / 12);
    const m = String((i % 12) + 1).padStart(2, "0");
    out.push({ date: `${y}-${m}-01`, type: "I", amount: 3000 });
    out.push({ date: `${y}-${m}-10`, type: "E", amount: -3000 });
    out.push({ date: `${y}-${m}-15`, type: "I", amount: 3000 });
    out.push({ date: `${y}-${m}-24`, type: "E", amount: -3000 });
  }
  return out;
}

describe("computeAgeOfMoney", () => {
  it("a paycheck-to-paycheck spender shows days, not the age of the oldest income", () => {
    const r = computeAgeOfMoney(paycheckToPaycheck(13), "2026-01-31");
    expect(r.ageInDays).toBe(9);
    expect(r.history).toHaveLength(10);
  });

  it("money kept longer reads older, by how long it sat", () => {
    // One month of buffer: each paycheck is spent a month later.
    const flows: AgeFlow[] = [];
    for (let i = 1; i <= 12; i++) {
      const m = String(i).padStart(2, "0");
      flows.push({ date: `2025-${m}-01`, type: "I", amount: 1000 });
      if (i > 1) flows.push({ date: `2025-${m}-01`, type: "E", amount: -1000 });
    }
    const r = computeAgeOfMoney(flows, "2025-12-31");
    // Same-day income is counted after older money, so each expense spends last month's pay.
    expect(r.ageInDays).toBeGreaterThanOrEqual(28);
    expect(r.ageInDays).toBeLessThanOrEqual(31);
  });

  it("weights an expense across the lots it uses", () => {
    const r = computeAgeOfMoney(
      [
        { date: "2025-01-01", type: "I", amount: 100 },
        { date: "2025-01-21", type: "I", amount: 100 },
        { date: "2025-01-31", type: "E", amount: -200 },
      ],
      "2025-02-01",
    );
    // 100 aged 30 days + 100 aged 10 days.
    expect(r.ageInDays).toBe(20);
  });

  it("a refund goes back into the pool instead of counting as spending", () => {
    const r = computeAgeOfMoney(
      [
        { date: "2025-01-01", type: "I", amount: 100 },
        { date: "2025-01-05", type: "E", amount: -100 },
        { date: "2025-01-10", type: "E", amount: 50 },
        { date: "2025-01-20", type: "E", amount: -50 },
      ],
      "2025-01-31",
    );
    expect(r.history.map((h) => h.ageInDays)).toEqual([4, 10]);
  });

  it("spending with nothing in the pool is not counted, and no data reads 0", () => {
    expect(computeAgeOfMoney([{ date: "2025-01-05", type: "E", amount: -40 }], "2025-02-01")).toEqual({ ageInDays: 0, trend: 0, history: [] });
    expect(computeAgeOfMoney([], "2025-02-01").ageInDays).toBe(0);
  });

  it("an income reversal takes money out without being an expense", () => {
    const r = computeAgeOfMoney(
      [
        { date: "2025-01-01", type: "I", amount: 100 },
        { date: "2025-01-02", type: "I", amount: -100 },
        { date: "2025-01-10", type: "I", amount: 100 },
        { date: "2025-01-20", type: "E", amount: -100 },
      ],
      "2025-01-31",
    );
    expect(r.history).toEqual([{ date: "2025-01-20", ageInDays: 10 }]);
  });

  it("the trend compares with the average as it stood 30 days ago", () => {
    const flows: AgeFlow[] = [
      ...paycheckToPaycheck(12),
      // In 2026-01 money starts sitting longer: income on the 1st, spent on the 28th.
      { date: "2026-01-01", type: "I", amount: 6000 },
      { date: "2026-01-28", type: "E", amount: -6000 },
    ];
    const r = computeAgeOfMoney(flows, "2026-01-31");
    expect(r.trend).toBeGreaterThan(0);
  });

  it("ignores future-dated expenses in the headline figure", () => {
    const r = computeAgeOfMoney(
      [
        { date: "2025-01-01", type: "I", amount: 100 },
        { date: "2025-01-11", type: "E", amount: -50 },
        { date: "2025-03-01", type: "E", amount: -50 },
      ],
      "2025-01-31",
    );
    expect(r.ageInDays).toBe(10);
  });
});

describe("window", () => {
  it("starts 24 months back, clamping the day to the month's length", () => {
    expect(ageOfMoneyWindowStart("2026-11-28")).toBe("2024-11-28");
    expect(ageOfMoneyWindowStart("2026-03-31", 1)).toBe("2026-02-28");
  });

  it("the loader reads one bounded query and converts to the display currency", () => {
    const src = readFileSync("src/lib/age-of-money.ts", "utf8");
    expect(src.match(/\.from\(flows\)/g)).toHaveLength(1);
    expect(src).not.toMatch(/\.limit\(10\)/);
    expect(src).toMatch(/gte\(flows\.date, ageOfMoneyWindowStart\(today\)\)/);
    expect(src).toMatch(/convertReportingSlice\(/);
  });
});
