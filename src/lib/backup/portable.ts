/**
 * What makes a backup file portable between accounts (GH #551).
 *
 * Every account encrypts under its own random key, so a file can only be
 * restored elsewhere (a new account, or the same one after a password reset)
 * when the export writes readable text and the restore encrypts it again under
 * the destination's key. Both directions live here, driven by the two lists
 * that already say what is encrypted:
 *   - names:  NAMED_ENCRYPTED_FIELDS (`nameCt` / `nameLookup` pairs). In the
 *     file they are plain `name` / `alias` / `symbol`.
 *   - text:   USER_ENCRYPTED_COLUMNS (notes, payees, tags).
 * Tables outside those two lists declare their own `names` and `sealed`
 * columns in SECTIONS below: a saved view's `configCt` is plain `config` JSON in
 * the file, an icon's `imageCt` is plain `image`.
 * Import rules keep theirs inside JSONB, handled by `rules/crypto.ts` and
 * `email-rules/crypto.ts`.
 *
 * Files written before this (2027-01) carry the stored `nameCt` instead. They
 * restore fully under the same key; under another key those values are lost,
 * which the restore preview reports (`Unreadable`).
 *
 * The id remapping for every link that hides inside JSON (rules, settings,
 * saved views, forecast scenarios and snapshots) is here too, so the restore
 * stays a list of inserts.
 */

import { encryptField, decryptField, isEncrypted, tryDecryptField } from "@/lib/crypto/envelope";
import { NAMED_ENCRYPTED_FIELDS, buildNameFields } from "@/lib/crypto/encrypted-columns";
import { USER_ENCRYPTED_COLUMNS } from "@/lib/crypto/user-encrypted-registry";
import { decryptRuleFields, encryptRuleFields, type RuleCryptoFields } from "@/lib/rules/crypto";
import { decryptEmailRuleFields, encryptEmailRuleFields, type EmailRuleCryptoFields } from "@/lib/email-rules/crypto";

type Row = Record<string, unknown>;

/** Values a file holds that this account's key cannot open. */
export interface Unreadable {
  names: number;
  texts: number;
}

type NamedSpec = Record<string, { ct: string; lookup: string }>;
/** Plain key in the file → the encrypted column behind it (`json`: the file
 *  holds the parsed JSON, so its links can be renumbered). */
type SealedSpec = Record<string, { ct: string; json?: true }>;
interface SectionInfo {
  table: string;
  label: string;
  names?: NamedSpec;
  sealed?: SealedSpec;
}

const NAME: NamedSpec = { name: { ct: "nameCt", lookup: "nameLookup" } };
const ICON: SealedSpec = { image: { ct: "imageCt" }, domain: { ct: "domainCt" } };

/** Backup section → its physical table, and what an unreadable name becomes
 *  (no label: a row whose name can't be read has nothing left to say). */
const SECTIONS = {
  accounts: { table: "accounts", label: "Account" },
  categories: { table: "categories", label: "Category" },
  portfolioHoldings: { table: "portfolio_holdings", label: "Holding" },
  loans: { table: "loans", label: "Loan" },
  goals: { table: "goals", label: "Goal" },
  subscriptions: { table: "subscriptions", label: "Subscription" },
  transactions: { table: "transactions", label: "" },
  transactionSplits: { table: "transaction_splits", label: "" },
  snapshots: { table: "snapshots", label: "" },
  fxOverrides: { table: "fx_overrides", label: "" },
  contributionRoom: { table: "contribution_room", label: "" },
  recurringTransactions: { table: "recurring_transactions", label: "" },
  securities: {
    table: "securities",
    label: "Security",
    names: {
      ...NAME,
      symbol: { ct: "symbolCt", lookup: "symbolLookup" },
      isin: { ct: "isinCt", lookup: "isinLookup" },
    },
  },
  categoryAttributes: { table: "category_attributes", label: "Attribute", names: NAME },
  categoryAttributeValues: { table: "category_attribute_values", label: "Value", names: NAME },
  savedViews: { table: "saved_views", label: "View", names: NAME, sealed: { config: { ct: "configCt", json: true } } },
  forecastScenarios: { table: "forecast_scenarios", label: "Scenario", names: NAME, sealed: { doc: { ct: "docCt", json: true } } },
  forecastSnapshots: {
    table: "forecast_snapshots",
    label: "Snapshot",
    names: NAME,
    sealed: { result: { ct: "resultCt", json: true }, config: { ct: "configCt", json: true } },
  },
  payees: { table: "payees", label: "", names: NAME },
  payeeLogos: { table: "payee_logos", label: "", names: NAME, sealed: ICON },
  accountLogos: { table: "account_logos", label: "", sealed: ICON },
  subscriptionDismissals: {
    table: "subscription_dismissals",
    label: "",
    names: { payee: { ct: "payeeCt", lookup: "payeeLookup" } },
  },
} as const satisfies Record<string, SectionInfo>;

