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
 * Import rules keep theirs inside JSONB, handled by `rules/crypto.ts`.
 *
 * Files written before this (2027-01) carry the stored `nameCt` instead. They
 * restore fully under the same key; under another key those values are lost,
 * which the restore preview reports (`Unreadable`).
 *
 * The id remapping for the two places a link hides inside JSON (rules and
 * settings) is here too, so the restore route stays a list of inserts.
 */

import { encryptField, decryptField, isEncrypted, tryDecryptField } from "@/lib/crypto/envelope";
import { NAMED_ENCRYPTED_FIELDS, buildNameFields } from "@/lib/crypto/encrypted-columns";
import { USER_ENCRYPTED_COLUMNS } from "@/lib/crypto/user-encrypted-registry";
import { decryptRuleFields, encryptRuleFields, type RuleCryptoFields } from "@/lib/rules/crypto";

type Row = Record<string, unknown>;

/** Values a file holds that this account's key cannot open. */
export interface Unreadable {
  names: number;
  texts: number;
}

type NamedSpec = Record<string, { ct: string; lookup: string }>;

/** Backup section → its physical table, and what an unreadable name becomes. */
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
} as const;

export type PortableSection = keyof typeof SECTIONS;
export const PORTABLE_SECTIONS = Object.keys(SECTIONS) as PortableSection[];

function namedSpec(section: PortableSection): NamedSpec {
  return (NAMED_ENCRYPTED_FIELDS as Record<string, NamedSpec>)[section] ?? {};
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
  return out;
}

export function toPortableRule(dek: Buffer | null, row: Row): Row {
  return decryptRuleFields(dek, row as RuleCryptoFields) as Row;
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
        plain = plainKey === "name" ? `${SECTIONS[section].label} ${String(row.id ?? "")}`.trim() : null;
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
    const texts = portableTextFields(section);
    for (const row of rows as Row[]) {
      for (const [plainKey, { ct }] of named) if (!row[plainKey]) count(row[ct], "names");
      for (const f of texts) count(row[f], "texts");
    }
  }
  if (Array.isArray(data.transactionRules)) {
    for (const row of data.transactionRules as Row[]) openRule(dek, row, unreadable);
  }
  return unreadable;
}

// ─── Links inside JSON ──────────────────────────────────────────────────────

export interface RestoreIdMaps {
  accounts: Map<number, number>;
  categories: Map<number, number>;
  holdings: Map<number, number>;
}

/** Which map renumbers each id key a rule condition or action can carry. */
const RULE_ID_KEYS: Record<string, keyof RestoreIdMaps> = {
  accountId: "accounts",
  destAccountId: "accounts",
  investmentAccountId: "accounts",
  counterpartyAccountId: "accounts",
  categoryId: "categories",
  holdingId: "holdings",
};

/**
 * A rule from a file with its text readable. Text saved under another key is
 * left empty and `lost` is set: such a rule must not run (it would rename
 * payees to ciphertext), only be there to be filled in again.
 */
function openRule(dek: Buffer, row: Row, unreadable: Unreadable): { rule: Row; lost: boolean } {
  const before = unreadable.texts;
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

/** JSON in, JSON out; null when it isn't the JSON we expected. */
function mapJson(value: string, fn: (parsed: unknown) => unknown): string | null {
  try {
    return JSON.stringify(fn(JSON.parse(value)));
  } catch {
    return null;
  }
}

/**
 * A setting from a file as this account should store it, or null to leave the
 * account's own value alone: bank credentials saved under another key, and
 * settings tied to rows the file doesn't hold.
 */
export function fromPortableSetting(
  dek: Buffer,
  key: string,
  value: string,
  maps: RestoreIdMaps,
): string | null {
  if (readWith(dek, value) === undefined) return null;
  // Keyed by an old account id; the sweep starts over without it.
  if (key.startsWith("auto_sweep_cursor:")) return null;
  // Attributes aren't in the file, so their id only means something here.
  if (key === "budget_structure" && value.includes("attr:")) return null;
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
