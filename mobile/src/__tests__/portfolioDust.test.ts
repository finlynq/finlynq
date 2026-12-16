// Mobile mirror of pf-app src/lib/portfolio/dust.ts (same cases as the web
// tests, so a drift between the two copies fails here) plus the Portfolio
// screen's closed-position filters built on it.
import { isDustQuantity, DUST_NOISE_QTY, DUST_MAX_QTY, DUST_MAX_VALUE, DUST_MAX_CASH } from "../lib/portfolio/dust";
import {
  isClosedHolding,
  isClosedHoldingSummary,
  openAccountAllocations,
  openHoldingSummaries,
} from "../lib/portfolio/holdings";
import type { EnrichedHolding, PortfolioHoldingSummary } from "../../../shared/types";

describe("isDustQuantity (mobile mirror)", () => {
  it("keeps the web thresholds", () => {
    expect([DUST_NOISE_QTY, DUST_MAX_QTY, DUST_MAX_VALUE, DUST_MAX_CASH]).toEqual([1e-9, 1e-4, 0.05, 0.005]);
  });

  it("treats floating-point noise as dust whatever the price", () => {
    expect(isDustQuantity(0)).toBe(true);
    expect(isDustQuantity(5e-10, { price: 1_000_000 })).toBe(true);
    expect(isDustQuantity(-5e-10)).toBe(true);
  });

  it("treats cash below half a cent as dust, and a real balance as not", () => {
    expect(isDustQuantity(0.004, { isCash: true })).toBe(true);
    expect(isDustQuantity(-0.004, { isCash: true })).toBe(true);
    expect(isDustQuantity(0.005, { isCash: true })).toBe(false);
    expect(isDustQuantity(12.5, { isCash: true })).toBe(false);
  });

  it("needs both few units and little value for a security", () => {
    // The measured fund leftovers: 0.000013 to 0.000049 units, either sign.
    expect(isDustQuantity(0.000049, { price: 25 })).toBe(true);
    expect(isDustQuantity(-0.000013, { price: 25 })).toBe(true);
    // A real sliver of something expensive stays.
    expect(isDustQuantity(0.00005, { price: 90_000 })).toBe(false);
    // At or above 0.0001 units it is never dust.
    expect(isDustQuantity(0.0001, { price: 0.01 })).toBe(false);
    // No price: the unit test alone decides.
    expect(isDustQuantity(0.00009)).toBe(true);
    expect(isDustQuantity(0.00009, { price: null })).toBe(true);
  });

  it("matches the web test cases (pf-app tests/portfolio-dust.test.ts)", () => {
    expect(isDustQuantity(-0.000049, { price: 612.24 })).toBe(true);
    expect(isDustQuantity(-0.000023, { price: 869.57 })).toBe(true);
    expect(isDustQuantity(0.000031, { price: 645.16 })).toBe(true);
    expect(isDustQuantity(0.000034, { price: null })).toBe(true);
    expect(isDustQuantity(-2.09e-11, { isCash: true })).toBe(true);
    expect(isDustQuantity(0.01, { isCash: true })).toBe(false);
    expect(isDustQuantity(0.00005, { price: 105000 })).toBe(false);
    expect(isDustQuantity(0.00009, { price: 700000 })).toBe(false);
    expect(isDustQuantity(0.0001, { price: 1 })).toBe(false);
    expect(isDustQuantity(-0.0001, { price: null })).toBe(false);
    expect(isDustQuantity(5, { price: 0 })).toBe(false);
  });

  it("never calls a non-finite quantity dust", () => {
    expect(isDustQuantity(Number.NaN)).toBe(false);
    expect(isDustQuantity(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

function summary(p: Partial<PortfolioHoldingSummary> & { key: string }): PortfolioHoldingSummary {
  return {
    symbol: null,
    name: p.key,
    assetType: "etf",
    totalQty: 10,
    avgCostDisplay: 20,
    costBasisDisplay: 200,
    marketValueDisplay: 250,
    unrealizedGainDisplay: 50,
    unrealizedGainPct: 25,
    realizedGainDisplay: 0,
    dividendsDisplay: 0,
    totalReturnDisplay: 50,
    totalReturnPct: 25,
    pctOfPortfolio: null,
    accountCount: 1,
    ...p,
  };
}

function position(p: Partial<EnrichedHolding> & { id: number; accountName: string }): EnrichedHolding {
  return {
    accountId: 1,
    name: `H${p.id}`,
    symbol: null,
    currency: "CAD",
    assetType: "etf",
    price: 25,
    change: null,
    changePct: null,
    quoteCurrency: "CAD",
    marketCap: null,
    image: null,
    quantity: 10,
    avgCostPerShare: 20,
    totalCostBasis: 200,
    lifetimeCostBasis: 200,
    marketValue: 250,
    marketValueDisplay: 250,
    unrealizedGain: 50,
    unrealizedGainPct: 25,
    unrealizedGainDisplay: 50,
    realizedGain: 0,
    dividendsReceived: 0,
    totalReturn: 50,
    totalReturnDisplay: 50,
    ...p,
  } as EnrichedHolding;
}

describe("closed positions on the Portfolio screen", () => {
  const sold = summary({ key: "eq:SOLD", totalQty: 0, marketValueDisplay: 0, costBasisDisplay: 0, realizedGainDisplay: 120 });
  const dust = summary({ key: "eq:DUST", totalQty: 0.000049, marketValueDisplay: 0.0012 });
  const real = summary({ key: "eq:REAL" });
  const sliver = summary({ key: "crypto:BTC", assetType: "crypto", totalQty: 0.00005, marketValueDisplay: 4.5 });
  const cashDust = summary({ key: "cash:CAD", assetType: "cash", totalQty: 0.003, marketValueDisplay: 0.003 });
  const cash = summary({ key: "cash:USD", assetType: "cash", totalQty: 812.4, marketValueDisplay: 1100 });

  it("hides a zero-quantity and a dust holding, keeps real ones and real cash", () => {
    expect(isClosedHoldingSummary(sold)).toBe(true);
    expect(isClosedHoldingSummary(dust)).toBe(true);
    expect(isClosedHoldingSummary(cashDust)).toBe(true);
    expect(isClosedHoldingSummary(real)).toBe(false);
    expect(isClosedHoldingSummary(sliver)).toBe(false);
    expect(isClosedHoldingSummary(cash)).toBe(false);

    const out = openHoldingSummaries([sold, real, dust, sliver, cashDust, cash]);
    expect(out.rows.map((r) => r.key)).toEqual(["eq:REAL", "crypto:BTC", "cash:USD"]);
    expect(out.hidden).toBe(3);
  });

  it("keeps a zero-quantity row that still carries value (the totals must not move)", () => {
    expect(isClosedHoldingSummary(summary({ key: "custom:house", totalQty: 0, marketValueDisplay: 300 }))).toBe(false);
  });

  it("drops an emptied account, keeps accounts with an open position or real cash", () => {
    const overview = {
      byAccount: {
        "Old TFSA": { count: 2, value: 0.0012 },
        RRSP: { count: 2, value: 250 },
        "Cash only": { count: 1, value: 40 },
        "Closed, nothing listed": { count: 0, value: 0 },
      },
      holdings: [
        position({ id: 1, accountName: "Old TFSA", quantity: 0, marketValue: 0, marketValueDisplay: 0 }),
        position({ id: 2, accountName: "Old TFSA", quantity: 0.000049, marketValue: 0.0012, marketValueDisplay: 0.0012 }),
        position({ id: 3, accountName: "RRSP" }),
        position({ id: 4, accountName: "RRSP", quantity: 0, marketValue: 0, marketValueDisplay: 0 }),
        position({ id: 5, accountName: "Cash only", assetType: "cash", price: 1, quantity: 40, marketValue: 40, marketValueDisplay: 40 }),
      ],
    };
    expect(isClosedHolding(overview.holdings[0])).toBe(true);
    expect(isClosedHolding(overview.holdings[1])).toBe(true);
    expect(isClosedHolding(overview.holdings[2])).toBe(false);
    expect(openAccountAllocations(overview).map(([name]) => name)).toEqual(["RRSP", "Cash only"]);
  });
});