export type PortableSection = keyof typeof SECTIONS;
export const PORTABLE_SECTIONS = Object.keys(SECTIONS) as PortableSection[];

const infoOf = (section: PortableSection): SectionInfo => SECTIONS[section];

export function isPortableSection(section: string): section is PortableSection {
  return Object.prototype.hasOwnProperty.call(SECTIONS, section);
}

function namedSpec(section: PortableSection): NamedSpec {
  return infoOf(section).names ?? (NAMED_ENCRYPTED_FIELDS as Record<string, NamedSpec>)[section] ?? {};
}

const sealedSpec = (section: PortableSection): SealedSpec => infoOf(section).sealed ?? {};

/** Every encrypted column the section turns into readable text. */
export function portableEncryptedColumns(section: PortableSection): string[] {
  return [
    ...Object.values(namedSpec(section)).flatMap((n) => [n.ct, n.lookup]),
    ...Object.values(sealedSpec(section)).map((s) => s.ct),
  ];
}

/** Encrypted free-text columns. Every registered one is a single word, so the
 *  column name is also the row's property name. */
export function portableTextFields(section: PortableSection): string[] {
  return USER_ENCRYPTED_COLUMNS.filter((c) => c.table === SECTIONS[section].table).map((c) => c.column);
}

/** The value as this account can read it; `undefined` when it can't. Silent:
 *  a foreign file would otherwise log one warning per row. */
function readWith(dek: Buffer, value: string): string | undefined {
  if (!isEncrypted(value)) return value;
  try {
    return decryptField(dek, value) ?? "";
  } catch {
    return undefined;
  }
}

// ─── Export ─────────────────────────────────────────────────────────────────

/**
 * A stored row as it goes into the file. Without a key the row is passed
 * through as stored, which still restores into the same account. A value that
 * won't decrypt becomes null and is counted, never written as ciphertext.
 */
export function toPortableRow(
  section: PortableSection,
  dek: Buffer | null,
  row: Row,
  failures: { count: number },
): Row {
  if (!dek) return row;
  const out: Row = { ...row };
  const open = (v: unknown, context: string): unknown => {
    if (typeof v !== "string") return v;
    const plain = tryDecryptField(dek, v, `export.${section}.${context}`);
    if (plain === null) failures.count++;
    return plain;
  };
  for (const [plainKey, { ct, lookup }] of Object.entries(namedSpec(section))) {
    out[plainKey] = open(row[ct] ?? null, plainKey);
    delete out[ct];
    delete out[lookup];
  }
  for (const f of portableTextFields(section)) if (f in row) out[f] = open(row[f], f);
  for (const [plainKey, { ct, json }] of Object.entries(sealedSpec(section))) {
    const plain = open(row[ct] ?? null, plainKey);
    out[plainKey] = json && typeof plain === "string" ? parseJson(plain) : plain;
    delete out[ct];
  }
  return out;
}

export function toPortableRule(dek: Buffer | null, row: Row): Row {
  return decryptRuleFields(dek, row as RuleCryptoFields) as Row;
}

