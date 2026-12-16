import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildScheduleEvents,
  detectedType,
  subscriptionType,
  detectedSuggestions,
  effectiveNextDate,
  subscriptionTotals,
  type RecurringRow,
  type SubscriptionRow,
} from "@/lib/subscriptions/calendar-events";

const sub = (over: Partial<SubscriptionRow>): SubscriptionRow => ({
  id: 1,
  name: "Netflix",
  amount: 15,
  currency: "USD",
  frequency: "monthly",
  nextDate: "2026-10-10",
  status: "active",
  displayAmount: 15,
  ...over,
});

const rec = (over: Partial<RecurringRow>): RecurringRow => ({
  payee: "Spotify",
  avgAmount: -10,
  currency: "USD",
  avgAmountDisplay: -10,
  frequency: "monthly",
  count: 6,
  lastDate: "2026-09-03",
  nextDate: "2026-10-03",
  accountId: 1,
  categoryId: null,
  ...over,
});

describe("subscription totals", () => {
  it("sums ACTIVE subscriptions as monthly equivalents in the display currency", () => {
    const subs = [
      sub({ id: 1, amount: 15, displayAmount: 15 }),
      sub({ id: 2, name: "Domain", amount: 120, displayAmount: 120, frequency: "annual", nextDate: "2027-03-01" }),
      // Native EUR, server-converted to 66 in the display currency: totals use 66.
      sub({ id: 3, name: "Insurance", amount: 60, currency: "EUR", displayAmount: 66, frequency: "semiannual", nextDate: "2026-10-20" }),
      sub({ id: 4, name: "Paused", status: "paused", amount: 999, displayAmount: 999 }),
    ];
    const t = subscriptionTotals(subs, "2026-10-01", "2026-10-31");
    expect(t.activeCount).toBe(3);
    expect(t.monthly).toBeCloseTo(15 + 10 + 11, 10);
    expect(t.annual).toBeCloseTo((15 + 10 + 11) * 12, 10);
    // Due in Oct: Netflix (10th) + Insurance (20th); the domain renews in March.
    expect(t.dueSoonCount).toBe(2);
    expect(t.dueSoonAmount).toBe(15 + 66);
  });

  it("counts a weekly bill once per occurrence in the window", () => {
    const t = subscriptionTotals([sub({ frequency: "weekly", nextDate: "2026-10-02", displayAmount: 5 })], "2026-10-01", "2026-10-31");
    expect(t.dueSoonCount).toBe(5); // Oct 2, 9, 16, 23, 30
    expect(t.dueSoonAmount).toBe(25);
  });
});

describe("detected suggestions", () => {
  it("offers untracked recurring EXPENSES only, biggest monthly cost first", () => {
    const subs = [sub({ name: "Netflix" })];
    const recurring = [
      rec({ payee: "netflix " }), // already tracked (case/space-insensitive)
      rec({ payee: "Salary", avgAmount: 3000, avgAmountDisplay: 3000 }), // income
      rec({ payee: "Gym", avgAmount: -40, avgAmountDisplay: -40 }),
      rec({ payee: "Car insurance", avgAmount: -600, avgAmountDisplay: -600, frequency: "semiannual" }), // 100/mo
    ];
    expect(detectedSuggestions(recurring, subs).map((r) => r.payee)).toEqual(["Car insurance", "Gym"]);
  });

  it("does not re-suggest a payee the user tracked and then cancelled", () => {
    const subs = [sub({ name: "Gym", status: "cancelled" })];
    expect(detectedSuggestions([rec({ payee: "Gym" })], subs)).toEqual([]);
  });
});

