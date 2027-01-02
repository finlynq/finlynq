/**
 * The parts of a backup beyond the ledger itself: budget extras, category
 * attributes, forecast scenarios, saved views, payees, icons, securities with
 * their manual prices, purchase lots and email rules. SERVER ONLY.
 *
 * One list (`MORE_SECTIONS`) drives the export, the deletes before a restore
 * and what happens when a file doesn't have a section:
 *   - files from before 2027-01 have none of them, and a file that would be too
 *     large to restore leaves out pictures (`limits.ts`);
 *   - then the account keeps its own. Most of these rows point at accounts and
 *     categories that the restore replaces, so they are read first and linked
 *     again to the restored row of the same name.
 */

import { randomUUID } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { decodeLogoDataUrl } from "@/lib/accounts/logo-store";
import { encryptField } from "@/lib/crypto/envelope";
import { insertRows, insertRowsReturningIds, insertTree, type Row } from "./insert-rows";
import { MAX_BACKUP_BYTES } from "./limits";
import {
  emptyIdMaps,
  fromPortableEmailRule,
  fromPortableRow,
  fromPortableSetting,
  isPortableSection,
  openSealed,
  renumberForecast,
  renumberScenarioDoc,
  renumberViewConfig,
  settingHoldsIds,
  toPortableEmailRule,
  toPortableRow,
  toPortableSetting,
  type PortableSection,
  type RestoreIdMaps,
  type Unreadable,
} from "./portable";

/**
 * When a file doesn't have the section, the account's own rows are
 *   keep    left alone: they point at nothing the restore replaces
 *   relink  read before the deletes and linked to the restored rows by name
 *   gone    deleted with the trades they describe
 */
type WhenAbsent = "keep" | "relink" | "gone";

interface MoreSection {
  key: string;
  table: PgTable & { userId: PgColumn };
  whenAbsent: WhenAbsent;
}

/** Parents before children; the deletes run in the opposite order. */
export const MORE_SECTIONS: readonly MoreSection[] = [
  { key: "securities", table: schema.securities, whenAbsent: "keep" },
  { key: "customSecurityPrices", table: schema.customSecurityPrices, whenAbsent: "keep" },
  { key: "portfolioLotsStatus", table: schema.portfolioLotsStatus, whenAbsent: "keep" },
  { key: "holdingLots", table: schema.holdingLots, whenAbsent: "gone" },
  { key: "holdingLotClosures", table: schema.holdingLotClosures, whenAbsent: "gone" },
  { key: "transactionReconciliationFlags", table: schema.transactionReconciliationFlags, whenAbsent: "gone" },
  { key: "txCurrencyAudit", table: schema.txCurrencyAudit, whenAbsent: "gone" },
  { key: "categoryAttributes", table: schema.categoryAttributes, whenAbsent: "relink" },
  { key: "categoryAttributeValues", table: schema.categoryAttributeValues, whenAbsent: "relink" },
  { key: "categoryAttributeAssignments", table: schema.categoryAttributeAssignments, whenAbsent: "relink" },
  { key: "budgetLineSettings", table: schema.budgetLineSettings, whenAbsent: "relink" },
  { key: "budgetGroupAmounts", table: schema.budgetGroupAmounts, whenAbsent: "keep" },
  { key: "budgetValueAmounts", table: schema.budgetValueAmounts, whenAbsent: "relink" },
  { key: "budgetCarryoverSets", table: schema.budgetCarryoverSets, whenAbsent: "relink" },
  { key: "budgetRules", table: schema.budgetRules, whenAbsent: "relink" },
  { key: "forecastScenarios", table: schema.forecastScenarios, whenAbsent: "relink" },
  { key: "forecastSnapshots", table: schema.forecastSnapshots, whenAbsent: "relink" },
  { key: "savedViews", table: schema.savedViews, whenAbsent: "relink" },
  { key: "payees", table: schema.payees, whenAbsent: "relink" },
  { key: "payeeLogos", table: schema.payeeLogos, whenAbsent: "keep" },
  { key: "accountLogos", table: schema.accountLogos, whenAbsent: "relink" },
  { key: "subscriptionDismissals", table: schema.subscriptionDismissals, whenAbsent: "keep" },
  { key: "emailImportRules", table: schema.emailImportRules, whenAbsent: "relink" },
];

/** Bookkeeping that means nothing to the person looking at a preview. */
const NOT_IN_PREVIEW = new Set(["portfolioLotsStatus", "txCurrencyAudit"]);