export function toPortableEmailRule(dek: Buffer | null, row: Row): Row {
  return decryptEmailRuleFields(dek, row as EmailRuleCryptoFields) as Row;
}

/** Keys that open THIS account: an API key and the email webhook, each with the
 *  data key wrapped for it. In another account they would hand out the wrong
 *  data key, so they are neither written to a file nor taken from one. */
const CREDENTIAL_SETTINGS = new Set(["api_key", "api_key_dek", "email_webhook_secret", "email_webhook_dek"]);

/** A setting as it goes into the file, or null to leave it out. `categoryIds`
 *  maps a category's stored lookup to its id. */
export function toPortableSetting(row: Row, categoryIds: Map<string, number>): Row | null {
  if (CREDENTIAL_SETTINGS.has(String(row.key))) return null;
  // The one setting that points at categories by their keyed lookup, which
  // means nothing under another key: `id:<n>` in the file.
  if (row.key === "dropdown_order") {
    const value = mapJson(String(row.value), (v) =>
      mapDropdownList(v, "category", (entry) => {
        const id = typeof entry === "string" ? categoryIds.get(entry) : undefined;
        return id == null ? entry : `id:${id}`;
      }),
    );
    return value == null ? row : { ...row, value };
  }
  return row;
}

// ─── Restore ────────────────────────────────────────────────────────────────

/**
 * A free-text value from a file, encrypted for this account. Text this account
 * can't read is left empty (some of these columns can't be null) and counted:
 * storing it would show `v1:…`.
 */
export function adoptText(dek: Buffer, value: unknown, unreadable: Unreadable): unknown {
  if (typeof value !== "string" || value === "") return value;
  const plain = readWith(dek, value);
  if (plain === undefined) {
    unreadable.texts++;
    return "";
  }
  return isEncrypted(value) ? value : encryptField(dek, plain);
}

/**
 * A row from a file, with names and text encrypted under this account's key
 * and the lookups rebuilt. A name that can't be read becomes its type and the
 * old id ("Account 12"), so the row can still be found and renamed.
 */
export function fromPortableRow(
  section: PortableSection,
  dek: Buffer,
  row: Row,
  unreadable: Unreadable,
): Row {
  const out: Row = { ...row };
  for (const [plainKey, { ct, lookup }] of Object.entries(namedSpec(section))) {
    // A plain value wins: new files have only that, and files from before
    // names were encrypted have only that too.
    let plain = typeof row[plainKey] === "string" && row[plainKey] !== "" ? (row[plainKey] as string) : null;
    const stored = row[ct];
    if (plain === null && typeof stored === "string" && stored !== "") {
      const read = readWith(dek, stored);
      if (read === undefined) {
        unreadable.names++;
        const label = SECTIONS[section].label;
        plain = plainKey === "name" && label ? `${label} ${String(row.id ?? "")}`.trim() : null;
      } else {
        plain = read;
      }
    }
    delete out[plainKey];
    delete out[ct];
    delete out[lookup];
    Object.assign(out, buildNameFields(dek, { [plainKey]: plain }));
  }
  for (const f of portableTextFields(section)) {
    if (f in row) out[f] = adoptText(dek, out[f], unreadable);
  }
  for (const [plainKey, { ct, json }] of Object.entries(sealedSpec(section))) {
    const plain = out[plainKey];
    delete out[plainKey];
    out[ct] = plain == null ? null : encryptField(dek, json ? JSON.stringify(plain) : String(plain));
  }
  return out;
}

/**
 * The first step for a row with sealed columns: each one readable under its
 * plain key, also when the file holds it as stored (an export made without a
 * key). What this account can't read becomes null. `fromPortableRow` seals the
 * row again once its links are renumbered.
 */
