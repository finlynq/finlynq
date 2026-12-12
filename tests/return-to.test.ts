/**
 * GH #512: Cancel / Save on a portfolio form opened from the Transactions list
 * goes back to that list (`?returnTo=`). The param only ever holds a
 * same-origin path, and every portfolio form reads it.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readReturnTo, withReturnTo } from "@/lib/navigation/return-to";
import { loadEditTarget } from "@/lib/transactions/edit-target";

describe("withReturnTo / readReturnTo", () => {
  it("round-trips a list URL with its own query string", () => {
    const back = "/transactions?search=coffee&view=new&page=2";
    const href = withReturnTo("/portfolio/new?op=buy&editId=7", back);
    expect(href.startsWith("/portfolio/new?op=buy&editId=7&returnTo=")).toBe(true);
    const params = new URL(href, "https://example.test").searchParams;
    expect(params.get("op")).toBe("buy");
    expect(params.get("editId")).toBe("7");
    expect(readReturnTo(params)).toBe(back);
  });

  it("uses ? when the href has no query", () => {
    expect(withReturnTo("/portfolio/new", "/transactions")).toBe("/portfolio/new?returnTo=%2Ftransactions");
  });

  it("leaves the href alone without a usable target", () => {
    expect(withReturnTo("/portfolio/new?op=buy", null)).toBe("/portfolio/new?op=buy");
    expect(withReturnTo("/portfolio/new?op=buy", "https://evil.example")).toBe("/portfolio/new?op=buy");
  });

  it("refuses anything but a same-origin path", () => {
    for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", ""]) {
      expect(readReturnTo(new URLSearchParams({ returnTo: bad }))).toBeNull();
    }
    expect(readReturnTo(new URLSearchParams())).toBeNull();
    expect(readReturnTo(null)).toBeNull();
  });
});

describe("loadEditTarget", () => {
  it("adds returnTo to the portfolio form link", async () => {
    const target = await loadEditTarget(
      { id: 42, kind: "buy" } as Parameters<typeof loadEditTarget>[0],
      { returnTo: "/transactions?accountId=3" },
    );
    expect(target).toEqual({
      kind: "page",
      href: "/portfolio/new?op=buy&editId=42&returnTo=%2Ftransactions%3FaccountId%3D3",
    });
  });

  it("keeps the plain link when the caller passes none", async () => {
    const target = await loadEditTarget({ id: 42, kind: "sell_cash_leg" } as Parameters<typeof loadEditTarget>[0]);
    expect(target).toEqual({ kind: "page", href: "/portfolio/new?op=sell&editId=42" });
  });
});

describe("portfolio operation forms", () => {
  const dir = join(__dirname, "..", "src", "components", "portfolio", "forms");
  const forms = readdirSync(dir).filter((f) => f.endsWith("Form.tsx"));

  it("finds all eight forms", () => {
    expect(forms.sort()).toEqual([
      "BuyForm.tsx",
      "DepositForm.tsx",
      "FxConversionForm.tsx",
      "IncomeExpenseForm.tsx",
      "SellForm.tsx",
      "SwapForm.tsx",
      "TransferForm.tsx",
      "WithdrawalForm.tsx",
    ]);
  });

  it.each(forms)("%s never hardcodes where Cancel or Save goes", (file) => {
    const src = readFileSync(join(dir, file), "utf8");
    expect(src).toContain("useReturnTo()");
    expect(src).not.toMatch(/router\.push\("\/portfolio\/new"\)/);
    expect(src).not.toMatch(/router\.push\("\/transactions"\)/);
  });
});