type BackupSections = Partial<Record<string, unknown>>;

const has = (data: BackupSections, key: string): boolean => Array.isArray(data[key]);

/** Row counts for the "Backup contents" list. */
export function countMoreSections(data: BackupSections): Record<string, number> {
  return Object.fromEntries(
    MORE_SECTIONS.filter((s) => !NOT_IN_PREVIEW.has(s.key)).map((s) => [
      s.key,
      has(data, s.key) ? (data[s.key] as unknown[]).length : 0,
    ]),
  );
}

// ─── Export ─────────────────────────────────────────────────────────────────

/** A security's cluster key without the keyed hash in it, which would mean
 *  nothing under another key: `eq`, `crypto`, `metal`, `custom`, `cash#CAD`. */
const clusterKind = (clusterKey: unknown): string => String(clusterKey ?? "").split(":")[0];

async function readSection(
  section: MoreSection,
  userId: string,
  dek: Buffer | null,
  failures: { count: number },
): Promise<Row[]> {
  const rows = (await db.select().from(section.table).where(eq(section.table.userId, userId))) as Row[];
  if (section.key === "emailImportRules") return rows.map((row) => toPortableEmailRule(dek, row));
  if (section.key === "securities") {
    return rows.map((row) => ({
      ...toPortableRow("securities", dek, row, failures),
      clusterKey: clusterKind(row.clusterKey),
    }));
  }
  const key = section.key;
  return isPortableSection(key) ? rows.map((row) => toPortableRow(key, dek, row, failures)) : rows;
}

/** Payee icons can add up to hundreds of megabytes; when they can't fit in a
 *  file anyway they are not even read. */
async function payeeIconsFit(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ bytes: sql<string>`COALESCE(SUM(OCTET_LENGTH(${schema.payeeLogos.imageCt})), 0)` })
    .from(schema.payeeLogos)
    .where(eq(schema.payeeLogos.userId, userId));
  // Encrypting a picture makes it about a third larger than it is in the file.
  return Number(row?.bytes ?? 0) * 0.75 <= MAX_BACKUP_BYTES;
}

/** Every section above, readable. `leftOut` names the ones too large to add. */
export async function exportMoreSections(
  userId: string,
  dek: Buffer | null,
  failures: { count: number },
): Promise<{ sections: Record<string, Row[]>; leftOut: string[] }> {
  const sections: Record<string, Row[]> = {};
  const leftOut: string[] = [];
  for (const section of MORE_SECTIONS) {
    if (section.key === "payeeLogos" && !(await payeeIconsFit(userId))) leftOut.push(section.key);
    else sections[section.key] = await readSection(section, userId, dek, failures);
  }
  return { sections, leftOut };
}

/** The settings section: keys to the account left out, and the one setting
 *  that names categories by a keyed hash pointing at them by id. */
export function exportSettings(settings: readonly Row[], categories: readonly Row[]): Row[] {
  const ids = new Map(
    categories.flatMap((c) => (typeof c.nameLookup === "string" ? [[c.nameLookup, Number(c.id)] as const] : [])),
  );
  return settings.map((row) => toPortableSetting(row, ids)).filter((row): row is Row => row !== null);
}

// ─── Restore ────────────────────────────────────────────────────────────────

/** Who is who by name, to find a row's replacement after the restore. */
type NameIndex = Record<"accounts" | "categories" | "holdings" | "attributes" | "attributeValues" | "scenarios", Map<number, string>>;

export interface RestoreContext {
  userId: string;
  dek: Buffer;
  /** The file's `data`. */
  data: BackupSections;
  unreadable: Unreadable;
  /** File id → new id, filled in as the restore goes. */
  maps: RestoreIdMaps;
  /** What this account had, for the sections the file doesn't carry. */
  own: { sections: Record<string, Row[]>; settings: Row[]; names: NameIndex; maps: RestoreIdMaps };
}