export function openSealed(section: PortableSection, dek: Buffer, row: Row, unreadable: Unreadable): Row {
  const out: Row = { ...row };
  for (const [plainKey, { ct, json }] of Object.entries(sealedSpec(section))) {
    const stored = row[ct];
    delete out[ct];
    if (out[plainKey] != null || typeof stored !== "string") continue;
    const plain = readWith(dek, stored);
    if (plain === undefined) unreadable.texts++;
    out[plainKey] = plain === undefined ? null : json ? parseJson(plain) : plain;
  }
  return out;
}

/** How much of a file this account's key can't open, without changing anything. */
export function countUnreadable(dek: Buffer, data: Partial<Record<string, unknown>>): Unreadable {
  const unreadable: Unreadable = { names: 0, texts: 0 };
  const count = (v: unknown, kind: keyof Unreadable) => {
    if (typeof v === "string" && readWith(dek, v) === undefined) unreadable[kind]++;
  };
  for (const section of PORTABLE_SECTIONS) {
    const rows = data[section];
    if (!Array.isArray(rows)) continue;
    const named = Object.entries(namedSpec(section));
    const texts = [...portableTextFields(section), ...Object.values(sealedSpec(section)).map((s) => s.ct)];
    for (const row of rows as Row[]) {
      for (const [plainKey, { ct }] of named) if (!row[plainKey]) count(row[ct], "names");
      for (const f of texts) count(row[f], "texts");
    }
  }
  if (Array.isArray(data.emailImportRules)) {
    for (const row of data.emailImportRules as Row[]) openEmailRule(dek, row, unreadable);
  }
  if (Array.isArray(data.transactionRules)) {
    for (const row of data.transactionRules as Row[]) openRule(dek, row, unreadable);
  }
  return unreadable;
}

// ─── Links inside JSON ──────────────────────────────────────────────────────

/** Old id → new id, for everything a restored row can point at. */
export interface RestoreIdMaps {
  accounts: Map<number, number>;
  categories: Map<number, number>;
  holdings: Map<number, number>;
  securities: Map<number, number>;
  transactions: Map<number, number>;
  attributes: Map<number, number>;
  attributeValues: Map<number, number>;
  scenarios: Map<number, number>;
  lots: Map<number, number>;
}

export function emptyIdMaps(): RestoreIdMaps {
  return {
    accounts: new Map(), categories: new Map(), holdings: new Map(), securities: new Map(), transactions: new Map(),
    attributes: new Map(), attributeValues: new Map(), scenarios: new Map(), lots: new Map(),
  };
}

/** Stands in for a link the file doesn't explain, where removing it would
 *  change the meaning (a view of no accounts shows every account). No row ever
 *  has this id; the old one could belong to anything. */
export const MISSING_ID = 2_147_483_647;

const mapId = (map: Map<number, number>, id: unknown): number => map.get(Number(id)) ?? MISSING_ID;

/** Which map renumbers each id key a rule condition or action can carry. */
const RULE_ID_KEYS: Record<string, "accounts" | "categories" | "holdings"> = {
  accountId: "accounts",
  destAccountId: "accounts",
  investmentAccountId: "accounts",
  counterpartyAccountId: "accounts",
  categoryId: "categories",
  holdingId: "holdings",
};

/** Empties text still encrypted after a decrypt (saved under another key). */
function blankers(unreadable: Unreadable) {
  const blank = (v: unknown): unknown => {
    if (typeof v !== "string" || !isEncrypted(v)) return v;
    unreadable.texts++;
    return "";
  };
  const items = (list: unknown) =>
    Array.isArray(list)
      ? list.map((item) =>
          item != null && typeof item === "object"
            ? Object.fromEntries(Object.entries(item).map(([k, v]) => [k, blank(v)]))
            : item,
        )
      : list;
  return { blank, items };
}

/**
 * A rule from a file with its text readable. Text saved under another key is
 * left empty and `lost` is set: such a rule must not run (it would rename
 * payees to ciphertext), only be there to be filled in again.
 */
