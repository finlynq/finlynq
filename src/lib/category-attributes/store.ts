/**
 * Category attributes (GH #496): the ONE store. SERVER ONLY (reaches the db).
 * Behind REST /api/category-attributes and MCP get_category_attributes /
 * manage_category_attributes. Pure rules live in ./tree.ts.
 *
 * Names are DEK-encrypted (name_ct) with an HMAC lookup (name_lookup), like
 * category names. Reporting only: nothing here touches transactions, budgets
 * or rules.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema, withDbTransaction } from "@/db";
import { encryptField, tryDecryptField } from "@/lib/crypto/envelope";
import { nameLookup } from "@/lib/crypto/encrypted-columns";
import {
  MAX_ATTRIBUTES_PER_USER,
  MAX_VALUES_PER_USER,
  checkName,
  wouldCreateCycle,
  type Assignment,
  type Attribute,
  type AttributeValue,
} from "./tree";

export class AttributeError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message);
    this.name = "AttributeError";
  }
}

const A = schema.categoryAttributes;
const V = schema.categoryAttributeValues;
const S = schema.categoryAttributeAssignments;

function named(raw: unknown, what: string): string {
  const r = checkName(raw, what);
  if (!r.ok) throw new AttributeError(r.error);
  return r.name;
}

function decrypt(dek: Buffer | null, ct: string, where: string): string | null {
  return dek ? tryDecryptField(dek, ct, where) : null;
}

export interface AttributesSnapshot {
  attributes: Attribute[];
  assignments: Assignment[];
}

/** Every attribute with its values, plus every assignment. */
export async function listAttributes(userId: string, dek: Buffer | null): Promise<AttributesSnapshot> {
  const [attrs, values, assigns] = await Promise.all([
    db.select().from(A).where(eq(A.userId, userId)),
    db.select().from(V).where(eq(V.userId, userId)),
    db.select().from(S).where(eq(S.userId, userId)),
  ]);
  const byAttr = new Map<number, AttributeValue[]>();
  for (const v of values) {
    const list = byAttr.get(v.attributeId) ?? [];
    list.push({
      id: v.id,
      attributeId: v.attributeId,
      parentId: v.parentId ?? null,
      name: decrypt(dek, v.nameCt, "category_attribute_values.name_ct"),
      sortOrder: v.sortOrder,
    });
    byAttr.set(v.attributeId, list);
  }
  const attributes: Attribute[] = attrs
    .map((a) => ({
      id: a.id,
      name: decrypt(dek, a.nameCt, "category_attributes.name_ct"),
      sortOrder: a.sortOrder,
      values: byAttr.get(a.id) ?? [],
    }))
    .sort((x, y) => x.sortOrder - y.sortOrder || (x.name ?? "").localeCompare(y.name ?? "") || x.id - y.id);
  return {
    attributes,
    assignments: assigns.map((s) => ({
      categoryId: s.categoryId,
      attributeId: s.attributeId,
      valueId: s.valueId ?? null,
      ...(s.hidden ? { hidden: true } : {}),
    })),
  };
}

async function ownedAttribute(userId: string, attributeId: number) {
  const [row] = await db.select().from(A).where(and(eq(A.userId, userId), eq(A.id, attributeId)));
  if (!row) throw new AttributeError("That attribute was not found.", 404);
  return row;
}

async function ownedValue(userId: string, valueId: number) {
  const [row] = await db.select().from(V).where(and(eq(V.userId, userId), eq(V.id, valueId)));
  if (!row) throw new AttributeError("That value was not found.", 404);
  return row;
}

async function attributeNameTaken(userId: string, lookup: string, exceptId?: number): Promise<boolean> {
  const rows = await db.select({ id: A.id }).from(A).where(and(eq(A.userId, userId), eq(A.nameLookup, lookup)));
  return rows.some((r) => r.id !== exceptId);
}

async function siblingNameTaken(
  attributeId: number,
  parentId: number | null,
  lookup: string,
  exceptId?: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: V.id })
    .from(V)
    .where(and(
      eq(V.attributeId, attributeId),
      eq(V.nameLookup, lookup),
      parentId == null ? sql`${V.parentId} IS NULL` : eq(V.parentId, parentId),
    ));
  return rows.some((r) => r.id !== exceptId);
}