async function readNames(userId: string): Promise<NameIndex> {
  const named = async (table: PgTable & { id: PgColumn; userId: PgColumn; nameLookup: PgColumn }) => {
    const rows = await db.select({ id: table.id, name: table.nameLookup }).from(table).where(eq(table.userId, userId));
    return new Map(rows.flatMap((r) => (r.name == null ? [] : [[Number(r.id), String(r.name)] as const])));
  };
  const accounts = await named(schema.accounts);
  const attributes = await named(schema.categoryAttributes);

  const holdingRows = await db
    .select({
      id: schema.portfolioHoldings.id,
      accountId: schema.portfolioHoldings.accountId,
      currency: schema.portfolioHoldings.currency,
      name: schema.portfolioHoldings.nameLookup,
    })
    .from(schema.portfolioHoldings)
    .where(eq(schema.portfolioHoldings.userId, userId));
  const holdings = new Map(
    holdingRows.flatMap((h) =>
      h.name == null ? [] : [[h.id, `${accounts.get(h.accountId ?? 0) ?? ""}|${h.currency}|${h.name}`] as const],
    ),
  );

  // A value's name is only unique under its parent.
  const valueRows = await db
    .select()
    .from(schema.categoryAttributeValues)
    .where(eq(schema.categoryAttributeValues.userId, userId));
  const byId = new Map(valueRows.map((v) => [v.id, v]));
  const attributeValues = new Map(
    valueRows.map((v) => {
      const path: string[] = [];
      for (let at: typeof v | undefined = v; at && path.length < 50; at = byId.get(at.parentId ?? 0)) path.unshift(at.nameLookup);
      return [v.id, [attributes.get(v.attributeId) ?? "", ...path].join("/")] as const;
    }),
  );

  return {
    accounts,
    categories: await named(schema.categories),
    holdings,
    attributes,
    attributeValues,
    scenarios: await named(schema.forecastScenarios),
  };
}

/** Point the account's own old ids at the rows of the same name there are now. */
async function refreshOwnMaps(ctx: RestoreContext): Promise<void> {
  const now = await readNames(ctx.userId);
  for (const kind of Object.keys(now) as (keyof NameIndex)[]) {
    const idOf = new Map([...now[kind]].map(([id, name]) => [name, id]));
    for (const [oldId, name] of ctx.own.names[kind]) {
      const id = idOf.get(name);
      if (id != null) ctx.own.maps[kind].set(oldId, id);
    }
  }
}

/** Before any delete: read what the file doesn't bring, so it can be kept. */
export async function startRestore(
  userId: string,
  dek: Buffer,
  data: BackupSections,
  unreadable: Unreadable,
): Promise<RestoreContext> {
  const sections: Record<string, Row[]> = {};
  for (const section of MORE_SECTIONS) {
    if (section.whenAbsent !== "relink" || has(data, section.key)) continue;
    sections[section.key] = await readSection(section, userId, dek, { count: 0 });
  }
  const settings = (await db.select().from(schema.settings).where(eq(schema.settings.userId, userId))) as Row[];
  const categories = (await db
    .select({ id: schema.categories.id, nameLookup: schema.categories.nameLookup })
    .from(schema.categories)
    .where(eq(schema.categories.userId, userId))) as Row[];
  return {
    userId,
    dek,
    data,
    unreadable,
    maps: emptyIdMaps(),
    own: { sections, settings: exportSettings(settings, categories), names: await readNames(userId), maps: emptyIdMaps() },
  };
}

/** Delete what the file, or the relinked own rows, will replace. */
export async function deleteMoreSections(ctx: RestoreContext): Promise<void> {
  for (const section of [...MORE_SECTIONS].reverse()) {
    if (section.whenAbsent === "keep" && !has(ctx.data, section.key)) continue;
    await db.delete(section.table).where(eq(section.table.userId, ctx.userId));
  }
}

/** The rows to restore, and the map their links go through. */
function source(ctx: RestoreContext, key: string): { rows: Row[]; maps: RestoreIdMaps } {
  return has(ctx.data, key)
    ? { rows: ctx.data[key] as Row[], maps: ctx.maps }
    : { rows: ctx.own.sections[key] ?? [], maps: ctx.own.maps };
}

/** Without its old id and owner. */
function bare(row: Row, userId: string): Row {
  const { id: _id, ...rest } = row;
  return { ...rest, userId };
}

/** Encrypt a row for this account. Its old id goes along for the placeholder
 *  of a name that can't be read. */
const seal = (ctx: RestoreContext, section: PortableSection, row: Row): Row =>
  bare(fromPortableRow(section, ctx.dek, row, ctx.unreadable), ctx.userId);

/**
 * Securities, before the holdings that link to them. The cluster key is built
 * again from this account's own lookups; two that turn out to be the same
 * security become one.
 */