function openRule(dek: Buffer, row: Row, unreadable: Unreadable): { rule: Row; lost: boolean } {
  const before = unreadable.texts;
  const { blank, items } = blankers(unreadable);
  const opened = decryptRuleFields(dek, row as RuleCryptoFields) as Row;
  const conditions = opened.conditions as Row | null | undefined;
  const rule: Row = {
    ...opened,
    // The name column can't be empty.
    name: blank(opened.name) || "Rule",
    conditions: conditions && typeof conditions === "object" ? { ...conditions, all: items(conditions.all) } : conditions,
    actions: items(opened.actions),
  };
  return { rule, lost: unreadable.texts > before };
}

/**
 * A rule from a file, renumbered and encrypted for this account. Accounts,
 * categories and holdings get new ids in a restore, and an old id may belong to
 * someone else. An id the file doesn't explain becomes 0 ("not chosen" in the
 * rule editor) and the rule is switched off: dropping the condition instead
 * would make the rule match more than it used to.
 */
export function fromPortableRule(dek: Buffer, row: Row, maps: RestoreIdMaps, unreadable: Unreadable): Row {
  const { rule, lost } = openRule(dek, row, unreadable);
  let missing = lost;
  const renumber = (item: unknown): unknown => {
    if (item == null || typeof item !== "object") return item;
    const out: Row = { ...(item as Row) };
    for (const [key, map] of Object.entries(RULE_ID_KEYS)) {
      if (out[key] == null) continue;
      const mapped = maps[map].get(Number(out[key]));
      if (mapped == null) missing = true;
      out[key] = mapped ?? 0;
    }
    return out;
  };
  const conditions = rule.conditions as { all?: unknown } | null | undefined;
  const out: Row = {
    ...rule,
    ...(Array.isArray(conditions?.all) ? { conditions: { ...conditions, all: conditions.all.map(renumber) } } : {}),
    ...(Array.isArray(rule.actions) ? { actions: rule.actions.map(renumber) } : {}),
  };
  if (missing) out.isActive = false;
  return encryptRuleFields(dek, out as RuleCryptoFields) as Row;
}

/** The same for an email import rule. */
function openEmailRule(dek: Buffer, row: Row, unreadable: Unreadable): { rule: Row; lost: boolean } {
  const before = unreadable.texts;
  const { blank, items } = blankers(unreadable);
  const opened = decryptEmailRuleFields(dek, row as EmailRuleCryptoFields) as Row;
  const conditions = opened.conditions as Row | null | undefined;
  const rule: Row = {
    ...opened,
    name: blank(opened.name) || "Rule",
    matchValue: blank(opened.matchValue),
    payeeOverride: blank(opened.payeeOverride) || null,
    conditions: conditions && typeof conditions === "object" ? { ...conditions, all: items(conditions.all) } : conditions,
  };
  return { rule, lost: unreadable.texts > before };
}

/** An email rule from a file, renumbered and encrypted for this account; null
 *  when the account it records into is gone. One that lost its text, category
 *  or transfer account is switched off. */
