/**
 * Payee icons (GH #539, 2026-12-30) — the ONE place that reads and writes
 * `payee_logos`. SERVER ONLY.
 *
 * Same image rules as account logos (lib/accounts/logo-store.ts): a small PNG
 * the browser has already drawn, encrypted with the user's DEK, along with the
 * payee's name and the website it came from. Keyed by the payee's nameLookup,
 * so "STARBUCKS" and "Starbucks" share one icon. A merge or rename carries the
 * icon along (`moveLogosOnMerge`, called by lib/names/manage.ts).
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/db";
import { encryptField, tryDecryptField } from "@/lib/crypto/envelope";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import { AccountLogoError, type LogoSource } from "@/lib/accounts/logo-store";
import { cleanPayeeName } from "./suggest";
import { payeeLogoKey } from "./logo-key";

const DEFAULT_PAYEE_LOGO_LIMIT = 2000;

/**
 * The most icons one user can store. Self-hosters change it with
 * PF_PAYEE_LOGO_LIMIT (GH #547); anything but a whole number above 0 means the
 * default.
 */
export function payeeLogoLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.PF_PAYEE_LOGO_LIMIT ?? "").trim();
  const n = /^\d+$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_PAYEE_LOGO_LIMIT;
}

export interface PayeeLogoRef {
  id: number;
  /** payeeLogoKey of the payee's name. */
  key: string;
  version: number;
}

/** Save (or replace) a payee's icon. */
export async function savePayeeLogo(
  userId: string,
  dek: Buffer,
  payee: string,
  png: Buffer,
  source: LogoSource,
  domain: string | null,
): Promise<PayeeLogoRef> {
  const name = cleanPayeeName(payee);
  if (!name) throw new AccountLogoError("invalid", "Pick a payee first.");
  const l = schema.payeeLogos;
  const lookup = nameLookup(dek, name);
  const others = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(l)
    .where(and(eq(l.userId, userId), sql`${l.nameLookup} <> ${lookup}`))
    .get();
  const limit = payeeLogoLimit();
  if (Number(others?.n ?? 0) >= limit) {
    throw new AccountLogoError("invalid", `You can have icons for at most ${limit} payees.`);
  }
  const nameCt = encryptField(dek, name);
  const imageCt = encryptField(dek, png.toString("base64"));
  if (!nameCt || !imageCt) throw new AccountLogoError("invalid", "Couldn't store that image.");
  const domainCt = domain ? encryptField(dek, domain) : null;
  const now = new Date();
  const rows = await db
    .insert(schema.payeeLogos)
    .values({ userId, nameCt, nameLookup: lookup, imageCt, domainCt, source, updatedAt: now })
    .onConflictDoUpdate({
      target: [schema.payeeLogos.userId, schema.payeeLogos.nameLookup],
      set: { nameCt, imageCt, domainCt, source, updatedAt: now },
    })
    .returning({ id: l.id });
  return { id: rows[0].id, key: payeeLogoKey(name), version: now.getTime() };
}

/** An icon's PNG, or null (not this user's, or unreadable with this key). */
export async function readPayeeLogo(userId: string, dek: Buffer, id: number): Promise<Buffer | null> {
  const l = schema.payeeLogos;
  const row = await db
    .select({ imageCt: l.imageCt })
    .from(l)
    .where(and(eq(l.id, id), eq(l.userId, userId)))
    .get();
  const b64 = row ? tryDecryptField(dek, row.imageCt, "payee_logos.image_ct") : null;
  return b64 ? Buffer.from(b64, "base64") : null;
}

/** Which payees have an icon. Never reads the images. */
export async function listPayeeLogos(userId: string, dek: Buffer): Promise<PayeeLogoRef[]> {
  const l = schema.payeeLogos;
  const rows = await db
    .select({ id: l.id, nameCt: l.nameCt, updatedAt: l.updatedAt })
    .from(l)
    .where(eq(l.userId, userId));
  const out: PayeeLogoRef[] = [];
  for (const r of rows) {
    const name = tryDecryptField(dek, r.nameCt, "payee_logos.name_ct");
    if (!name) continue;
    out.push({ id: r.id, key: payeeLogoKey(name), version: new Date(r.updatedAt).getTime() });
  }
  return out;
}

export async function deletePayeeLogo(userId: string, id: number): Promise<boolean> {
  const l = schema.payeeLogos;
  const gone = await db
    .delete(l)
    .where(and(eq(l.id, id), eq(l.userId, userId)))
    .returning({ id: l.id });
  return gone.length > 0;
}

/**
 * A merge or rename: `target` keeps its own icon if it has one, else takes the
 * newest icon among the sources. The other sources' icons go with their names.
 * Runs inside the caller's transaction.
 */
export async function moveLogosOnMerge(
  userId: string,
  dek: Buffer,
  sourceKeys: string[],
  target: string,
): Promise<void> {
  const l = schema.payeeLogos;
  const targetKey = nameLookup(dek, target);
  const rows = await db
    .select({ id: l.id, lookup: l.nameLookup })
    .from(l)
    .where(and(eq(l.userId, userId), inArray(l.nameLookup, [...new Set([...sourceKeys, targetKey])])))
    .orderBy(desc(l.updatedAt), desc(l.id));
  if (rows.length === 0) return;
  const keep = rows.find((r) => r.lookup === targetKey) ?? rows[0];
  const drop = rows.filter((r) => r.id !== keep.id).map((r) => r.id);
  if (drop.length > 0) await db.delete(l).where(and(eq(l.userId, userId), inArray(l.id, drop)));
  await db
    .update(l)
    .set({ nameLookup: targetKey, nameCt: encryptField(dek, target) as string })
    .where(and(eq(l.userId, userId), eq(l.id, keep.id)));
}

/** The payees are gone (their text moved to the note): so are their icons. */
export async function deleteLogosForPayees(userId: string, lookups: string[]): Promise<void> {
  if (lookups.length === 0) return;
  const l = schema.payeeLogos;
  await db.delete(l).where(and(eq(l.userId, userId), inArray(l.nameLookup, lookups)));
}