export async function restoreSecurities(ctx: RestoreContext): Promise<void> {
  const byKey = new Map<string, { row: Row; oldIds: number[] }>();
  const used = new Set(
    [ctx.data.portfolioHoldings, ctx.data.customSecurityPrices].flatMap((rows) =>
      (Array.isArray(rows) ? (rows as Row[]) : []).map((row) => Number(row.securityId)),
    ),
  );
  for (const old of source(ctx, "securities").rows) {
    const row = seal(ctx, "securities", old);
    const kind = clusterKind(old.clusterKey);
    const lookup = kind === "custom" ? row.nameLookup : row.symbolLookup;
    let clusterKey = kind.startsWith("cash#") ? kind : lookup ? `${kind}:${String(lookup)}` : null;
    if (!clusterKey) {
      // Its name can't be read, not even by the account it came from (seen in
      // the dev demo files). Holdings and manual prices still hang off it, so
      // it stays, under a key nothing else can match.
      if (!used.has(Number(old.id))) continue;
      clusterKey = `${kind}:unreadable-${String(old.id)}`;
    }
    const same = byKey.get(clusterKey);
    if (same) same.oldIds.push(Number(old.id));
    else byKey.set(clusterKey, { row: { ...row, clusterKey }, oldIds: [Number(old.id)] });
  }
  const all = [...byKey.values()];
  const ids = await insertRowsReturningIds<number>(schema.securities, all.map((s) => s.row));
  all.forEach((s, i) => s.oldIds.forEach((oldId) => ctx.maps.securities.set(oldId, ids[i])));

  const prices = source(ctx, "customSecurityPrices").rows.flatMap((old) => {
    const securityId = ctx.maps.securities.get(Number(old.securityId));
    return securityId == null ? [] : [{ ...bare(old, ctx.userId), securityId }];
  });
  await insertRows(schema.customSecurityPrices, prices, { skipExisting: true });
}

/**
 * What hangs off the trades: purchase lots with the sales matched to them,
 * and the marks on single transactions. Returns false when the lots have to be
 * worked out from the trades instead: the file has none, or they don't fit it.
 */
export async function restoreTradeDetails(ctx: RestoreContext): Promise<boolean> {
  const { userId, maps } = ctx;
  const onTransaction = (key: string): Row[] =>
    source(ctx, key).rows.flatMap((old) => {
      const transactionId = maps.transactions.get(Number(old.transactionId));
      return transactionId == null ? [] : [{ ...bare(old, userId), transactionId }];
    });
  await insertRows(
    schema.transactionReconciliationFlags,
    onTransaction("transactionReconciliationFlags").map((row) => ({ ...row, id: randomUUID() })),
  );
  await insertRows(schema.txCurrencyAudit, onTransaction("txCurrencyAudit"));

  // One row per account: whether it uses simple or advanced cost basis.
  await insertRows(
    schema.portfolioLotsStatus,
    source(ctx, "portfolioLotsStatus").rows.slice(0, 1).map((row) => bare(row, userId)),
  );

  const lots = source(ctx, "holdingLots").rows;
  const closures = source(ctx, "holdingLotClosures").rows;
  const lotIds = new Set(lots.map((l) => Number(l.id)));
  const complete =
    lots.every(
      (l) =>
        maps.holdings.has(Number(l.holdingId)) &&
        maps.accounts.has(Number(l.accountId)) &&
        maps.transactions.has(Number(l.openTxId)),
    ) && closures.every((c) => lotIds.has(Number(c.lotId)) && maps.transactions.has(Number(c.closeTxId)));
  // Half a set of lots would show a wrong cost basis.
  if (lots.length === 0 || !complete) return false;

  await insertTree(schema.holdingLots, lots, "parentLotId", maps.lots, (l) => ({
    ...bare(l, userId),
    holdingId: maps.holdings.get(Number(l.holdingId)),
    accountId: maps.accounts.get(Number(l.accountId)),
    openTxId: maps.transactions.get(Number(l.openTxId)),
  }));
  await insertRows(
    schema.holdingLotClosures,
    closures.map((c) => ({
      ...bare(c, userId),
      lotId: maps.lots.get(Number(c.lotId)),
      closeTxId: maps.transactions.get(Number(c.closeTxId)),
    })),
  );
  return true;
}

/** A row about one budget line: a category, a group by name, or an attribute
 *  value. Null when its line is gone. */
function onBudgetLine(ctx: RestoreContext, old: Row, maps: RestoreIdMaps): Row | null {
  const row = bare(old, ctx.userId);
  for (const [key, map] of [["categoryId", maps.categories], ["attributeValueId", maps.attributeValues]] as const) {
    if (row[key] == null) continue;
    row[key] = map.get(Number(row[key]));
    if (row[key] == null) return null;
  }
  return row;
}