export async function createAttribute(userId: string, dek: Buffer, rawName: unknown): Promise<{ id: number }> {
  const name = named(rawName, "attribute");
  const [{ count }] = await db.select({ count: sql<number>`COUNT(*)::int` }).from(A).where(eq(A.userId, userId));
  if (Number(count) >= MAX_ATTRIBUTES_PER_USER) {
    throw new AttributeError(`You can have up to ${MAX_ATTRIBUTES_PER_USER} attributes.`);
  }
  const lookup = nameLookup(dek, name);
  if (await attributeNameTaken(userId, lookup)) {
    throw new AttributeError("You already have an attribute with that name.", 409);
  }
  const [{ maxOrder }] = await db
    .select({ maxOrder: sql<number>`COALESCE(MAX(${A.sortOrder}), -1)::int` })
    .from(A)
    .where(eq(A.userId, userId));
  const [row] = await db
    .insert(A)
    .values({ userId, nameCt: encryptField(dek, name) as string, nameLookup: lookup, sortOrder: Number(maxOrder) + 1 })
    .returning({ id: A.id });
  return { id: row.id };
}

export async function renameAttribute(userId: string, dek: Buffer, attributeId: number, rawName: unknown): Promise<void> {
  await ownedAttribute(userId, attributeId);
  const name = named(rawName, "attribute");
  const lookup = nameLookup(dek, name);
  if (await attributeNameTaken(userId, lookup, attributeId)) {
    throw new AttributeError("You already have an attribute with that name.", 409);
  }
  await db.update(A).set({ nameCt: encryptField(dek, name) as string, nameLookup: lookup })
    .where(and(eq(A.userId, userId), eq(A.id, attributeId)));
}

/** Deletes the attribute, its values and every category's assignment to it. */
export async function deleteAttribute(userId: string, attributeId: number): Promise<void> {
  await ownedAttribute(userId, attributeId);
  await withDbTransaction(async () => {
    await db.delete(S).where(and(eq(S.userId, userId), eq(S.attributeId, attributeId)));
    // Children before parents is handled by the self-FK cascade.
    await db.delete(V).where(and(eq(V.userId, userId), eq(V.attributeId, attributeId)));
    await db.delete(A).where(and(eq(A.userId, userId), eq(A.id, attributeId)));
  });
}

export async function addValue(
  userId: string,
  dek: Buffer,
  attributeId: number,
  rawName: unknown,
  parentId: number | null,
): Promise<{ id: number }> {
  await ownedAttribute(userId, attributeId);
  const name = named(rawName, "value");
  if (parentId != null) {
    const parent = await ownedValue(userId, parentId);
    if (parent.attributeId !== attributeId) throw new AttributeError("That parent belongs to another attribute.");
  }
  const [{ count }] = await db.select({ count: sql<number>`COUNT(*)::int` }).from(V).where(eq(V.userId, userId));
  if (Number(count) >= MAX_VALUES_PER_USER) {
    throw new AttributeError(`You can have up to ${MAX_VALUES_PER_USER} attribute values.`);
  }
  const lookup = nameLookup(dek, name);
  if (await siblingNameTaken(attributeId, parentId, lookup)) {
    throw new AttributeError("A value with that name is already at this level.", 409);
  }
  const [row] = await db
    .insert(V)
    .values({ userId, attributeId, parentId, nameCt: encryptField(dek, name) as string, nameLookup: lookup, sortOrder: 0 })
    .returning({ id: V.id });
  return { id: row.id };
}

/** Rename and/or move a value. `parentId: null` moves it to the top level. */
export async function updateValue(
  userId: string,
  dek: Buffer,
  valueId: number,
  patch: { name?: unknown; parentId?: number | null },
): Promise<void> {
  const value = await ownedValue(userId, valueId);
  const nextParent = patch.parentId !== undefined ? patch.parentId : value.parentId ?? null;
  if (patch.parentId !== undefined && nextParent != null) {
    const parent = await ownedValue(userId, nextParent);
    if (parent.attributeId !== value.attributeId) throw new AttributeError("That parent belongs to another attribute.");
    const siblings = await db.select({ id: V.id, parentId: V.parentId }).from(V).where(eq(V.attributeId, value.attributeId));
    if (wouldCreateCycle(siblings.map((s) => ({ id: s.id, parentId: s.parentId ?? null })), valueId, nextParent)) {
      throw new AttributeError("A value can't be moved under itself or one of its own values.");
    }
  }
  const set: Partial<typeof V.$inferInsert> = {};
  let lookup = value.nameLookup;
  if (patch.name !== undefined) {
    const name = named(patch.name, "value");
    lookup = nameLookup(dek, name);
    set.nameCt = encryptField(dek, name) as string;
    set.nameLookup = lookup;
  }
  if (patch.parentId !== undefined) set.parentId = nextParent;
  if (Object.keys(set).length === 0) return;
  if (await siblingNameTaken(value.attributeId, nextParent, lookup, valueId)) {
    throw new AttributeError("A value with that name is already at this level.", 409);
  }
  await db.update(V).set(set).where(and(eq(V.userId, userId), eq(V.id, valueId)));
}

