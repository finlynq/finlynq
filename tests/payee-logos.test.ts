/**
 * GH #539 — payee icons: name matching, and the encrypted store (DB-gated),
 * including what a merge, a rename and "Move to note" do to an icon.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import { payeeLogoKey } from "@/lib/payees/logo-key";
import {
  deletePayeeLogo,
  listPayeeLogos,
  payeeLogoLimit,
  readPayeeLogo,
  savePayeeLogo,
} from "@/lib/payees/logo-store";
import { mergePayees, movePayeesToNote } from "@/lib/names/manage";
import {
  TEST_DEK,
  bootstrapTestDb,
  resetTestDb,
  shutdownTestDb,
  createTestUser,
} from "./helpers/portfolio-fixtures";
import { db } from "@/db";

const DB_URL = process.env.DATABASE_URL || process.env.PF_DATABASE_URL || "";
const HAS_TEST_DB = /\/[^/]*_test([?#]|$)/.test(DB_URL);
const describeDb = HAS_TEST_DB ? describe : describe.skip;

const image = (tag: string) => Buffer.from(`png-${tag}`);

describe("payeeLogoKey", () => {
  it("agrees with the nameLookup the store is keyed on", () => {
    for (const name of ["Starbucks", "  STARBUCKS ", "Corner   Cafe", "Café Ñandú", "7-Eleven"]) {
      expect(nameLookup(TEST_DEK, payeeLogoKey(name)), name).toBe(nameLookup(TEST_DEK, name));
    }
    expect(payeeLogoKey("STARBUCKS")).toBe(payeeLogoKey(" Starbucks "));
    expect(payeeLogoKey(null)).toBe("");
  });
});

describe("payeeLogoLimit (GH #547)", () => {
  it("is 2,000 unless PF_PAYEE_LOGO_LIMIT is a whole number above 0", () => {
    expect(payeeLogoLimit({})).toBe(2000);
    expect(payeeLogoLimit({ PF_PAYEE_LOGO_LIMIT: " 5000 " })).toBe(5000);
    for (const bad of ["", "0", "-5", "1.5", "lots", "9".repeat(40)]) {
      expect(payeeLogoLimit({ PF_PAYEE_LOGO_LIMIT: bad }), bad).toBe(2000);
    }
  });
});

describe("privacy", () => {
  it("the website lookup sends the typed website only, never the payee", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/payees/logos/fetch/route.ts"), "utf8");
    expect(src).toContain("z.object({ domain:");
    expect(src).not.toMatch(/body\.payee/);
  });
});

describeDb("payee logo store", () => {
  let userId = "";
  let other = "";

  beforeAll(async () => {
    await bootstrapTestDb();
  });
  afterAll(async () => {
    await shutdownTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    await db.execute(sql`DELETE FROM payee_logos`);
    userId = await createTestUser();
    other = await createTestUser();
  });

  const save = (payee: string, tag = payee) =>
    savePayeeLogo(userId, TEST_DEK, payee, image(tag), "domain", "example.com");

  it("round-trips, encrypts name, image and website, and matches by case and spacing", async () => {
    const ref = await save("Corner Cafe");
    const raw = await db.execute(sql`SELECT name_ct, image_ct, domain_ct FROM payee_logos WHERE id = ${ref.id}`);
    const row = ((raw as unknown as { rows?: Record<string, string>[] }).rows ?? (raw as unknown as Record<string, string>[]))[0];
    for (const c of ["name_ct", "image_ct", "domain_ct"]) expect(row[c].startsWith("v1:"), c).toBe(true);
    expect(await listPayeeLogos(userId, TEST_DEK)).toEqual([ref]);

    const again = await save("CORNER  CAFE", "new");
    expect(again.id).toBe(ref.id);
    expect((await readPayeeLogo(userId, TEST_DEK, ref.id))?.toString()).toBe("png-new");
  });

  it("never crosses users", async () => {
    const ref = await save("Corner Cafe");
    expect(await readPayeeLogo(other, TEST_DEK, ref.id)).toBeNull();
    expect(await deletePayeeLogo(other, ref.id)).toBe(false);
    expect(await listPayeeLogos(other, TEST_DEK)).toEqual([]);
    expect(await deletePayeeLogo(userId, ref.id)).toBe(true);
  });

  it("refuses a new icon at the limit, but still replaces an existing one", async () => {
    process.env.PF_PAYEE_LOGO_LIMIT = "2";
    try {
      await save("A Shop");
      await save("B Shop");
      await expect(save("C Shop")).rejects.toThrow("at most 2 payees");
      await save("B Shop", "new");
      expect(await listPayeeLogos(userId, TEST_DEK)).toHaveLength(2);
    } finally {
      delete process.env.PF_PAYEE_LOGO_LIMIT;
    }
  });

  it("a rename carries the icon to the new name", async () => {
    const ref = await save("Cafe Old");
    await mergePayees(userId, TEST_DEK, [nameLookup(TEST_DEK, "Cafe Old")], "Cafe New", false);
    const [only, ...rest] = await listPayeeLogos(userId, TEST_DEK);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ id: ref.id, key: "cafe new" });
  });

  it("a merge keeps the target's own icon and drops the others", async () => {
    const target = await save("Cafe");
    await save("SQ Cafe");
    await mergePayees(userId, TEST_DEK, ["Cafe", "SQ Cafe"].map((n) => nameLookup(TEST_DEK, n)), "Cafe", false);
    expect((await listPayeeLogos(userId, TEST_DEK)).map((l) => l.id)).toEqual([target.id]);
  });

  it("moving a payee to the note removes its icon", async () => {
    await save("Transfer to Savings");
    await save("Cafe");
    await movePayeesToNote(userId, TEST_DEK, [nameLookup(TEST_DEK, "Transfer to Savings")]);
    expect((await listPayeeLogos(userId, TEST_DEK)).map((l) => l.key)).toEqual(["cafe"]);
  });
});
