/**
 * Payees & tags cleanup on the phone (More → Payees & tags): types and
 * wording for the web's Settings → Payees & tags, over the same routes
 * (GET/POST /api/payees/manage, GET/POST /api/transactions/tags/manage).
 *
 * Merge, rename and move-to-note change the text on TRANSACTIONS only; what
 * the bank sent (bank statement rows) is never changed. Keep the wording in
 * step with pf-app/src/app/(app)/settings/payees-tags/page.tsx. Text comes
 * from the catalog (`namesCleanupLib.*`) at call time.
 */
import { tr } from "../i18n";
import { formatNumberLocale } from "../i18n/format";

export type NameKind = "payees" | "tags";

export interface NameUsage {
  /** Payees: the server's lookup key. Tags: the tag itself. */
  key: string;
  name: string;
  count: number;
  lastDate: string | null;
  /** Payees only: other spellings of the same payee. */
  variants?: string[];
  /** Payees only: the suggestion-list row, or null when not suggested. */
  suggestionId?: number | null;
}

export interface NameList {
  items: NameUsage[];
  /** Likely-duplicate groups, as keys, most used name first. */
  groups: string[][];
  locked: boolean;
}

/**
 * Values for a count shown in a sentence: `count` picks the plural form and
 * `n` is the figure as shown (grouped like "1,234" in English, as before).
 */
export function countValues(count: number): { count: number; n: string } {
  return { count, n: formatNumberLocale(count, {}, (x) => x.toLocaleString()) };
}

/** Transactions a change of these names touches. */
export function affectedCount(items: readonly NameUsage[]): number {
  return items.reduce((n, i) => n + i.count, 0);
}

/** Group keys → their entries, dropping keys the list no longer has. */
export function resolveGroups(list: NameList): NameUsage[][] {
  const byKey = new Map(list.items.map((i) => [i.key, i]));
  return list.groups
    .map((g) => g.map((k) => byKey.get(k)).filter((x): x is NameUsage => !!x))
    .filter((g) => g.length > 1);
}

/** Names whose text contains the search (case-insensitive). */
export function filterNames(items: readonly NameUsage[], query: string): NameUsage[] {
  const q = query.trim().toLowerCase();
  return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : [...items];
}

/** The success line after a merge or rename. */
export function mergedMessage(updated: number, target: string, rulesAdded = 0): string {
  const rules = rulesAdded ? ` ${tr("namesCleanupLib.rulesAdded", countValues(rulesAdded))}` : "";
  return `${tr("namesCleanupLib.updated", { ...countValues(updated), target })}${rules}`;
}

/** A tag name the server accepts. */
export function tagNameError(name: string): string | null {
  const t = name.trim();
  if (!t) return tr("namesCleanupLib.tagNameMissing");
  if (t.includes(",")) return tr("namesCleanupLib.tagNameComma");
  if (t.length > 100) return tr("namesCleanupLib.tagNameTooLong", { max: 100 });
  return null;
}
