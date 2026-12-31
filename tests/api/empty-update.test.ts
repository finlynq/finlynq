/**
 * An update that names no field to change is a clear 400, not a 500. Unknown
 * keys are dropped by validation, so `{ id, balance: 5 }` is empty too: Drizzle
 * threw "No values to set" (prod diagnostics, 2026-12-18).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const DEK = Buffer.alloc(32, 0xaa);
vi.mock("@/lib/auth/require-auth", () => ({
  requireAuth: vi.fn(async () => ({
    authenticated: true,
    context: { userId: "u", method: "passphrase", mfaVerified: false, dek: DEK, sessionId: "s" },
  })),
}));

const updateAccount = vi.fn();
const updateCategory = vi.fn();
vi.mock("@/lib/queries", () => ({
  updateAccount: (...a: unknown[]) => updateAccount(...a),
  updateCategory: (...a: unknown[]) => updateCategory(...a),
  getAccountById: vi.fn(async () => ({ id: 1, currency: "USD", isInvestment: false })),
}));

const holding = { id: 7, nameCt: null, symbolCt: null, securityId: 3, currency: "USD", isCrypto: 0, isCash: false };
const set = vi.fn((values: object) => {
  if (Object.keys(values).length === 0) throw new Error("No values to set");
  return { where: () => ({ returning: () => ({ get: async () => ({ ...holding, ...values }) }) }) };
});
vi.mock("@/db", async (orig) => {
  const { schema } = await orig<typeof import("@/db")>();
  return {
    schema,
    db: {
      select: () => ({ from: () => ({ where: () => ({ get: async () => holding }) }) }),
      update: () => ({ set }),
    },
  };
});
const rememberSecurityIsin = vi.fn();
vi.mock("@/lib/securities/isin-store", () => ({
  rememberSecurityIsin: (...a: unknown[]) => rememberSecurityIsin(...a),
}));
vi.mock("@/lib/securities/resolve", () => ({
  resolveOrCreateSecurity: vi.fn(async () => 3),
  gcOrphanSecurity: vi.fn(),
}));

import { PUT as putAccount } from "@/app/api/accounts/route";
import { PUT as putCategory } from "@/app/api/categories/route";
import { PUT as putGoal } from "@/app/api/goals/route";
import { PUT as putHolding } from "@/app/api/portfolio/route";
import { createMockRequest, parseResponse } from "../helpers/api-test-utils";

const put = (path: string, body: unknown) => createMockRequest(`http://localhost:3000${path}`, { method: "PUT", body });

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["/api/accounts", putAccount, "name, type, group"],
  ["/api/categories", putCategory, "name, type, group"],
  ["/api/portfolio", putHolding, "name, symbol, currency"],
  ["/api/goals", putGoal, "name, type, targetAmount"],
])("PUT %s", (path, PUT, fields) => {
  it.each([[{ id: 7 }], [{ id: 7, balance: 5 }]])("%j is a 400 that lists the accepted fields", async (body) => {
    const { status, data } = await parseResponse(await PUT(put(path, body)));
    expect(status).toBe(400);
    expect((data as { error: string }).error).toContain(`Nothing to update. Send at least one of: ${fields}`);
    expect(updateAccount).not.toHaveBeenCalled();
    expect(updateCategory).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });
});

describe("fields that are still a real update", () => {
  it("null and false count as values", async () => {
    updateAccount.mockResolvedValue({ id: 1 });
    expect((await putAccount(put("/api/accounts", { id: 1, creditLimit: null }))).status).toBe(200);
    expect((await putAccount(put("/api/accounts", { id: 1, archived: false }))).status).toBe(200);
  });

  it("a holding update with only an ISIN saves it and returns the holding", async () => {
    const { status, data } = await parseResponse(
      await putHolding(put("/api/portfolio", { id: 7, isin: "US0378331005" })),
    );
    expect(status).toBe(200);
    expect(data).toMatchObject({ id: 7 });
    expect(rememberSecurityIsin).toHaveBeenCalledWith("u", expect.anything(), 3, "US0378331005");
    expect(set).not.toHaveBeenCalled();
  });
});
