/**
 * GH #536: an amount that rounds to zero prints without a minus sign, and a
 * zero balance on the Accounts page is neutral (not red, not green).
 * GH #534: the By day view shows tags when the Tags column is on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatCurrency, roundsToZero } from "@/lib/currency";
import { balanceTone, TONE_NEGATIVE, TONE_POSITIVE, TONE_ZERO } from "@/lib/accounts/balance-tone";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const plain = (s: string) => s.replace(/[⁦-⁩]/g, "");

describe("GH #536 zero amounts", () => {
  it("-0 and rounding dust print as zero; real negatives keep their sign", () => {
    expect(plain(formatCurrency(-0, "USD"))).toBe("$0.00");
    expect(plain(formatCurrency(-0.001, "USD"))).toBe("$0.00");
    expect(plain(formatCurrency(-0.004, "EUR"))).not.toContain("-");
    expect(plain(formatCurrency(-0.4, "JPY"))).not.toContain("-");
    expect(plain(formatCurrency(-0.01, "USD"))).toBe("-$0.01");
    expect(roundsToZero(-0.005, 2)).toBe(false);
  });

  it("a balance that shows as zero is neutral for assets and liabilities", () => {
    expect(balanceTone(0, true)).toBe(TONE_ZERO);
    expect(balanceTone(-0.001, true, "USD")).toBe(TONE_ZERO);
    expect(balanceTone(-0, false)).toBe(TONE_ZERO);
    expect(balanceTone(-0.4, false, "JPY")).toBe(TONE_ZERO);
    expect(balanceTone(-0.01, true, "USD")).toBe(TONE_NEGATIVE);
    expect(balanceTone(0.01, true, "USD")).toBe(TONE_POSITIVE);
  });

  it("the Accounts page passes each figure's currency", () => {
    const page = read("src/app/(app)/accounts/page.tsx");
    expect(page).toContain("balanceTone(total, isLiability, displayCurrency)");
    expect(page).toContain("balanceTone(a.balance, isLiability, a.currency)");
  });
});

describe("GH #534 tags in By day", () => {
  it("follows the Tags column and filters by a clicked tag", () => {
    const ws = read("src/app/(app)/transactions/_components/transactions-workspace.tsx");
    expect(ws).toContain('showTags={columnPrefs.some((c) => c.id === "tags" && c.visible)}');
    expect(ws).toMatch(/onTagClick=\{\(tag\) => \{\s*setFilters\(\{ \.\.\.filters, tag \}\);/);
    const day = read("src/app/(app)/transactions/_components/transactions-by-day.tsx");
    expect(day).toContain("{showTags && t.tags && (");
    expect(day).toContain("onTagClick(tagValue);");
  });
});
