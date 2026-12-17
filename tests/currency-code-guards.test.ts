/**
 * A typo'd currency code ("EGY") must not be stored on subscriptions or on
 * imported rows. Accounts got the same guard earlier (currency-code.ts).
 * A transaction's entered currency is already refused (409) unless an FX
 * rate exists, which is how custom-rate currencies keep working.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { currencyCodeSchema } from "@/lib/schemas/currency-code";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

describe("currency code guards", () => {
  it("currencyCodeSchema accepts real codes and refuses typos", () => {
    expect(currencyCodeSchema.safeParse(" egp ").success).toBe(true);
    expect(currencyCodeSchema.safeParse("EGY").success).toBe(false);
  });

  it("subscriptions: create validates the code, edit refuses a new unknown code", () => {
    const src = read("src/app/api/subscriptions/route.ts");
    expect(src).toMatch(/currencyCodeSchema\.nullable\(\)\.optional\(\)/);
    expect(src).toMatch(/!isKnownCurrencyCode\(currency\)[\s\S]{0,600}UNKNOWN_CURRENCY_MESSAGE/);
  });

  it("imports: an unknown currency cell is a row error unless the user has a custom rate for it", () => {
    const src = read("src/lib/import/stage-statement-file.ts");
    expect(src).toMatch(/isKnownCurrencyCode\(c\)/);
    expect(src).toMatch(/schema\.fxOverrides/);
    expect(src).toMatch(/Unknown currency code/);
  });
});