/** A picture from a file is checked like an uploaded one. */
function isIcon(image: unknown): boolean {
  try {
    decodeLogoDataUrl(`data:image/png;base64,${String(image)}`);
    return true;
  } catch {
    return false;
  }
}

/** Everything that points at accounts and categories, once those are back. */
export async function restoreMoreSections(ctx: RestoreContext): Promise<void> {
  const { userId, dek, unreadable } = ctx;
  const open = (section: PortableSection, row: Row) => openSealed(section, dek, row, unreadable);
  await refreshOwnMaps(ctx);

  const attributes = source(ctx, "categoryAttributes");
  const attributeIds = await insertRowsReturningIds<number>(
    schema.categoryAttributes,
    attributes.rows.map((row) => seal(ctx, "categoryAttributes", row)),
  );
  attributes.rows.forEach((row, i) => attributes.maps.attributes.set(Number(row.id), attributeIds[i]));

  const values = source(ctx, "categoryAttributeValues");
  await insertTree(
    schema.categoryAttributeValues,
    values.rows.filter((v) => values.maps.attributes.has(Number(v.attributeId))),
    "parentId",
    values.maps.attributeValues,
    (v) => ({
      ...seal(ctx, "categoryAttributeValues", v),
      attributeId: values.maps.attributes.get(Number(v.attributeId)),
    }),
  );
  await refreshOwnMaps(ctx);

  const assignments = source(ctx, "categoryAttributeAssignments");
  await insertRows(
    schema.categoryAttributeAssignments,
    assignments.rows.flatMap((old) => {
      const categoryId = assignments.maps.categories.get(Number(old.categoryId));
      const attributeId = assignments.maps.attributes.get(Number(old.attributeId));
      const valueId = old.valueId == null ? null : assignments.maps.attributeValues.get(Number(old.valueId));
      if (categoryId == null || attributeId == null || valueId === undefined) return [];
      return [{ ...bare(old, userId), categoryId, attributeId, valueId }];
    }),
    { skipExisting: true },
  );

  for (const [key, table] of [
    ["budgetLineSettings", schema.budgetLineSettings],
    ["budgetGroupAmounts", schema.budgetGroupAmounts],
    ["budgetValueAmounts", schema.budgetValueAmounts],
    ["budgetCarryoverSets", schema.budgetCarryoverSets],
    ["budgetRules", schema.budgetRules],
  ] as const) {
    const { rows, maps } = source(ctx, key);
    await insertRows(table, rows.map((row) => onBudgetLine(ctx, row, maps)).filter((row): row is Row => row !== null), { skipExisting: true });
  }

  // A scenario whose settings can't be read has nothing left in it.
  const scenarios = source(ctx, "forecastScenarios");
  const readable = scenarios.rows.map((row) => open("forecastScenarios", row)).filter((row) => row.doc != null);
  await insertTree(schema.forecastScenarios, readable, "parentId", scenarios.maps.scenarios, (row) =>
    seal(ctx, "forecastScenarios", { ...row, doc: renumberScenarioDoc(row.doc, scenarios.maps) }),
  );
  await refreshOwnMaps(ctx);
  // Each starts its history again with the version it was restored at.
  const restored = await db.select().from(schema.forecastScenarios).where(eq(schema.forecastScenarios.userId, userId));
  await insertRows(
    schema.forecastScenarioRevisions,
    restored.map((s) => ({
      userId,
      scenarioId: s.id,
      version: s.version,
      docCt: s.docCt,
      summaryCt: encryptField(dek, "Restored from a backup"),
      updatedBy: s.updatedBy,
    })),
  );

  const snapshots = source(ctx, "forecastSnapshots");
  await insertRows(
    schema.forecastSnapshots,
    snapshots.rows.flatMap((old) => {
      const row = open("forecastSnapshots", old);
      if (row.result == null || row.config == null) return [];
      return [
        seal(ctx, "forecastSnapshots", {
          ...row,
          scenarioId: row.scenarioId == null ? null : snapshots.maps.scenarios.get(Number(row.scenarioId)) ?? null,
          result: renumberForecast(row.result, snapshots.maps),
          config: renumberScenarioDoc(row.config, snapshots.maps),
        }),
      ];
    }),
    { skipExisting: true },
  );

  const views = source(ctx, "savedViews");
  await insertRows(
    schema.savedViews,
    views.rows.flatMap((old) => {
      const row = open("savedViews", old);
      if (row.config == null) return [];
      return [seal(ctx, "savedViews", { ...row, config: renumberViewConfig(row.config, views.maps) })];
    }),
    { skipExisting: true },
  );

  const payees = source(ctx, "payees");
  await insertRows(
    schema.payees,
    payees.rows
      .map((old) => ({
        ...seal(ctx, "payees", old),
        lastCategoryId: old.lastCategoryId == null ? null : payees.maps.categories.get(Number(old.lastCategoryId)) ?? null,
      }) as Row)
      .filter((row) => row.nameLookup != null),
    { skipExisting: true },
  );

  await insertRows(
    schema.payeeLogos,
    source(ctx, "payeeLogos")
      .rows.map((old) => open("payeeLogos", old))
      .filter((row) => isIcon(row.image))
      .map((row) => seal(ctx, "payeeLogos", row))
      .filter((row) => row.nameLookup != null),
    { skipExisting: true },
  );

  const accountLogos = source(ctx, "accountLogos");
  await insertRows(
    schema.accountLogos,
    accountLogos.rows.flatMap((old) => {
      const row = open("accountLogos", old);
      const accountId = accountLogos.maps.accounts.get(Number(row.accountId));
      return accountId == null || !isIcon(row.image) ? [] : [seal(ctx, "accountLogos", { ...row, accountId })];
    }),
    { skipExisting: true },
  );

  await insertRows(
    schema.subscriptionDismissals,
    source(ctx, "subscriptionDismissals")
      .rows.map((row) => seal(ctx, "subscriptionDismissals", row))
      .filter((row) => row.payeeLookup != null),
    { skipExisting: true },
  );

  const emailRules = source(ctx, "emailImportRules");
  await insertRows(
    schema.emailImportRules,
    emailRules.rows.flatMap((old) => {
      const row = fromPortableEmailRule(dek, old, emailRules.maps, unreadable);
      return row ? [bare(row, userId)] : [];
    }),
  );
}

