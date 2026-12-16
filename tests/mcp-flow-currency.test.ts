/**
 * GH #518: MCP `get_spending_trends` and `get_income_statement` added up
 * amounts in different currencies as if they were one (10 USD + 1,000 JPY =
 * 1,010 "USD"). Both now group by currency + reporting currency and convert
 * each slice through `mergeFlowSlices` -> `convertReportingSlice`, the rule
 * the web Reports use.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mergeFlowSlices, type FlowSlice } from "@/lib/reports/flow-slices";

// Rate map for display USD: 1 JPY = 0.0067 USD, 1 EUR = 1.1 USD.
const rateMap = new Map([
  ["USD", 1],
  ["JPY", 0.0067],
  ["EUR", 1.1],
]);

type Cat = FlowSlice & { category_id: number };
const byCategory = (rows: Cat[], display = "USD") =>
  mergeFlowSlices(rows, (r) => String(r.category_id), display, rateMap);

describe("mergeFlowSlices", () => {
  it("the issue's example: 10 USD + 1,000 JPY is about 16.70 USD, not 1,010", () => {
    const [food] = byCategory([
      { category_id: 1, currency: "USD", reporting_currency: null, total_amount: -10, total_reporting: null, count: 1 },
      { category_id: 1, currency: "JPY", reporting_currency: null, total_amount: -1000, total_reporting: null, count: "1" },
    ]);
    expect(food.total).toBeCloseTo(-16.7, 6);
    expect(food.count).toBe(2);
  });

  it("uses the stored historical reporting amount when it is in the display currency", () => {
    const [food] = byCategory([
      { category_id: 1, currency: "JPY", reporting_currency: "USD", total_amount: -1000, total_reporting: "-6.50", count: 1 },
    ]);
    expect(food.total).toBe(-6.5);
  });

  it("ignores a stored reporting amount in another currency and converts at today's rate", () => {
    const [food] = byCategory([
      { category_id: 1, currency: "JPY", reporting_currency: "CAD", total_amount: -1000, total_reporting: -9.2, count: 1 },
    ]);
    expect(food.total).toBeCloseTo(-6.7, 6);
  });

  it("converts a slice whose reporting total is missing (null) from its amount", () => {
    const [food] = byCategory([
      { category_id: 1, currency: "EUR", reporting_currency: "USD", total_amount: -20, total_reporting: null, count: 2 },
    ]);
    expect(food.total).toBeCloseTo(-22, 6);
  });

  it("keeps categories apart and in first-seen order", () => {
    const merged = byCategory([
      { category_id: 2, currency: "USD", reporting_currency: "USD", total_amount: -5, total_reporting: -5, count: 1 },
      { category_id: 1, currency: "EUR", reporting_currency: null, total_amount: -10, total_reporting: null, count: 1 },
      { category_id: 2, currency: "EUR", reporting_currency: null, total_amount: -10, total_reporting: null, count: 1 },
    ]);
    expect(merged.map((m) => m.row.category_id)).toEqual([2, 1]);
    expect(merged[0].total).toBeCloseTo(-16, 6);
    expect(merged[1].total).toBeCloseTo(-11, 6);
  });
});

describe("wiring: the two MCP tools convert per currency", () => {
  const src = readFileSync("mcp-server/tools/reads.ts", "utf8");
  const tool = (name: string) => {
    const start = src.indexOf(`"${name}",`);
    expect(start, name).toBeGreaterThan(-1);
    return src.slice(start, src.indexOf("server.tool(", start));
  };

  for (const name of ["get_spending_trends", "get_income_statement"]) {
    it(`${name} groups by currency and merges through mergeFlowSlices`, () => {
      const body = tool(name);
      expect(body).toMatch(/GROUP BY[^`]*t\.currency, t\.reporting_currency/);
      expect(body).toContain("FLOW_REPORTING_TOTAL");
      expect(body).toContain("mergeFlowSlices(");
      expect(body).toContain("getRateMap(reporting, userId)");
      expect(body).not.toMatch(/SUM\(t\.amount\) AS total\b(?!_)/);
    });
  }
});
