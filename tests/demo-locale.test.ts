/**
 * The demo accounts are shared: a language one visitor saved there must not
 * switch the next visitor's browser (src/lib/settings/locale.ts).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rows: [] as { value: string; email: string | null }[] }));
vi.mock("@/db", async () => {
  const schema = await import("@/db/schema-pg");
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    limit: async () => state.rows,
  };
  return { db: { select: () => chain }, schema };
});

import { getUserLocale } from "@/lib/settings/locale";

describe("getUserLocale", () => {
  beforeEach(() => {
    state.rows = [];
  });

  it("returns the language a person saved, with or without an email", async () => {
    state.rows = [{ value: "es", email: null }];
    expect(await getUserLocale("u")).toBe("es");
    state.rows = [{ value: "ar", email: "someone@example.com" }];
    expect(await getUserLocale("u")).toBe("ar");
  });

  it("reads as never chosen on the shared demo accounts", async () => {
    for (const email of ["demo@finlynq.com", "demo2@finlynq.com"]) {
      state.rows = [{ value: "en", email }];
      expect(await getUserLocale("u"), email).toBeNull();
    }
  });

  it("ignores a missing or unknown value", async () => {
    expect(await getUserLocale("u")).toBeNull();
    state.rows = [{ value: "xx", email: null }];
    expect(await getUserLocale("u")).toBeNull();
  });
});