describe("schedule events (calendar view)", () => {
  it("projects active subscriptions and untracked detected series into the month", () => {
    const subs = [
      sub({ id: 7, name: "Netflix", nextDate: "2026-10-10" }),
      sub({ id: 8, name: "Old gym", status: "cancelled", nextDate: "2026-10-05" }),
    ];
    const recurring = [
      rec({ payee: "Netflix" }), // tracked → not duplicated
      rec({ payee: "Salary", avgAmount: 2500, avgAmountDisplay: 2500, frequency: "biweekly", nextDate: "2026-10-09" }),
      rec({ payee: "Water", avgAmount: -90, avgAmountDisplay: -90, frequency: "quarterly", nextDate: "2026-11-15" }),
    ];
    const events = buildScheduleEvents(subs, recurring, "2026-10-01", "2026-10-31");
    expect(events.map((e) => `${e.date} ${e.name} ${e.type}/${e.source}`)).toEqual([
      "2026-10-09 Salary income/detected",
      "2026-10-10 Netflix bill/subscription",
      "2026-10-23 Salary income/detected",
    ]);
    expect(events.find((e) => e.name === "Netflix")?.subscriptionId).toBe(7);
  });

  it("shows a stale stored date on its real cadence", () => {
    // next_date last saved in February; October still gets the 14th.
    const events = buildScheduleEvents([sub({ nextDate: "2026-02-14" })], [], "2026-10-01", "2026-10-31");
    expect(events.map((e) => e.date)).toEqual(["2026-10-14"]);
  });

  it("effectiveNextDate rolls active rows forward only", () => {
    expect(effectiveNextDate(sub({ nextDate: "2026-02-14" }), "2026-10-01")).toBe("2026-10-14");
    expect(effectiveNextDate(sub({ nextDate: "2026-02-14", status: "paused" }), "2026-10-01")).toBe("2026-02-14");
  });
});

// Feedback #36 — recurring income on the Subscriptions page.
describe("recurring income (feedback #36)", () => {
  it("reads a missing or unknown type as a bill", () => {
    expect(subscriptionType({})).toBe("bill");
    expect(subscriptionType({ type: null })).toBe("bill");
    expect(subscriptionType({ type: "bill" })).toBe("bill");
    expect(subscriptionType({ type: "income" })).toBe("income");
    expect(detectedType({ avgAmount: 2500 })).toBe("income");
    expect(detectedType({ avgAmount: -12 })).toBe("bill");
  });

  it("keeps income out of the cost totals and the due-soon bills", () => {
    const subs = [
      sub({ id: 1, displayAmount: 15 }),
      sub({ id: 2, name: "Salary", type: "income", amount: 3000, displayAmount: 3000, nextDate: "2026-10-15" }),
    ];
    const t = subscriptionTotals(subs, "2026-10-01", "2026-10-31");
    expect(t.monthly).toBe(15);
    expect(t.annual).toBe(180);
    expect(t.incomeMonthly).toBe(3000);
    expect(t.activeCount).toBe(2);
    expect(t.dueSoonCount).toBe(1);
    expect(t.dueSoonAmount).toBe(15);
  });

  it("puts tracked income on the calendar as income", () => {
    const events = buildScheduleEvents(
      [sub({ id: 2, name: "Salary", type: "income", amount: 3000, displayAmount: 3000, nextDate: "2026-10-15" })],
      [],
      "2026-10-01",
      "2026-10-31",
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "income", source: "subscription", amount: 3000 });
  });

  it("schema, migration and every bill-only reader agree", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    expect(read("scripts/migrations/20261216_subscriptions_type.sql")).toMatch(/CHECK \(type IN \('bill', 'income'\)\)/);
    expect(read("src/db/schema-pg.ts")).toMatch(/subscriptions_type_check/);
    // Bill alerts and the weekly recap's upcoming bills never show income.
    const spotlight = read("src/lib/spotlight.ts");
    expect(spotlight.match(/eq\(subscriptions\.type, "bill"\)/g)?.length).toBe(2);
    expect(read("src/lib/weekly-recap.ts")).toMatch(/eq\(schema\.subscriptions\.type, "bill"\)/);
    expect(read("mcp-server/tools/reads.ts")).toMatch(/status = 'active' AND type = 'bill'/);
    // The REST route reads and writes the type.
    const route = read("src/app/api/subscriptions/route.ts");
    expect(route).toMatch(/type: schema\.subscriptions\.type/);
    expect(route).toMatch(/type: d\.type \?\? "bill"/);
  });
});
