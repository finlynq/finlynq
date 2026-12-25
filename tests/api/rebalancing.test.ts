import { describe, it, expect, vi, beforeEach } from "vitest";

const mockDbChain: Record<string, ReturnType<typeof vi.fn>> = {};
const chainMethods = ["select", "from", "where", "orderBy", "leftJoin", "insert", "delete", "values", "returning"];
for (const m of chainMethods) {
  mockDbChain[m] = vi.fn().mockReturnValue(mockDbChain);
}
mockDbChain.all = vi.fn().mockReturnValue([]);
mockDbChain.get = vi.fn().mockReturnValue(undefined);
mockDbChain.run = vi.fn();
// Make the chain awaitable — real Drizzle chains are thenables; without this,
// `await db.select()...` returns the chain object itself (not the rows),
// causing `rows.map`/`rows.length` to blow up in route code.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(mockDbChain as any).then = (resolve: (v: unknown) => unknown) => resolve([]);

vi.mock("@/db", () => ({
  db: new Proxy({}, {
    get: (_t, prop) => mockDbChain[prop as string] ?? vi.fn().mockReturnValue(mockDbChain),
  }),
  schema: {
    targetAllocations: { id: "id", name: "name", targetPct: "targetPct", category: "category" },
    accounts: { id: "id", nameCt: "nameCt", userId: "userId" },
  },
}));

vi.mock("@/lib/auth/require-auth", () => ({
  requireAuth: vi.fn(async () => ({ authenticated: true, context: { userId: "default", method: "passphrase" as const, mfaVerified: false, dek: Buffer.alloc(32, 0xaa), sessionId: "test-session-jti" } })),
}));
vi.mock("drizzle-orm", () => ({ eq: vi.fn() }));

const { valuePortfolio } = vi.hoisted(() => ({ valuePortfolio: vi.fn() }));
vi.mock("@/lib/portfolio/valuation", () => ({ valuePortfolio }));
vi.mock("@/lib/fx-service", () => ({
  getDisplayCurrency: vi.fn(async () => "CAD"),
  getRateMap: vi.fn(async () => new Map([["CAD", 1], ["USD", 1.5]])),
  convertWithRateMap: (amount: number, from: string, rates: Map<string, number>) => amount * (rates.get(from) ?? 1),
}));

import { GET, POST } from "@/app/api/rebalancing/route";
import { createMockRequest, parseResponse } from "../helpers/api-test-utils";

describe("API /api/rebalancing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of chainMethods) mockDbChain[m]!.mockReturnValue(mockDbChain);
    mockDbChain.all!.mockReturnValue([]);
    mockDbChain.get!.mockReturnValue(undefined);
    valuePortfolio.mockResolvedValue({ basis: "market", requestedBasis: "market", byHolding: [] });
  });

  describe("GET", () => {
    it("returns rebalancing data", async () => {
      const req = createMockRequest("http://localhost:3000/api/rebalancing");
      const res = await GET(req);
      const { status, data } = await parseResponse(res);
      expect(status).toBe(200);
      const d = data as Record<string, unknown>;
      expect(d).toHaveProperty("targets");
      expect(d).toHaveProperty("comparison");
      expect(d).toHaveProperty("totalValue");
      expect(d).toHaveProperty("needsRebalancing");
    });

    it("returns empty comparison when no targets", async () => {
      const req = createMockRequest("http://localhost:3000/api/rebalancing");
      const res = await GET(req);
      const { data } = await parseResponse(res);
      const d = data as { comparison: unknown[]; targets: unknown[] };
      expect(d.targets).toEqual([]);
      expect(d.comparison).toEqual([]);
    });

    it("weighs positions by their market value in one currency", async () => {
      mockDbChain.all!.mockReturnValueOnce([
        { id: 1, name: "US", targetPct: 50, category: "US" },
        { id: 2, name: "Canada", targetPct: 50, category: "Canada" },
      ]);
      const row = { accountId: 1, isCash: false };
      valuePortfolio.mockResolvedValue({
        basis: "market",
        requestedBasis: "market",
        byHolding: [
          // 200 USD is 300 CAD, so the split is 75/25 and not 200/100.
          { ...row, holdingId: 1, name: "Vanguard US", symbol: "VTI", value: 200, currency: "USD" },
          { ...row, holdingId: 2, name: "Vanguard Canada", symbol: "VCN.TO", value: 100, currency: "CAD" },
        ],
      });
      const res = await GET(createMockRequest("http://localhost:3000/api/rebalancing"));
      const { data } = await parseResponse(res);
      const d = data as { totalValue: number; needsRebalancing: boolean; comparison: unknown[] };
      expect(valuePortfolio).toHaveBeenCalledWith("default", expect.any(Buffer), { basis: "market" });
      expect(d.totalValue).toBe(400);
      expect(d.needsRebalancing).toBe(true);
      expect(d.comparison).toMatchObject([
        { category: "US", currentValue: 300, currentPct: 75, drift: 25, adjustmentNeeded: -100, holdings: ["Vanguard US"] },
        { category: "Canada", currentValue: 100, currentPct: 25, drift: -25, adjustmentNeeded: 100, holdings: ["Vanguard Canada"] },
      ]);
    });
  });

  describe("POST", () => {
    it("sets target allocations", async () => {
      const req = createMockRequest("http://localhost:3000/api/rebalancing", {
        method: "POST",
        body: {
          action: "set-targets",
          targets: [
            { name: "US Equity", targetPct: 50, category: "US" },
            { name: "Canadian", targetPct: 30, category: "Canada" },
          ],
        },
      });
      const res = await POST(req);
      const { data } = await parseResponse(res);
      expect(data).toEqual({ success: true });
    });

    it("creates single allocation target", async () => {
      const target = { id: 1, name: "Bonds", targetPct: 20, category: "Bonds" };
      mockDbChain.get!.mockReturnValueOnce(target);
      const req = createMockRequest("http://localhost:3000/api/rebalancing", {
        method: "POST",
        body: { name: "Bonds", targetPct: 20, category: "Bonds" },
      });
      const res = await POST(req);
      const { status } = await parseResponse(res);
      expect(status).toBe(201);
    });
  });
});
