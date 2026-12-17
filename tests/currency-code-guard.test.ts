/**
 * A typed or requested currency must be a real code. On 2026-12-16 prod's
 * journal showed `live rate fetch for "EGY"` (EGY is not a currency; Egypt is
 * EGP): `?currency=` took any three letters and account create took any string,
 * so a typo reached the FX provider.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isKnownCurrencyCode } from "@/lib/fx/supported-currencies";
import { currencyCodeSchema } from "@/lib/schemas/currency-code";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("isKnownCurrencyCode", () => {
  it("accepts engine fiat, crypto, metals and reportable-only fiat", () => {
    for (const c of ["USD", "EUR", "CAD", "BTC", "XAU", "EGP", "UZS", "usd", " eur "]) {
      expect(isKnownCurrencyCode(c)).toBe(true);
    }
  });
  it("refuses codes that are not currencies", () => {
    for (const c of ["EGY", "XYZ", "", "US", "DOLLAR"]) expect(isKnownCurrencyCode(c)).toBe(false);
  });
});

describe("currencyCodeSchema", () => {
  it("normalizes and validates", () => {
    expect(currencyCodeSchema.parse(" egp ")).toBe("EGP");
    expect(currencyCodeSchema.safeParse("EGY").success).toBe(false);
  });
});

describe("wiring", () => {
  it("the ?currency= override only counts for a real code", () => {
    expect(read("src/lib/fx-service.ts")).toMatch(
      /\/\^\[A-Z\]\{3\}\$\/\.test\(trimmed\) && isKnownCurrencyCode\(trimmed\)\) return trimmed;/,
    );
  });
  it("account create validates; edit refuses a changed unknown code", () => {
    const route = read("src/app/api/accounts/route.ts");
    expect(route).toMatch(/currency: currencyCodeSchema,/);
    expect(route).toMatch(/if \(!isKnownCurrencyCode\(data\.currency\)\)/);
  });
  it("MCP accepts the same codes as REST", () => {
    expect(read("mcp-server/tools/_shared.ts")).toMatch(/return isKnownCurrencyCode\(code\);/);
  });
});
