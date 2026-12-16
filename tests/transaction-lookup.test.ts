import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { LOOKUP_SEARCH_BASE, lookupQuery, lookupUrl } from "@/lib/transactions/lookup";

// GH #494 phase one — "Look it up" opens a web search for the payee text only.
describe("lookupQuery", () => {
  it("drops processor prefixes and keeps phone numbers", () => {
    expect(lookupQuery("SQ *EXMPL CO 888-555-0100")).toBe("EXMPL CO 888-555-0100");
    expect(lookupQuery("TST* BLUE BOTTLE")).toBe("BLUE BOTTLE");
    expect(lookupQuery("PAYPAL *STEAMGAMES")).toBe("STEAMGAMES");
    expect(lookupQuery("POS SQ *CORNER CAFE")).toBe("CORNER CAFE");
  });

  it("removes card, reference and store numbers", () => {
    expect(lookupQuery("AMAZON.COM 1234567890 SEATTLE WA")).toBe("AMAZON.COM SEATTLE WA");
    expect(lookupQuery("SHELL OIL #5732 XXXX1234")).toBe("SHELL OIL");
    expect(lookupQuery("COSTCO WHSE ****4321")).toBe("COSTCO WHSE");
  });

  it("is empty when nothing searchable is left", () => {
    expect(lookupQuery("")).toBe("");
    expect(lookupQuery(null)).toBe("");
    expect(lookupQuery("  123456789 ")).toBe("");
    expect(lookupQuery("#42")).toBe("");
  });

  it("builds an encoded search URL, or null", () => {
    expect(lookupUrl("SQ *EXMPL CO & SONS")).toBe(`${LOOKUP_SEARCH_BASE}${encodeURIComponent("EXMPL CO & SONS")}`);
    expect(lookupUrl("12345678")).toBeNull();
  });

  it("the transaction dialog opens it in a new tab without a referrer", () => {
    const src = readFileSync("src/components/transactions/transaction-dialog.tsx", "utf8");
    expect(src).toMatch(/lookupUrl\(form\.payee\)/);
    expect(src).toMatch(/rel="noopener noreferrer"/);
  });
});
