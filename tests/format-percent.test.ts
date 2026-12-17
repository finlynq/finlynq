/**
 * `formatPercent` (src/lib/currency.ts): THE percentage formatter for the UI.
 *
 * English must equal the hand-built strings it replaced (`${x.toFixed(2)}%`,
 * `${x >= 0 ? "+" : ""}...`, `${v}%`), byte for byte; other languages use
 * their own percent pattern.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatPercent } from "@/lib/currency";
import { setFormatLocale } from "@/lib/i18n/format-locale";

const g = globalThis as { window?: unknown };
let hadWindow = false;

beforeEach(() => {
  hadWindow = "window" in g;
  if (!hadWindow) g.window = {};
});
afterEach(() => {
  setFormatLocale("en");
  if (!hadWindow) delete g.window;
});

const signed = (x: number, d: number) => `${x >= 0 ? "+" : ""}${x.toFixed(d)}%`;
const signedPositive = (x: number, d: number) => `${x > 0 ? "+" : ""}${x.toFixed(d)}%`;

describe("English is byte-identical to the old strings", () => {
  const values = [0, -0, 36.62, -36.62, 0.004, -0.004, 1.005, 2.675, 1234.567, -98765.4321, 100, 0.1 + 0.2];

  it("fixed decimals = toFixed (no grouping, binary rounding)", () => {
    for (const v of values) {
      for (const d of [0, 1, 2]) {
        expect(formatPercent(v, { decimals: d })).toBe(`${v.toFixed(d)}%`);
      }
    }
  });

  it("signed: true = `x >= 0 ? \"+\" : \"\"`", () => {
    for (const v of values) {
      for (const d of [1, 2]) expect(formatPercent(v, { decimals: d, signed: true })).toBe(signed(v, d));
    }
    expect(formatPercent(0, { signed: true })).toBe("+0%");
    expect(formatPercent(Math.round(-0.4), { signed: true })).toBe("+0%"); // -0 >= 0
  });

  it("signed: \"positive\" = `x > 0 ? \"+\" : \"\"`", () => {
    for (const v of values) expect(formatPercent(v, { decimals: 2, signed: "positive" })).toBe(signedPositive(v, 2));
    expect(formatPercent(0, { signed: "positive" })).toBe("0%");
    expect(formatPercent(-5, { signed: "positive" })).toBe("-5%");
    expect(formatPercent(12.5, { signed: "positive" })).toBe("+12.5%");
  });

  it("no decimals option = `${v}%` (the digits the number has)", () => {
    for (const v of [0, 7, -7, 36.62, 4.5, 12.345678, 0.05, 99.99, 1234, 0.3662, 33.333333333333336]) {
      expect(formatPercent(v)).toBe(`${v}%`);
    }
  });

  it("grouping: true + maxDecimals: 3 = an ICU `{arg}` number followed by %", () => {
    expect(formatPercent(1234.5, { maxDecimals: 3, grouping: true })).toBe("1,234.5%");
    expect(formatPercent(5.25, { maxDecimals: 3, grouping: true })).toBe("5.25%");
  });
});

describe("other languages", () => {
  it("German puts a space before the sign and uses a decimal comma", () => {
    setFormatLocale("de");
    expect(formatPercent(36.62, { decimals: 2 })).toBe("36,62 %");
    expect(formatPercent(5, { decimals: 2, signed: true })).toBe("+5,00 %");
    expect(formatPercent(1234.5, { decimals: 1 })).toBe("1.234,5 %");
  });

  it("Turkish puts the sign first", () => {
    setFormatLocale("tr");
    expect(formatPercent(36.62, { decimals: 2 })).toBe("%36,62");
  });

  it("Arabic is isolated left to right with Western digits", () => {
    setFormatLocale("ar");
    const out = formatPercent(36.62, { decimals: 2 });
    expect(out.startsWith("⁦")).toBe(true);
    expect(out.endsWith("⁩")).toBe(true);
    expect(out).toContain("36.62");
    expect(out).toContain("%");
  });

  it("back in English nothing leaks", () => {
    setFormatLocale("de");
    setFormatLocale("en");
    expect(formatPercent(36.62, { decimals: 2 })).toBe("36.62%");
  });
});
