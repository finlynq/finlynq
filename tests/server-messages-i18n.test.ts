/**
 * Lib/server-built sentences that the web UI shows in the user's language
 * (`serverMessages.*`, docs/localization.md "Text the server writes"). The
 * code keeps its English text; it also hands over a catalog key + values.
 * These tests pin that every key exists and that the English catalog entry,
 * rendered with those values, says exactly what the code's English text says.
 */
import { describe, it, expect } from "vitest";
import { simplefin } from "@finlynq/import-connectors";
import { createTranslator } from "next-intl";
import en from "../messages/en.json";
import ar from "../messages/ar.json";
import { summarizeSimplefinSyncOutcome, parseSyncStatus } from "@/lib/external-import/simplefin-sync-status";
import {
  curatedAdvisorySymbols,
  getTickerAdvisory,
  unpricedTickerAdvisory,
} from "@/lib/securities/ticker-advisories";
import { buildLoanSchedule, LoanValidationError, normalizeManualSchedule } from "@/lib/loan-calculator";
import { parseScheduleCsv } from "@/lib/loans/manual-schedule";
import { localizedServerText } from "@/lib/i18n/server-message";

const tEn = createTranslator({ locale: "en", messages: en, namespace: "serverMessages" });
const tAr = createTranslator({ locale: "ar", messages: ar, namespace: "serverMessages" });
const render = (key: string, values?: Record<string, string | number>) =>
  tEn(key as never, (values ?? {}) as never);

describe("SimpleFIN sync status messages", () => {
  const outcomes: Array<[string, unknown]> = [
    ["401", new simplefin.SimpleFinApiError("x", 401)],
    ["0", new simplefin.SimpleFinApiError("x", 0)],
    ["504", new simplefin.SimpleFinApiError("x", 504)],
    ["500", new simplefin.SimpleFinApiError("x", 500)],
    ["not connected", Object.assign(new Error("x"), { name: "SimplefinNotConnectedError" })],
    ["other", new Error("boom")],
  ];
  it.each(outcomes)("code + count say what the message says (%s)", (_l, error) => {
    const { status } = summarizeSimplefinSyncOutcome({ error }, "auto");
    expect(status.code).toBeDefined();
    expect(render(`simplefinSync.${status.code}`, { count: status.count ?? 0 })).toBe(status.message);
  });

  it.each([1, 2])("problem count %i", (n) => {
    const { status } = summarizeSimplefinSyncOutcome(
      { result: { errors: Array.from({ length: n }, () => "e") } },
      "manual",
    );
    expect(status.code).toBe("problems");
    expect(render("simplefinSync.problems", { count: status.count! })).toBe(status.message);
  });

  it("reads the code back from a status stored before codes existed", () => {
    const raw = JSON.stringify({ ok: false, at: "2026-10-01T00:00:00Z", message: "SimpleFIN returned an error (HTTP 502)." });
    expect(parseSyncStatus(raw)).toMatchObject({ code: "httpError", count: 502 });
    const old = JSON.stringify({ ok: false, at: "2026-10-01T00:00:00Z", message: "3 problems reported during the sync." });
    expect(parseSyncStatus(old)).toMatchObject({ code: "problems", count: 3 });
  });
});

describe("ticker advisories", () => {
  it.each(curatedAdvisorySymbols())("%s: the catalog entry matches the message", (sym) => {
    const a = getTickerAdvisory(sym)!;
    expect(render(`tickerAdvisories.${a.messageKey}`, a.messageValues)).toBe(a.message);
    expect(tAr.has(`tickerAdvisories.${a.messageKey}` as never)).toBe(true);
  });
  it("the never-priced advisory", () => {
    const a = unpricedTickerAdvisory("AMZN401K");
    expect(render(`tickerAdvisories.${a.messageKey}`, a.messageValues)).toBe(a.message);
  });
});

describe("loan validation errors", () => {
  const caught = (fn: () => unknown): LoanValidationError => {
    try {
      fn();
    } catch (e) {
      if (e instanceof LoanValidationError) return e;
    }
    throw new Error("expected a LoanValidationError");
  };
  const base = { annualRate: 12, startDate: "2026-01-01", paymentFrequency: "monthly" } as const;
  const cases: Array<[string, () => unknown]> = [
    ["principal", () => buildLoanSchedule({ ...base, principal: 0, termMonths: 12 })],
    ["residual", () => buildLoanSchedule({ ...base, principal: 100, residualValue: 100, termMonths: 12 })],
    ["termOrPayment", () => buildLoanSchedule({ ...base, principal: 1000 })],
    ["paymentTooLow", () => buildLoanSchedule({ ...base, principal: 100000, paymentAmount: 5 })],
    ["scheduleEmpty", () => normalizeManualSchedule([])],
    ["rowDate", () => normalizeManualSchedule([{ date: "x", payment: 1, interest: 0 }])],
    ["rowPayment", () => normalizeManualSchedule([{ date: "2026-01-01", payment: -1, interest: 0 }])],
    [
      "dateRepeated",
      () =>
        normalizeManualSchedule([
          { date: "2026-01-01", payment: 1, interest: 0 },
          { date: "2026-01-01", payment: 1, interest: 0 },
        ]),
    ],
  ];
  it.each(cases)("%s", (code, fn) => {
    const e = caught(fn);
    expect(e.code).toBe(code);
    expect(render(`loanErrors.${e.code}`, e.params)).toBe(e.message);
  });
});

describe("loan schedule CSV problems", () => {
  it.each([
    [""],
    ["when,amount\n2026-02-15,587\n"],
    ["date,payment,interest\n"],
    ["date,payment,interest\n2026-02-15,abc,87\n2026-03-15,587,\n"],
    ["date,payment,interest\nFeb 15,587,87\n"],
    ["date,payment,interest\n2026-02-15,1,0\n2026-02-15,1,0\n"],
  ])("every error line has a key that renders it (%j)", (csv) => {
    const parsed = parseScheduleCsv(csv);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.problems).toHaveLength(parsed.errors.length);
    parsed.problems.forEach((p, i) => expect(render(p.key, p.values)).toBe(parsed.errors[i]));
  });
});

describe("localizedServerText", () => {
  it("keeps the English text in English and renders the key otherwise", () => {
    expect(localizedServerText(tAr, true, "English", "openingBalance.saveFailed")).toBe("English");
    expect(localizedServerText(tAr, false, "English", "openingBalance.saveFailed")).toBe(
      ar.serverMessages.openingBalance.saveFailed,
    );
    expect(localizedServerText(tAr, false, "English", "no.such.key")).toBe("English");
    expect(localizedServerText(tAr, false, "English", undefined)).toBe("English");
  });

  it("the bank-feeds summary keeps its English wording", () => {
    expect(
      render("bankFeeds.syncSummary", { newCount: 3, duplicates: 2, accounts: 1, created: 0, pending: 0 }),
    ).toBe("3 new transactions · 2 already in Finlynq · from 1 account.");
    expect(
      render("bankFeeds.syncSummary", { newCount: 1, duplicates: 0, accounts: 2, created: 1, pending: 4 }),
    ).toBe("1 new transaction · from 2 accounts · 1 account created · 4 pending skipped.");
  });
});
