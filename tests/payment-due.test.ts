/**
 * GH #510: a card's payment due day (1-31) and the next due date shown on the
 * Accounts list. Short months use their last day; within 7 days reads as soon.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  isPaymentDueDay,
  nextPaymentDue,
  parsePaymentDueDay,
  paymentDueLabel,
} from "@/lib/accounts/payment-due";

const card = (paymentDueDay: number | null) => ({ type: "L", paymentDueDay });

describe("nextPaymentDue", () => {
  it("is this month when the day is still ahead", () => {
    expect(nextPaymentDue(card(14), "2026-01-02")).toEqual({ date: "2026-01-14", days: 12, soon: false });
  });

  it("is today on the day itself", () => {
    expect(nextPaymentDue(card(14), "2026-01-14")).toEqual({ date: "2026-01-14", days: 0, soon: true });
  });

  it("rolls to next month once the day has passed, across a year end", () => {
    expect(nextPaymentDue(card(14), "2026-12-20")).toEqual({ date: "2027-01-14", days: 25, soon: false });
  });

  it("uses the last day of a shorter month", () => {
    expect(nextPaymentDue(card(31), "2026-02-10")?.date).toBe("2026-02-28");
    expect(nextPaymentDue(card(31), "2028-02-10")?.date).toBe("2028-02-29");
    expect(nextPaymentDue(card(31), "2026-04-30")).toEqual({ date: "2026-04-30", days: 0, soon: true });
    // Feb 28 has passed for a 30 in a short month: the next one is Mar 30.
    expect(nextPaymentDue(card(30), "2026-03-01")?.date).toBe("2026-03-30");
  });

  it("is soon inside 7 days only", () => {
    expect(nextPaymentDue(card(20), "2026-05-14")?.soon).toBe(true); // 6 days
    expect(nextPaymentDue(card(21), "2026-05-14")?.soon).toBe(false); // 7 days
  });

  it("is null without a usable day or on an asset", () => {
    expect(nextPaymentDue(card(null), "2026-01-01")).toBeNull();
    expect(nextPaymentDue(card(0), "2026-01-01")).toBeNull();
    expect(nextPaymentDue(card(32), "2026-01-01")).toBeNull();
    expect(nextPaymentDue({ type: "A", paymentDueDay: 14 }, "2026-01-01")).toBeNull();
  });
});

describe("paymentDueLabel", () => {
  it("counts down when soon and names the date otherwise", () => {
    expect(paymentDueLabel({ date: "2026-01-14", days: 0, soon: true })).toBe("Due today");
    expect(paymentDueLabel({ date: "2026-01-15", days: 1, soon: true })).toBe("Due tomorrow");
    expect(paymentDueLabel({ date: "2026-01-17", days: 3, soon: true })).toBe("Due in 3 days");
    const far = paymentDueLabel({ date: "2026-01-14", days: 20, soon: false });
    expect(far.startsWith("Due ")).toBe(true);
    expect(far).toMatch(/14/);
  });
});

describe("parsePaymentDueDay", () => {
  it("reads empty as not set and 1-31 as a day", () => {
    expect(parsePaymentDueDay("  ")).toEqual({ value: null });
    expect(parsePaymentDueDay("1")).toEqual({ value: 1 });
    expect(parsePaymentDueDay(" 31 ")).toEqual({ value: 31 });
  });

  it("refuses anything else", () => {
    for (const bad of ["0", "32", "14.5", "-3", "abc"]) {
      expect("error" in parsePaymentDueDay(bad)).toBe(true);
    }
  });

  it("isPaymentDueDay matches the DB CHECK (1-31 whole days)", () => {
    expect(isPaymentDueDay(1)).toBe(true);
    expect(isPaymentDueDay(31)).toBe(true);
    expect(isPaymentDueDay(0)).toBe(false);
    expect(isPaymentDueDay(2.5)).toBe(false);
    expect(isPaymentDueDay("5")).toBe(false);
  });
});

describe("account note on the REST route", () => {
  // The note is DEK-encrypted at rest (USER_ENCRYPTED_COLUMNS); the web route
  // must encrypt on write and decrypt on read, or the login sweep's `v1:`
  // ciphertext shows up in the account dialog and the Accounts list.
  const src = readFileSync(join(__dirname, "..", "src", "app", "api", "accounts", "route.ts"), "utf8");
  it("encrypts on write and decrypts on read", () => {
    expect(src).toMatch(/encryptOptional\(dek, note\)/);
    expect(src).toMatch(/decryptOptional\(/);
  });
});
