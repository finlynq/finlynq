import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  marketCloseEstimate,
  shareChangeEstimate,
  snapshotPriceEstimate,
  type HoldingSnap,
} from "@/lib/external-import/simplefin-holdings";
import { simplefin } from "@finlynq/import-connectors";

// GH #511 — share counts for amount-only SimpleFIN investment rows.

const snap = (asOf: string, shares: number, marketValue: number | null = null): HoldingSnap => ({ asOf, shares, marketValue });
const only = (amount: number) => () => amount;

describe("sumHoldingsBySymbol", () => {
  it("sums lots/sources per symbol and skips unusable records", () => {
    const rows = simplefin.sumHoldingsBySymbol([
      { symbol: "exfnd", shares: "600.000", market_value: "12000" },
      { symbol: " EXFND ", shares: 400, market_value: 8000 },
      { symbol: "OTHER", shares: "10", market_value: null },
      { symbol: "", shares: 5 },
      { symbol: "BAD", shares: "n/a" },
    ]);
    expect(rows).toEqual([
      { symbol: "EXFND", shares: 1000, marketValue: 20000 },
      { symbol: "OTHER", shares: 10, marketValue: null },
    ]);
    expect(simplefin.sumHoldingsBySymbol(undefined)).toEqual([]);
  });

  it("the transform carries holdings on each account", () => {
    const out = simplefin.simplefinToRawTransactions({
      accounts: [{ id: "a1", name: "Example 401k", currency: "USD", balance: "20250", transactions: [],
        holdings: [{ symbol: "EXFND", shares: "1012.5", market_value: "20250" }] }],
    });
    expect(out.accounts[0].holdings).toEqual([{ symbol: "EXFND", shares: 1012.5, marketValue: 20250 }]);
  });
});

describe("shareChangeEstimate", () => {
  it("uses the share change for a lone contribution (the issue's example)", () => {
    const est = shareChangeEstimate({
      rowDate: "2026-01-15",
      amount: 250,
      direction: "buy",
      snaps: [snap("2026-01-14", 1000, 20000), snap("2026-01-16", 1012.5, 20250)],
      windowAmount: only(250),
    });
    expect(est).toMatchObject({ qty: 12.5, method: "share_change" });
    expect(est!.price).toBeCloseTo(20, 6);
  });

  it("splits the change across same-direction rows by amount", () => {
    const est = shareChangeEstimate({
      rowDate: "2026-01-15",
      amount: 250,
      direction: "buy",
      snaps: [snap("2026-01-10", 1000, 20000), snap("2026-01-16", 1025, 20500)],
      windowAmount: only(500), // another 250 row in the window
    });
    expect(est?.qty).toBe(12.5);
  });

  it("refuses when another fund's rows skew the implied price", () => {
    const est = shareChangeEstimate({
      rowDate: "2026-01-15",
      amount: 250,
      direction: "buy",
      snaps: [snap("2026-01-14", 1000, 20000), snap("2026-01-16", 1012.5, 20250)],
      windowAmount: only(1000), // other rows bought a different fund
    });
    expect(est).toBeNull();
  });

  it("needs a snapshot before the row and a change in the right direction", () => {
    expect(shareChangeEstimate({ rowDate: "2026-01-15", amount: 250, direction: "buy",
      snaps: [snap("2026-01-16", 1012.5, 20250)], windowAmount: only(250) })).toBeNull();
    expect(shareChangeEstimate({ rowDate: "2026-01-15", amount: 250, direction: "sell",
      snaps: [snap("2026-01-14", 1000, 20000), snap("2026-01-16", 1012.5, 20250)], windowAmount: only(250) })).toBeNull();
  });

  it("tries a later snapshot when the position changed after the row's date", () => {
    const est = shareChangeEstimate({
      rowDate: "2026-01-15",
      amount: 250,
      direction: "buy",
      snaps: [snap("2026-01-14", 1000, 20000), snap("2026-01-15", 1000, 20000), snap("2026-01-17", 1012.5, 20250)],
      windowAmount: only(250),
    });
    expect(est?.qty).toBe(12.5);
  });

  it("without a reference price, accepts only a row that is alone in the window", () => {
    const snaps = [snap("2026-01-14", 1000), snap("2026-01-16", 1012.5)];
    expect(shareChangeEstimate({ rowDate: "2026-01-15", amount: 250, direction: "buy", snaps, windowAmount: only(250) })?.qty).toBe(12.5);
    expect(shareChangeEstimate({ rowDate: "2026-01-15", amount: 250, direction: "buy", snaps, windowAmount: only(400) })).toBeNull();
  });
});

describe("price-based estimates", () => {
  it("uses the nearest snapshot's value per share within a week", () => {
    const est = snapshotPriceEstimate({ rowDate: "2026-01-15", amount: 250,
      snaps: [snap("2026-01-01", 1000, 19000), snap("2026-01-17", 1012.5, 20250)] });
    expect(est).toMatchObject({ qty: 12.5, method: "snapshot_price" });
    expect(snapshotPriceEstimate({ rowDate: "2026-01-15", amount: 250, snaps: [snap("2026-01-01", 1000, 19000)] })).toBeNull();
    expect(snapshotPriceEstimate({ rowDate: "2026-01-15", amount: 250, snaps: [snap("2026-01-15", 1000, null)] })).toBeNull();
  });

  it("falls back to amount / close", () => {
    expect(marketCloseEstimate({ rowDate: "2026-01-15", amount: -250, close: 20 })).toMatchObject({ qty: 12.5, method: "market_close" });
    expect(marketCloseEstimate({ rowDate: "2026-01-15", amount: 250, close: null })).toBeNull();
    expect(marketCloseEstimate({ rowDate: "2026-01-15", amount: 250, close: 0 })).toBeNull();
  });
});

describe("wiring", () => {
  it("the sync saves snapshots before advancing rows, and the rule path estimates", () => {
    const sync = readFileSync("src/lib/external-import/simplefin-orchestrator.ts", "utf8");
    expect(sync.indexOf("saveHoldingSnapshot(")).toBeGreaterThan(0);
    expect(sync.indexOf("saveHoldingSnapshot(")).toBeLessThan(sync.indexOf("advanceStagedImportByMode({"));
    const mat = readFileSync("src/lib/reconcile/materialize-portfolio-op.ts", "utf8");
    expect(mat).toMatch(/estimateTradeShares\(/);
    expect(mat).toMatch(/note: estimateNote/);
    // The wipe deletes the snapshots.
    expect(readFileSync("src/lib/auth/queries.ts", "utf8")).toMatch(/delete\(s\.simplefinHoldingSnapshots\)/);
  });
});
