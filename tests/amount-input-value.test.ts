/**
 * GH #491: the Edit Transaction amount read "-6" for -$6.00. Amount fields are
 * filled through `amountInputValue`, which pads to the currency's decimals.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { amountInputValue } from "@/lib/currency";

describe("amountInputValue", () => {
  it("pads to the currency's usual decimals", () => {
    expect(amountInputValue(-6, "USD")).toBe("-6.00");
    expect(amountInputValue(-12.5, "USD")).toBe("-12.50");
    expect(amountInputValue(0, "USD")).toBe("0.00");
    expect(amountInputValue(1500, "JPY")).toBe("1500");
    expect(amountInputValue(1.5, "KWD")).toBe("1.500");
  });

  it("never cuts decimals the amount already has", () => {
    expect(amountInputValue(1.2345, "USD")).toBe("1.2345");
    expect(amountInputValue("99.5", "JPY")).toBe("99.5");
  });

  it("tidies what was typed and leaves the rest alone", () => {
    expect(amountInputValue("7", "USD")).toBe("7.00");
    expect(amountInputValue("-.5", "USD")).toBe("-0.50");
    expect(amountInputValue("7.", "USD")).toBe("7.00");
    expect(amountInputValue("", "USD")).toBe("");
    expect(amountInputValue("-", "USD")).toBe("-");
    expect(amountInputValue(1e-7, "USD")).toBe("1e-7");
  });

  it("keeps a large amount plain (number fields accept no separators)", () => {
    expect(amountInputValue(1234567, "USD")).toBe("1234567.00");
  });
});

describe("the forms use it", () => {
  it("no transaction amount field is filled with a bare String(amount)", () => {
    for (const file of [
      "src/components/transactions/transaction-dialog.tsx",
      "src/app/(app)/transactions/_components/transactions-workspace.tsx",
      "src/app/(app)/transactions/_components/split-dialog.tsx",
      "src/components/inbox/bank-row-dialog.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toContain("amountInputValue(");
      expect(src, file).not.toMatch(/amount: String\((t|row|s|r|sourceLeg)/);
    }
  });
});

describe("Keep for now on the import lens banner (GH #489)", () => {
  it("closes the banner, and a new lens or account brings it back", () => {
    const src = readFileSync("src/app/(app)/import/page.tsx", "utf8");
    expect(src).toMatch(/onKeepLens = \(\) => setLensBannerClosed\(true\)/);
    expect(src).toMatch(/showLensToast = isLensActive && !savingPolicy && !lensBannerClosed/);
    expect(src.match(/setLensBannerClosed\(false\)/g)).toHaveLength(2);
  });
});