export function fromPortableEmailRule(dek: Buffer, row: Row, maps: RestoreIdMaps, unreadable: Unreadable): Row | null {
  const accountId = maps.accounts.get(Number(row.accountId));
  if (accountId == null) return null;
  const { rule, lost } = openEmailRule(dek, row, unreadable);
  const categoryId = rule.categoryId == null ? null : maps.categories.get(Number(rule.categoryId)) ?? null;
  const transferDestAccountId =
    rule.transferDestAccountId == null ? null : maps.accounts.get(Number(rule.transferDestAccountId)) ?? null;
  const missing =
    lost ||
    (rule.categoryId != null && categoryId == null) ||
    (rule.transferDestAccountId != null && transferDestAccountId == null);
  const out: Row = { ...rule, accountId, categoryId, transferDestAccountId, ...(missing ? { isActive: false } : {}) };
  return encryptEmailRuleFields(dek, out as EmailRuleCryptoFields) as Row;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** JSON in, JSON out; null when it isn't the JSON we expected. */
function mapJson(value: string, fn: (parsed: unknown) => unknown): string | null {
  try {
    return JSON.stringify(fn(JSON.parse(value)));
  } catch {
    return null;
  }
}

/** `attr:<id>`: what a report is grouped by, or a budget is built on. */
function mapAttributeKey(key: unknown, maps: RestoreIdMaps): unknown {
  const m = typeof key === "string" ? /^attr:(\d+)$/.exec(key) : null;
  return m ? `attr:${mapId(maps.attributes, m[1])}` : key;
}

/** Column filters of the Transactions table: two columns hold ids. */
function mapColumnFilters(filters: unknown, maps: RestoreIdMaps): unknown {
  if (!Array.isArray(filters)) return filters;
  return filters.map((f) => {
    const filter = (f ?? {}) as Row;
    const map = filter.columnId === "category" ? maps.categories : filter.columnId === "account" ? maps.accounts : null;
    if (!map || !Array.isArray(filter.values)) return f;
    return { ...filter, values: filter.values.map((v) => mapIdText(v, map)) };
  });
}

/** An id kept as text. Words ("none", "") stay as they are. */
const mapIdText = (v: unknown, map: Map<number, number>): unknown =>
  typeof v === "string" && /^\d+$/.test(v) ? String(mapId(map, v)) : v;

/** A saved report's or Transactions view's settings (`saved-views/config.ts`). */
export function renumberViewConfig(config: unknown, maps: RestoreIdMaps): unknown {
  if (config == null || typeof config !== "object") return config;
  const out: Row = { ...(config as Row) };
  if ("groupBy" in out) out.groupBy = mapAttributeKey(out.groupBy, maps);
  if (Array.isArray(out.accountIds)) out.accountIds = out.accountIds.map((id) => mapId(maps.accounts, id));
  if ("accountId" in out) out.accountId = mapIdText(out.accountId, maps.accounts);
  if ("categoryId" in out) out.categoryId = mapIdText(out.categoryId, maps.categories);
  if ("colFilters" in out) out.colFilters = mapColumnFilters(out.colFilters, maps);
  return out;
}

/** The budget line keys that hold an id (`budgets/lines.ts`, `budgets/month.ts`,
 *  `forecast/inputs.ts`). `g:<group>` names a group and needs nothing. */
const LINE_KEY_IDS: Record<string, "categories" | "attributeValues" | "accounts"> = {
  c: "categories",
  v: "attributeValues",
  n: "attributeValues",
  debt: "accounts",
};

function mapLineKey(key: unknown, maps: RestoreIdMaps): unknown {
  const m = typeof key === "string" ? /^(c|v|n|debt):(\d+)$/.exec(key) : null;
  // `debt:0` is the event editor's "no loan picked".
  return m && m[2] !== "0" ? `${m[1]}:${mapId(maps[LINE_KEY_IDS[m[1]]], m[2])}` : key;
}

const LINE_KEY_FIELDS = new Set(["key", "ref", "loanKey"]);
const LINE_KEY_LISTS = new Set(["lineKeys", "stopLineKeys", "stopIncomeLineKeys"]);

/**
 * A scenario's settings or a snapshot's result with its budget lines, loans and
 * accounts renumbered. Only the fields that hold them are touched: a label the
 * user typed may look like a key.
 */
export function renumberForecast(value: unknown, maps: RestoreIdMaps): unknown {
  if (Array.isArray(value)) return value.map((v) => renumberForecast(v, maps));
  if (value == null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (LINE_KEY_FIELDS.has(k)) return [k, mapLineKey(v, maps)];
      if (LINE_KEY_LISTS.has(k) && Array.isArray(v)) return [k, v.map((key) => mapLineKey(key, maps))];
      if (k === "accountId") return [k, v == null ? v : maps.accounts.get(Number(v)) ?? null];
      return [k, renumberForecast(v, maps)];
    }),
  );
}

