import { describe, it, expect } from "vitest";
import { spendingUnits } from "@/lib/budgets/month-units";
import type { BudgetGroup, BudgetLine } from "@/lib/budgets/month";

const line = (o: Partial<BudgetLine>): BudgetLine => ({
  key: "c:1", categoryId: 1, name: "L", budgeted: null, actual: 0, carriedIn: null, left: null,
  rollover: false, rolloverNegative: "carry", average3: 0, upcoming: 0, status: "unbudgeted", ...o,
});
const group = (o: Partial<BudgetGroup>): BudgetGroup => ({
  key: "g:G", name: "G", byGroup: false, rollover: false, rolloverNegative: "carry", budgeted: null, actual: 0,
  carriedIn: null, left: null, upcoming: 0, average3: 0, status: "ok", lines: [], ...o,
});

describe("spendingUnits", () => {
  it("a group budgeted as one line is ONE unit; its categories are not", () => {
    const units = spendingUnits({
      spending: [
        group({ key: "g:Home", name: "Home", byGroup: true, budgeted: 500, actual: 620, left: -120, status: "over",
          lines: [line({ key: "c:1", actual: 400 }), line({ key: "c:2", actual: 220 })] }),
      ],
    });
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ key: "g:Home", available: 500, spent: 620, left: -120, pctUsed: 124 });
  });

  it("category lines with a budget or a rollover balance are units; unbudgeted lines are not", () => {
    const units = spendingUnits({
      spending: [
        group({ lines: [
          line({ key: "c:1", budgeted: 100, actual: 50, left: 50, status: "ok" }),
          line({ key: "c:2", budgeted: null, actual: 30 }),
          line({ key: "c:3", budgeted: null, carriedIn: 40, rollover: true, actual: 10, left: 30, status: "ok" }),
        ] }),
      ],
    });
    expect(units.map((u) => u.key)).toEqual(["c:1", "c:3"]);
    expect(units[1]).toMatchObject({ available: 40, pctUsed: 25 });
  });
});