/** The address bank emails are sent to belongs to one account at a time. */
async function canTakeImportAddress(userId: string, address: string): Promise<boolean> {
  const taken = await db
    .select({ userId: schema.settings.userId, value: schema.settings.value })
    .from(schema.settings)
    .where(
      and(
        eq(schema.settings.key, "import_email"),
        sql`(${schema.settings.userId} = ${userId} OR ${schema.settings.value} = ${address})`,
      ),
    );
  return taken.length === 0;
}

/**
 * Settings, last: some hold ids of almost everything above. A value from the
 * file replaces the account's own. An own one that stays is pointed at the
 * restored rows, or removed when what it was about is gone.
 */
export async function restoreSettings(ctx: RestoreContext): Promise<void> {
  const { userId, dek, data, maps, own } = ctx;
  const lookups = new Map(
    (
      await db
        .select({ id: schema.categories.id, name: schema.categories.nameLookup })
        .from(schema.categories)
        .where(eq(schema.categories.userId, userId))
    ).flatMap((c) => (c.name == null ? [] : [[c.id, c.name] as const])),
  );
  const write = (key: string, value: string) =>
    db
      .insert(schema.settings)
      .values({ key, value, userId })
      // `settings` has exactly ONE unique constraint: the composite PK
      // `settings_pkey (key, user_id)`. A key-only target matches no constraint,
      // so Postgres raises 42P10 on EVERY database.
      // `userId` is part of the conflict key, never something to overwrite.
      .onConflictDoUpdate({ target: [schema.settings.key, schema.settings.userId], set: { value } });

  const written = new Set<string>();
  for (const row of has(data, "settings") ? (data.settings as Row[]) : []) {
    const key = String(row.key);
    // Says the payee list was filled from the trades, true only with the list.
    if (key === "payees_backfilled" && !has(data, "payees")) continue;
    if (key === "import_email" && !(await canTakeImportAddress(userId, String(row.value)))) continue;
    const value = fromPortableSetting(dek, key, String(row.value), maps, lookups);
    if (value === null) continue;
    await write(key, value);
    written.add(key);
  }

  for (const row of own.settings) {
    const key = String(row.key);
    if (written.has(key) || !settingHoldsIds(key)) continue;
    const value = fromPortableSetting(dek, key, String(row.value), own.maps, lookups);
    if (value !== null) await write(key, value);
    else await db.delete(schema.settings).where(and(eq(schema.settings.userId, userId), eq(schema.settings.key, key)));
  }
}