/** A stored scenario: its settings, and the scenario a variant is based on. */
export function renumberScenarioDoc(doc: unknown, maps: RestoreIdMaps): unknown {
  const out = renumberForecast(doc, maps) as Row | null;
  const parent = (out?.parent ?? null) as Row | null;
  if (!out || parent?.type !== "scenario") return out;
  const id = maps.scenarios.get(Number(parent.id));
  return { ...out, parent: id == null ? { type: "builtin" } : { type: "scenario", id } };
}

function mapDropdownList(value: unknown, kind: string, fn: (entry: unknown) => unknown): unknown {
  const order = value as { lists?: Row } | null;
  const list = order?.lists?.[kind];
  return Array.isArray(list) ? { ...order, lists: { ...order?.lists, [kind]: list.flatMap((e) => fn(e) ?? []) } } : value;
}

/** Settings that point at rows by id: useless, or worse, once those rows are
 *  replaced, so an account's own one is renumbered too. */
export function settingHoldsIds(key: string): boolean {
  return (
    ["budget_structure", "reconcile_hidden_accounts", "tx_table_filters", "dropdown_order"].includes(key) ||
    key.startsWith("auto_sweep_cursor:") ||
    /^connector:[^:]+:mapping$/.test(key)
  );
}

/**
 * A setting from a file as this account should store it, or null to leave the
 * account's own value alone: keys to the account, bank credentials saved under
 * another key, and settings tied to rows the file doesn't hold.
 * `categoryLookups` gives a restored category's lookup under this account's key.
 */
export function fromPortableSetting(
  dek: Buffer,
  key: string,
  value: string,
  maps: RestoreIdMaps,
  categoryLookups: Map<number, string> = new Map(),
): string | null {
  if (CREDENTIAL_SETTINGS.has(key)) return null;
  if (readWith(dek, value) === undefined) return null;
  // Keyed by an old account id; the sweep starts over without it.
  if (key.startsWith("auto_sweep_cursor:")) return null;
  if (key === "budget_structure") {
    const mapped = String(mapAttributeKey(value, maps));
    return mapped === `attr:${MISSING_ID}` ? null : mapped;
  }
  if (key === "tx_table_filters") {
    return mapJson(value, (blob) => ({ ...(blob as Row), filters: mapColumnFilters((blob as Row | null)?.filters, maps) }));
  }
  if (key === "dropdown_order") {
    return mapJson(value, (v) => {
      let out = mapDropdownList(v, "account", (id) => maps.accounts.get(Number(id)));
      out = mapDropdownList(out, "holding", (id) => maps.holdings.get(Number(id)));
      return mapDropdownList(out, "category", (entry) => {
        const m = typeof entry === "string" ? /^id:(\d+)$/.exec(entry) : null;
        return m ? categoryLookups.get(maps.categories.get(Number(m[1])) ?? -1) : entry;
      });
    });
  }
  if (key === "reconcile_hidden_accounts") {
    return mapJson(value, (ids) =>
      (Array.isArray(ids) ? ids : []).flatMap((id) => maps.accounts.get(Number(id)) ?? []),
    );
  }
  if (/^connector:[^:]+:mapping$/.test(key)) {
    return mapJson(value, (parsed) => {
      const m = (parsed ?? {}) as Row;
      const category = (id: unknown) => (id == null ? null : maps.categories.get(Number(id)) ?? null);
      const entries = (o: unknown) => Object.entries((o ?? {}) as Row);
      return {
        ...m,
        // An unmapped bank account is simply asked about again on the next sync.
        accountMap: Object.fromEntries(
          entries(m.accountMap).flatMap(([ext, id]) => {
            const mapped = maps.accounts.get(Number(id));
            return mapped == null ? [] : [[ext, mapped]];
          }),
        ),
        categoryMap: Object.fromEntries(entries(m.categoryMap).map(([ext, id]) => [ext, category(id)])),
        transferCategoryId: category(m.transferCategoryId),
        openingBalanceCategoryId: category(m.openingBalanceCategoryId),
      };
    });
  }
  return value;
}