/**
 * Delete a value. Its child values move up one level (to its parent); the
 * categories it held go back to "Not set". Nothing is lost silently: the
 * caller confirms first.
 */
export async function deleteValue(userId: string, valueId: number): Promise<{ movedUp: number; unassigned: number }> {
  const value = await ownedValue(userId, valueId);
  return withDbTransaction(async () => {
    const moved = await db.update(V).set({ parentId: value.parentId ?? null })
      .where(and(eq(V.userId, userId), eq(V.parentId, valueId)))
      .returning({ id: V.id });
    const unassigned = await db.delete(S).where(and(eq(S.userId, userId), eq(S.valueId, valueId)))
      .returning({ categoryId: S.categoryId });
    await db.delete(V).where(and(eq(V.userId, userId), eq(V.id, valueId)));
    return { movedUp: moved.length, unassigned: unassigned.length };
  });
}

/**
 * Set categories' values for one attribute. `valueId: null` clears it ("Not
 * set"); `valueId: "hidden"` hides the category from reports grouped by this
 * attribute. All-or-nothing: an unknown category or a value from another
 * attribute refuses the whole call.
 */
export type AssignTarget = number | null | "hidden";

export async function assignCategories(
  userId: string,
  attributeId: number,
  pairs: { categoryId: number; valueId: AssignTarget }[],
): Promise<{ assigned: number; cleared: number; hidden: number }> {
  await ownedAttribute(userId, attributeId);
  if (pairs.length === 0) return { assigned: 0, cleared: 0, hidden: 0 };
  if (pairs.length > 1000) throw new AttributeError("Assign at most 1000 categories at once.");
  const categoryIds = [...new Set(pairs.map((p) => p.categoryId))];
  if (categoryIds.length !== pairs.length) throw new AttributeError("Each category may appear only once.");
  const owned = await db.select({ id: schema.categories.id }).from(schema.categories)
    .where(and(eq(schema.categories.userId, userId), inArray(schema.categories.id, categoryIds)));
  if (owned.length !== categoryIds.length) throw new AttributeError("A category was not found.", 404);
  const valueIds = [...new Set(pairs.map((p) => p.valueId).filter((v): v is number => typeof v === "number"))];
  if (valueIds.length > 0) {
    const vals = await db.select({ id: V.id }).from(V)
      .where(and(eq(V.userId, userId), eq(V.attributeId, attributeId), inArray(V.id, valueIds)));
    if (vals.length !== valueIds.length) throw new AttributeError("A value was not found in that attribute.", 404);
  }
  const toSet = pairs.filter((p) => p.valueId !== null);
  const toClear = pairs.filter((p) => p.valueId === null).map((p) => p.categoryId);
  await withDbTransaction(async () => {
    if (toClear.length > 0) {
      await db.delete(S).where(and(eq(S.userId, userId), eq(S.attributeId, attributeId), inArray(S.categoryId, toClear)));
    }
    if (toSet.length > 0) {
      await db.insert(S)
        .values(toSet.map((p) => ({
          userId,
          categoryId: p.categoryId,
          attributeId,
          valueId: p.valueId === "hidden" ? null : (p.valueId as number),
          hidden: p.valueId === "hidden",
        })))
        .onConflictDoUpdate({
          target: [schema.categoryAttributeAssignments.categoryId, schema.categoryAttributeAssignments.attributeId],
          set: { valueId: sql`excluded.value_id`, hidden: sql`excluded.hidden` },
        });
    }
  });
  const hidden = toSet.filter((p) => p.valueId === "hidden").length;
  return { assigned: toSet.length - hidden, cleared: toClear.length, hidden };
}
