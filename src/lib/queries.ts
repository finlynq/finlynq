import { db, schema, getDialect } from "@/db";
import { eq, and, gte, lte, desc, sql, asc, inArray, isNotNull, isNull, notInArray, or } from "drizzle-orm";
import type { SQL, AnyColumn } from "drizzle-orm";
import { AMOUNT_MATCH_TOLERANCE } from "@/lib/transactions/amount-match";
import { requireHoldingForInvestmentAccount } from "@/lib/investment-account";
import type { TransactionSource } from "@/lib/tx-source";
import type { SortableColumnId } from "@/lib/transactions/columns";
import { computeReportingFields } from "@/lib/fx/reporting-amount";
import { getDisplayCurrency } from "@/lib/fx-service";
import { newRowConditions, type ReviewState } from "@/lib/transactions/review-store";

const { accounts, categories, transactions, portfolioHoldings, securities, budgets, budgetTemplates } = schema;
/** Category-level money flows: split rows count under their own category (see schema-pg TRANSACTION_CATEGORY_FLOWS_SELECT). */
const flows = schema.transactionCategoryFlows;

/** Dialect-safe month extraction: strftime for SQLite, to_char for PG */
function monthExpr(dateCol: AnyColumn): SQL<string> {
  return getDialect() === "postgres"
    ? sql<string>`to_char(${dateCol}::date, 'YYYY-MM')`
    : sql<string>`strftime('%Y-%m', ${dateCol})`;
}

// Accounts
//
// Stream D Phase 4 (2026-05-03): plaintext `name`/`alias` columns dropped.
// ORDER BY drops the name leg — sort by (type, group) only here; the route
// handler sorts the remaining slice in memory after decrypting `name_ct`.
export async function getAccounts(userId: string, opts?: { includeArchived?: boolean }) {
  const conditions = [eq(accounts.userId, userId)];
  if (!opts?.includeArchived) conditions.push(eq(accounts.archived, false));
  return db.select().from(accounts).where(and(...conditions)).orderBy(accounts.type, accounts.group).all();
}

export async function getAccountById(id: number, userId: string) {
  return db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId))).get();
}

/** CRUD write payload. Stream D Phase 4 (2026-05-03) dropped plaintext
 * `name`/`alias` columns — callers MUST set the encrypted columns
 * (`nameCt`/`nameLookup`/`aliasCt`/`aliasLookup`) via {@link buildNameFields}
 * with a DEK. Without a DEK, the row is created with NULL ct/lookup and
 * is effectively unreadable. */
type AccountWrite = {
  type: string;
  group: string;
  currency: string;
  note?: string;
  isInvestment?: boolean;
  creditLimit?: number | null;
  paymentDueDay?: number | null;
  nameCt?: string | null;
  nameLookup?: string | null;
  aliasCt?: string | null;
  aliasLookup?: string | null;
};

/**
 * Issue #233 — liability accounts that come in with a blank `group` are
 * silently surfaced as `groupName: ""` in `get_cash_flow_forecast`'s
 * `accountsExcluded` partition (the coalesce treats "" as truthy). Default
 * `type='L'` rows whose `group` is missing/blank/whitespace-only to
 * `"Liability"`. Asset accounts keep current behavior — empty group is a
 * meaningful "uncategorized" state for assets.
 */
export function resolveDefaultGroup(
  type: string,
  group: string | null | undefined,
): string {
  const trimmed = (group ?? "").trim();
  if (trimmed) return trimmed;
  return type === "L" ? "Liability" : "";
}

export async function createAccount(userId: string, data: AccountWrite) {
  const normalized: AccountWrite = {
    ...data,
    group: resolveDefaultGroup(data.type, data.group),
  };
  return db.insert(accounts).values({ ...normalized, userId }).returning().get();
}

export async function updateAccount(
  id: number,
  userId: string,
  data: Partial<AccountWrite & { archived: boolean; isInvestment: boolean; emergencyFund: boolean | null }>,
) {
  // Apply the same default when the caller supplies `group` explicitly. We
  // only touch it when `group` is in the payload — leaving an unset group
  // untouched is correct semantics for partial updates.
  let normalized = data;
  if (Object.prototype.hasOwnProperty.call(data, "group")) {
    // We need the row's `type` to know whether the liability default applies
    // when the caller didn't also supply `type`. Read once from the existing
    // row.
    const existingType =
      data.type ?? (await getAccountById(id, userId))?.type ?? "A";
    normalized = { ...data, group: resolveDefaultGroup(existingType, data.group) };
  }
  return db.update(accounts).set(normalized).where(and(eq(accounts.id, id), eq(accounts.userId, userId))).returning().get();
}

export async function deleteAccount(id: number, userId: string) {
  return db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
}

// Categories
//
// Stream D Phase 4 (2026-05-03): plaintext `name` column dropped. ORDER BY
// drops the name leg — route handler sorts remaining slice after decrypt.
export async function getCategories(userId: string) {
  return db.select().from(categories).where(eq(categories.userId, userId)).orderBy(categories.type, categories.group).all();
}

export async function getCategoryById(id: number, userId: string) {
  return db.select().from(categories).where(and(eq(categories.id, id), eq(categories.userId, userId))).get();
}

type CategoryWrite = {
  type: string;
  group: string;
  note?: string;
  // Stream D Phase 4 — caller supplies encrypted name fields via
  // buildNameFields() with a DEK.
  nameCt?: string | null;
  nameLookup?: string | null;
};

export async function createCategory(userId: string, data: CategoryWrite) {
  return db.insert(categories).values({ ...data, userId }).returning().get();
}

export async function updateCategory(id: number, userId: string, data: Partial<CategoryWrite>) {
  return db.update(categories).set(data).where(and(eq(categories.id, id), eq(categories.userId, userId))).returning().get();
}

export async function deleteCategory(id: number, userId: string) {
  return db.delete(categories).where(and(eq(categories.id, id), eq(categories.userId, userId)));
}

export async function getTransactionCountByCategory(categoryId: number, userId: string): Promise<number> {
  const result = await db.select({ count: sql<number>`count(*)` }).from(transactions).where(and(eq(transactions.categoryId, categoryId), eq(transactions.userId, userId))).get();
  return result?.count ?? 0;
}

// Transactions
//
// Issue #59 — `sort` is whitelisted at the lib boundary so the route handler
// can't accidentally interpolate user input into SQL. The map below is the
// SOLE authority for which Drizzle column expression backs each sortable id;
// extending requires extending `SortableColumnId` in
// `@/lib/transactions/columns` first. Encrypted name columns are NOT in the
// list — sorting on them post-Phase-3 returns NULL-clustered rows.
export type TxSortFilter = {
  // FINLYNQ-177 — single-transaction id deep link. Applied as an owner-scoped
  // `WHERE transactions.id = ?` (alongside the always-present
  // `eq(transactions.userId, userId)`), so `?id=<another user's id>` and
  // `?id=<nonexistent>` both return zero rows — never the full list.
  id?: number;
  // The page of rows the encrypted-text filters matched
  // (transactions/search-scan.ts). Owner-scoped like `id`; an EMPTY array
  // matches nothing.
  ids?: number[];
  startDate?: string;
  endDate?: string;
  // Audit-trio range filters (issue #59). All ISO timestamps; gte/lte
  // pushed straight into SQL via the (user_id, *_at DESC) composite index.
  createdAtFrom?: string;
  createdAtTo?: string;
  updatedAtFrom?: string;
  updatedAtTo?: string;
  accountId?: number;
  categoryId?: number;
  portfolioHoldingId?: number;
  // Multi-id pushdown so the per-column enum filter UI can write
  // (account in [...]) / (category in [...]) without firing one query
  // per chip.
  accountIds?: number[];
  categoryIds?: number[];
  // GH #454 — "(Blank)" in the category filters: rows with no category.
  // `categoryNone` is the top-bar picker (only uncategorized rows);
  // `categoryIdsIncludeNone` adds them to the Category column's id list.
  categoryNone?: boolean;
  categoryIdsIncludeNone?: boolean;
  // GH #441 — "is not": hide these categories and show everything else.
  // Rows with no category stay unless `excludeCategoryNone` is also set.
  excludeCategoryIds?: number[];
  excludeCategoryNone?: boolean;
  // Ticker (portfolio symbol) substring filter, resolved to holding ids at
  // the route boundary. Symbols are Stream-D encrypted so SQL can't LIKE on
  // them; the route decrypts the user's (small) holdings/securities symbol set,
  // substring-matches the needle, and pushes the matching `portfolio_holding_id`
  // set down here. This keeps the ticker filter SQL-side (scales to any ledger
  // size) instead of a decrypt-and-match pass over every row. An EMPTY
  // array means "the needle matched no holding" → match nothing.
  portfolioHoldingIds?: number[];
  // Numeric range pushdown for amount / quantity columns. Both are signed
  // doubles; passing min and max simulates BETWEEN. Equality uses both
  // bounds set to the same value.
  amountMin?: number;
  amountMax?: number;
  amountEq?: number;
  quantityMin?: number;
  quantityMax?: number;
  quantityEq?: number;
  // Source filter (small-cardinality enum). Multi-select.
  sources?: TransactionSource[];
  // GH #474 — the "New" review list: only rows that are still new for the
  // user's review settings (src/lib/transactions/review-inbox.ts).
  reviewNew?: ReviewState;
  search?: string;
  // Sort whitelist — see SORTABLE_COLUMN_IDS in
  // `@/lib/transactions/columns`. Default = `date DESC`.
  sortColumnId?: SortableColumnId;
  sortDirection?: "asc" | "desc";
  limit?: number;
  offset?: number;
};

/**
 * A transaction is "in" a category when its own category matches OR one of
 * its split rows does. Before this, filtering Transactions by a category a
 * split row used never showed that transaction, while Reports (which read
 * `transaction_category_flows`) did count the split.
 */
function inCategoriesOrSplits(ids: number[]): SQL {
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  return or(
    inArray(transactions.categoryId, ids),
    sql`EXISTS (SELECT 1 FROM transaction_splits ts WHERE ts.transaction_id = ${transactions.id} AND ts.category_id IN (${list}))`,
  ) as SQL;
}

function buildTxFilterConditions(userId: string, filters?: TxSortFilter) {
  const conditions = [eq(transactions.userId, userId)];
  // FINLYNQ-177 — single-tx id pushdown. Combined with the user_id predicate
  // above, so another user's id (or a nonexistent one) yields zero rows.
  if (filters?.id != null) conditions.push(eq(transactions.id, filters.id));
  if (filters?.ids) {
    conditions.push(filters.ids.length === 0 ? sql`1 = 0` : inArray(transactions.id, filters.ids));
  }
  if (filters?.startDate) conditions.push(gte(transactions.date, filters.startDate));
  if (filters?.endDate) conditions.push(lte(transactions.date, filters.endDate));
  if (filters?.createdAtFrom) {
    conditions.push(gte(transactions.createdAt, new Date(filters.createdAtFrom)));
  }
  if (filters?.createdAtTo) {
    conditions.push(lte(transactions.createdAt, new Date(filters.createdAtTo)));
  }
  if (filters?.updatedAtFrom) {
    conditions.push(gte(transactions.updatedAt, new Date(filters.updatedAtFrom)));
  }
  if (filters?.updatedAtTo) {
    conditions.push(lte(transactions.updatedAt, new Date(filters.updatedAtTo)));
  }
  if (filters?.accountId) conditions.push(eq(transactions.accountId, filters.accountId));
  if (filters?.categoryId) conditions.push(inCategoriesOrSplits([filters.categoryId]));
  if (filters?.portfolioHoldingId) conditions.push(eq(transactions.portfolioHoldingId, filters.portfolioHoldingId));
  if (filters?.accountIds && filters.accountIds.length > 0) {
    conditions.push(inArray(transactions.accountId, filters.accountIds));
  }
  if (filters?.categoryNone) conditions.push(isNull(transactions.categoryId));
  {
    const ids = filters?.categoryIds ?? [];
    if (filters?.categoryIdsIncludeNone) {
      conditions.push(
        ids.length > 0
          ? (or(inCategoriesOrSplits(ids), isNull(transactions.categoryId)) as SQL)
          : isNull(transactions.categoryId),
      );
    } else if (ids.length > 0) {
      conditions.push(inCategoriesOrSplits(ids));
    }
  }
  {
    // GH #441. `NOT IN` alone would drop uncategorized rows (NULL NOT IN is
    // NULL), so they are kept explicitly unless "(Blank)" is excluded too.
    const excluded = filters?.excludeCategoryIds ?? [];
    if (filters?.excludeCategoryNone) conditions.push(isNotNull(transactions.categoryId));
    if (excluded.length > 0) {
      conditions.push(
        filters?.excludeCategoryNone
          ? notInArray(transactions.categoryId, excluded)
          : (or(isNull(transactions.categoryId), notInArray(transactions.categoryId, excluded)) as SQL),
      );
    }
  }
  // Ticker filter resolved to holding ids (see TxSortFilter doc). An empty
  // array is a real "no holding matched the ticker" signal — match nothing
  // rather than dropping the filter and rendering the full list.
  if (filters?.portfolioHoldingIds) {
    if (filters.portfolioHoldingIds.length === 0) {
      conditions.push(sql`1 = 0`);
    } else {
      conditions.push(inArray(transactions.portfolioHoldingId, filters.portfolioHoldingIds));
    }
  }
  if (filters?.amountEq != null) {
    // GH #524: "= 42.50" finds +42.50 and -42.50 (a negative value keeps its
    // sign), within half a cent (double precision), on the account amount or
    // the entered amount the column shows. Same rule as amountMatches().
    const x = filters.amountEq;
    const tol = AMOUNT_MATCH_TOLERANCE;
    const near = (col: AnyColumn) =>
      x < 0 ? sql`abs(${col} - ${x}) < ${tol}` : sql`abs(abs(${col}) - ${x}) < ${tol}`;
    conditions.push(or(near(transactions.amount), near(transactions.enteredAmount))!);
  } else {
    if (filters?.amountMin != null) conditions.push(gte(transactions.amount, filters.amountMin));
    if (filters?.amountMax != null) conditions.push(lte(transactions.amount, filters.amountMax));
  }
  if (filters?.quantityEq != null) {
    conditions.push(eq(transactions.quantity, filters.quantityEq));
  } else {
    if (filters?.quantityMin != null) conditions.push(gte(transactions.quantity, filters.quantityMin));
    if (filters?.quantityMax != null) conditions.push(lte(transactions.quantity, filters.quantityMax));
  }
  if (filters?.sources && filters.sources.length > 0) {
    conditions.push(inArray(transactions.source, filters.sources));
  }
  if (filters?.reviewNew) conditions.push(...newRowConditions(filters.reviewNew));
  if (filters?.search) {
    conditions.push(
      sql`(${transactions.payee} LIKE ${'%' + filters.search + '%'} OR ${transactions.note} LIKE ${'%' + filters.search + '%'} OR ${transactions.tags} LIKE ${'%' + filters.search + '%'})`
    );
  }
  return conditions;
}

/** Map sortable column id → Drizzle column expression. Hard-coded so user
 * input never touches an `ORDER BY` clause directly. Returned as the
 * generic AnyColumn shape Drizzle's `asc`/`desc` accept. */
function txSortExpr(id: SortableColumnId): AnyColumn {
  switch (id) {
    case "date":
      return transactions.date;
    case "amount":
      return transactions.amount;
    case "quantity":
      return transactions.quantity;
    case "createdAt":
      return transactions.createdAt;
    case "updatedAt":
      return transactions.updatedAt;
    case "source":
      return transactions.source;
    case "accountType":
      return accounts.type;
  }
}

/** Default = `date DESC`. `transactions.id DESC` is a stable tiebreaker so
 * paginated results don't shuffle when many rows share the same value
 * (especially common when sorting by `source` or `accountType`). The
 * `accountType` sort needs `accounts` joined. */
function txOrderClauses(filters?: TxSortFilter) {
  const direction = filters?.sortDirection === "asc" ? asc : desc;
  const sortCol = filters?.sortColumnId ? txSortExpr(filters.sortColumnId) : transactions.date;
  return [direction(sortCol), desc(transactions.id)];
}

export async function getTransactions(userId: string, filters?: TxSortFilter) {
  const conditions = buildTxFilterConditions(userId, filters);
  const orderClauses = txOrderClauses(filters);

  const query = db
    .select({
      id: transactions.id,
      date: transactions.date,
      accountId: transactions.accountId,
      // Stream D Phase 4 (2026-05-03) — plaintext `accounts.name` /
      // `categories.name` / `portfolio_holdings.name` /
      // `portfolio_holdings.symbol` / `accounts.alias` columns dropped. Only
      // the ciphertext is selected here; the route handler decrypts with
      // the session DEK before serializing.
      accountNameCt: accounts.nameCt,
      accountAliasCt: accounts.aliasCt,
      accountType: accounts.type,
      categoryId: transactions.categoryId,
      categoryNameCt: categories.nameCt,
      categoryType: categories.type,
      currency: transactions.currency,
      amount: transactions.amount,
      // Phase 2 of the currency rework — surface entered-side fields so the
      // tx list shows what the user actually typed. normalizeTxRow() in
      // queries.ts handles the soft-fallback for un-backfilled rows.
      enteredCurrency: transactions.enteredCurrency,
      enteredAmount: transactions.enteredAmount,
      enteredFxRate: transactions.enteredFxRate,
      quantity: transactions.quantity,
      // Portfolio holding name comes off the JOINed portfolio_holdings row.
      // Phase 5 + 6 (2026-04-29) retired the legacy text column on
      // transactions; the FK is now the sole source of truth.
      portfolioHoldingId: transactions.portfolioHoldingId,
      portfolioHoldingNameCt: portfolioHoldings.nameCt,
      portfolioHoldingSymbolCt: portfolioHoldings.symbolCt,
      // Securities master read-flip: the centralized identity for this holding.
      // The route prefers these over the per-position name/symbol when the flag
      // is on, so a renamed security (e.g. a cash sleeve "Cash USD") shows in
      // the ledger instead of the stale position name.
      securityNameCt: securities.nameCt,
      securitySymbolCt: securities.symbolCt,
      note: transactions.note,
      payee: transactions.payee,
      tags: transactions.tags,
      // GH #450: shown read-only in the edit dialog.
      externalId: transactions.externalId,
      // GH #464: the bank's merchant category code, read-only in the dialog.
      merchantCategoryCode: transactions.merchantCategoryCode,
      linkId: transactions.linkId,
      // Audit-trio (issue #28). Surface for the edit dialog footer + the
      // future "recently modified" sort. Pre-migration rows backfill to
      // NOW()/'manual' — see migrate-tx-audit-fields.sql.
      createdAt: transactions.createdAt,
      updatedAt: transactions.updatedAt,
      source: transactions.source,
      // Phase 2 portfolio-ops refactor (2026-05-25) — surface kind +
      // tradeLinkId so the transactions UI can:
      //   - route the Edit button on portfolio rows to /portfolio/new
      //   - mark paired cash legs as such in the ledger
      //   - show "cascade delete will also remove sibling X" in the confirm
      kind: transactions.kind,
      tradeLinkId: transactions.tradeLinkId,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(portfolioHoldings, eq(transactions.portfolioHoldingId, portfolioHoldings.id))
    .leftJoin(securities, eq(portfolioHoldings.securityId, securities.id))
    .where(and(...conditions))
    .orderBy(...orderClauses)
    .limit(filters?.limit ?? 100)
    .offset(filters?.offset ?? 0);

  return query.all();
}

/**
 * EVERY row the SQL filters allow (limit/offset ignored), in list order, with
 * only what the encrypted-text filters read: payee / note / tags ciphertext
 * plus the account and holding ids. Feeds the whole-history search in
 * transactions/search-scan.ts, which then fetches full rows for one page.
 */
export async function getTransactionSearchRows(userId: string, filters?: TxSortFilter) {
  const conditions = buildTxFilterConditions(userId, filters);
  return db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      portfolioHoldingId: transactions.portfolioHoldingId,
      payee: transactions.payee,
      note: transactions.note,
      tags: transactions.tags,
      amount: transactions.amount,
      enteredAmount: transactions.enteredAmount,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(...conditions))
    .orderBy(...txOrderClauses(filters))
    .all();
}

export async function getTransactionCount(userId: string, filters?: TxSortFilter): Promise<number> {
  const conditions = buildTxFilterConditions(userId, filters);

  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(transactions)
    .where(and(...conditions))
    .get();

  return result?.count ?? 0;
}

/**
 * Id + date of EVERY transaction the list filters allow on the given days
 * (limit / offset / sort ignored). The Transactions "By day" view
 * (transactions/day-totals.ts) totals whole days from these, so a day whose
 * rows run onto the next page still shows its full total.
 */
export async function getTransactionIdsOnDates(
  userId: string,
  filters: TxSortFilter | undefined,
  dates: string[],
): Promise<Array<{ id: number; date: string }>> {
  if (dates.length === 0) return [];
  const conditions = buildTxFilterConditions(userId, filters);
  conditions.push(inArray(transactions.date, dates));
  return db
    .select({ id: transactions.id, date: transactions.date })
    .from(transactions)
    .where(and(...conditions))
    .all();
}

export async function createTransaction(userId: string, data: {
  date: string;
  accountId: number;
  // Nullable: MCP `record_transaction` / `bulk_record_transactions` write
  // uncategorized rows (`category_id = NULL`) when no category resolves and
  // the account isn't an investment account. The REST POST route always
  // supplies a number, so `null` here is a widening that doesn't change its
  // behavior. The DB column is nullable (schema-pg.ts:76).
  categoryId: number | null;
  currency?: string;
  amount?: number;
  // Phase 2 of the currency rework — entered/account trilogy. The route
  // handler converts entered→account via convertToAccountCurrency() before
  // calling this function and passes both sets of fields. enteredFxRate is
  // locked at write time so historical balances stay reproducible.
  enteredCurrency?: string | null;
  enteredAmount?: number | null;
  enteredFxRate?: number | null;
  // Currency rework Phase 3 — historical reporting amount (account currency →
  // display currency at this row's date). Computed below when not supplied; a
  // caller may pass precomputed values to skip the lookup.
  reportingCurrency?: string | null;
  reportingAmount?: number | null;
  reportingRate?: number | null;
  quantity?: number | null;
  portfolioHoldingId?: number | null;
  // Nullable: the MCP HTTP write path (FINLYNQ-108) passes already-encrypted
  // payee/note/tags whose ternary fallback can be `null` under a cold DEK.
  // REST passes encrypted strings; the columns are nullable text.
  note?: string | null;
  payee?: string | null;
  tags?: string | null;
  isBusiness?: number;
  splitPerson?: string;
  splitRatio?: number;
  // GH #450 — the id another system gave this charge (MCP record only).
  externalId?: string | null;
  // Issue #96 multi-currency trade-pair linker. Server-generated UUID stamped
  // into `trade_link_id`. REST never passes it (the column defaults NULL);
  // FINLYNQ-108 routes MCP HTTP record_transaction/bulk_record_transactions
  // through this helper, and those pass a validated/minted UUID here so the
  // cost-basis aggregators can pair the cash + stock legs. Distinct from the
  // transfer-pair `link_id`.
  tradeLinkId?: string | null;
  // Phase-2 canonicalization discriminator. REST create/update intentionally
  // keep `kind` off their boundary (it's reserved for portfolio-ops helpers
  // in operations.ts); the only non-portfolio writer that sets it through this
  // helper is the opening-balance path (FINLYNQ-206), which stamps
  // `kind='opening_balance'`. Validated by the transactions_kind_check DB
  // constraint. Defaults to NULL when omitted.
  kind?: string | null;
  // Audit-source attribution (issue #28). Defaults to 'manual' when the
  // caller doesn't pass one — the UI POST handler relies on the default,
  // every other writer (import/MCP/connector/sample-data/restore) sets
  // it explicitly so the surface info is set at the route boundary.
  source?: TransactionSource;
}, dek: Buffer | null = null) {
  // Investment-account constraint: every transaction in a flagged account
  // must reference a portfolio_holdings row. Throws
  // InvestmentHoldingRequiredError when the FK is missing — the route
  // handler maps it to a 400.
  await requireHoldingForInvestmentAccount(userId, data.accountId, data.portfolioHoldingId);
  // Issue #212 / FINLYNQ-97 — sign-vs-category invariant is now advisory.
  // The validator still runs at the route boundary (see
  // `/api/transactions` POST/PUT) and surfaces a `warning` on the response
  // body; this helper no longer rejects the row, so the `dek` parameter is
  // kept only for the legacy two-arg call shape and is unused here.
  void dek;
  // Currency rework Phase 3 — lock the historical reporting amount at write
  // time so flow reports SUM a stored value. Best-effort: computeReportingFields
  // never throws and returns null on an unresolved rate, so a reporting-leg miss
  // can't block the ledger write (the self-heal + cron backfill NULLs later).
  let reportingFields = {};
  if (data.reportingAmount == null && data.amount != null && data.currency) {
    const r = await computeReportingFields({
      userId,
      accountCurrency: data.currency,
      amount: data.amount,
      date: data.date,
      reportingCurrency: await getDisplayCurrency(userId),
    });
    if (r) {
      reportingFields = {
        reportingCurrency: r.reportingCurrency,
        reportingAmount: r.reportingAmount,
        reportingRate: r.reportingRate,
      };
    }
  }
  return db.insert(transactions).values({ ...data, ...reportingFields, userId }).returning().get();
}

export async function updateTransaction(id: number, userId: string, data: Partial<{
  date: string;
  accountId: number;
  categoryId: number;
  currency: string;
  amount: number;
  enteredCurrency: string | null;
  enteredAmount: number | null;
  enteredFxRate: number | null;
  reportingCurrency: string | null;
  reportingAmount: number | null;
  reportingRate: number | null;
  quantity: number;
  portfolioHoldingId: number | null;
  note: string;
  payee: string;
  tags: string;
  isBusiness: number;
  splitPerson: string;
  splitRatio: number;
}>, dek: Buffer | null = null) {
  // Investment-account constraint applies to the post-merge state. Touching
  // accountId xor portfolioHoldingId can flip the row in or out of the
  // constraint, so we resolve both against the current row before checking.
  // `data.portfolioHoldingId === undefined` means the caller didn't include
  // the field; an explicit `null` is treated as a clear intent to unlink
  // (and rejected when the resulting account is investment).
  // Issue #212 / FINLYNQ-97 — sign-vs-category check is now advisory and
  // lives at the route boundary. This helper only does the investment-
  // account FK pre-read; the validator is called from the POST/PUT route
  // and surfaces a `warning` on the response body.
  void dek;
  const needsCurrent =
    data.accountId !== undefined ||
    Object.prototype.hasOwnProperty.call(data, "portfolioHoldingId");
  if (needsCurrent) {
    const current = await db
      .select({
        accountId: transactions.accountId,
        portfolioHoldingId: transactions.portfolioHoldingId,
      })
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .get();
    if (current) {
      const resultingAccountId = data.accountId ?? current.accountId;
      const resultingHoldingId = Object.prototype.hasOwnProperty.call(data, "portfolioHoldingId")
        ? (data.portfolioHoldingId ?? null)
        : current.portfolioHoldingId;
      await requireHoldingForInvestmentAccount(userId, resultingAccountId, resultingHoldingId);
    }
  }
  // Currency rework Phase 3 — recompute the historical reporting amount when
  // the amount / currency / date changed. Best-effort (never throws; leaves
  // columns untouched on an unresolved rate — self-heal / cron backfill).
  // Skipped when the caller already supplied an explicit reportingAmount.
  let reportingFields: Partial<{
    reportingCurrency: string | null;
    reportingAmount: number | null;
    reportingRate: number | null;
  }> = {};
  const touchesReporting =
    data.reportingAmount === undefined &&
    (data.amount !== undefined || data.currency !== undefined || data.date !== undefined);
  if (touchesReporting) {
    const cur = await db
      .select({ date: transactions.date, currency: transactions.currency, amount: transactions.amount })
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .get();
    const date = data.date ?? cur?.date;
    const currency = data.currency ?? cur?.currency;
    const amount = data.amount ?? cur?.amount;
    if (date && currency && amount != null) {
      const r = await computeReportingFields({
        userId,
        accountCurrency: currency,
        amount,
        date,
        reportingCurrency: await getDisplayCurrency(userId),
      });
      if (r) {
        reportingFields = {
          reportingCurrency: r.reportingCurrency,
          reportingAmount: r.reportingAmount,
          reportingRate: r.reportingRate,
        };
      }
    }
  }
  // Audit-trio (issue #28): every UPDATE bumps updated_at = NOW(). `source`
  // is INSERT-only and intentionally NOT spread into `data`. The Partial<>
  // input type above doesn't include `source`, so a future caller adding it
  // here would be a type error.
  return db
    .update(transactions)
    .set({ ...data, ...reportingFields, updatedAt: sql`NOW()` })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
    .returning()
    .get();
}

/**
 * Per-row write warnings for transaction inserts/updates. Pure check —
 * no DB access — so the MCP HTTP write tools (record_transaction,
 * bulk_record_transactions, update_transaction) can call it post-resolve
 * and surface advisory messages alongside `success: true`. Stdio MCP write
 * tools refuse investment-account writes outright and don't expose
 * `portfolioHoldingId`/`quantity`, so the warning condition can't trigger
 * there — those tools don't need to call this.
 *
 * Returns `string[]` for backward compatibility with the MCP response
 * envelope. Each entry is prefixed with a stable code so callers can
 * pattern-match without parsing the message text:
 *   - `[quantity_missing_for_bound_holding]`: a row bound to a
 *     `portfolioHoldingId` that moves cash (`amount != 0`) but omits
 *     `quantity` won't move the holding's unit count. Silent before;
 *     surfaces a warning so callers don't end up with a stale portfolio
 *     view. See issue #31.
 *   - `[amount_overridden_by_entered]` (issue #211 Bug h): when both
 *     `amount` and `enteredAmount` are passed, the tool docstring says
 *     `amount` is silently ignored — make it loud. Surfaces the original
 *     `amount` and the resolved `amount` (after FX) so the caller can
 *     verify the override matched their intent.
 */
export function deriveTxWriteWarnings(input: {
  portfolioHoldingId?: number | null;
  amount?: number | null;
  quantity?: number | null;
  // Issue #211 Bug h: explicit override-detection inputs. Pass the
  // *user-supplied* `amount` (the literal arg before resolution) and
  // the *user-supplied* `enteredAmount` (likewise). `resolvedAmount`
  // is what the server will write to the DB after FX conversion.
  // Omit any of these to skip the override check.
  originalAmount?: number | null;
  enteredAmount?: number | null;
  resolvedAmount?: number | null;
  enteredCurrency?: string | null;
}): string[] {
  const warnings: string[] = [];
  const hasHolding = input.portfolioHoldingId != null;
  const movesCash = input.amount != null && input.amount !== 0;
  const noQuantity = input.quantity == null;
  if (hasHolding && movesCash && noQuantity) {
    warnings.push(
      "[quantity_missing_for_bound_holding] quantity not set — holding unit count was not updated",
    );
  }
  if (
    input.originalAmount != null &&
    input.enteredAmount != null &&
    input.resolvedAmount != null
  ) {
    const ccy = input.enteredCurrency ? ` ${input.enteredCurrency}` : "";
    warnings.push(
      `[amount_overridden_by_entered] \`amount\`=${input.originalAmount} was overridden by \`enteredAmount\`=${input.enteredAmount}${ccy}; written value is ${input.resolvedAmount} after FX.`,
    );
  }
  return warnings;
}

/**
 * Soft-fallback for the entered-fields trilogy on read paths. Un-backfilled
 * legacy rows have entered_* NULL — for those we surface the recorded
 * (account-currency) values as if the user typed them, since that's the
 * only data we have. Single chokepoint so we don't sprinkle `?? amount`
 * across 30 read sites.
 */
export function normalizeTxRow<T extends {
  amount: number | null;
  currency: string | null;
  enteredAmount?: number | null;
  enteredCurrency?: string | null;
  enteredFxRate?: number | null;
}>(row: T): T & { enteredAmount: number; enteredCurrency: string; enteredFxRate: number } {
  return {
    ...row,
    enteredAmount: row.enteredAmount ?? row.amount ?? 0,
    enteredCurrency: row.enteredCurrency ?? row.currency ?? "CAD",
    enteredFxRate: row.enteredFxRate ?? 1,
  };
}

export async function deleteTransaction(id: number, userId: string) {
  return db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.userId, userId)));
}

// Portfolio
//
// Stream D: include *_ct columns alongside plaintext. Callers decrypt via
// decryptNamedRows() — queries.ts stays dialect-pure. ORDER BY dropped because
// sorting by ciphertext produces meaningless order; callers that need sorted
// output should sort by decrypted name in memory.
export async function getPortfolioHoldings(userId: string) {
  // Aggregate share count per holding via the FK so callers (transactions UI,
  // transfer dialog destination picker) can show "X shares" without a second
  // round-trip. Uses a correlated subquery so we keep one SELECT per holding
  // rather than a GROUP BY rewrite of the whole query.
  return db
    .select({
      id: portfolioHoldings.id,
      accountId: portfolioHoldings.accountId,
      accountNameCt: accounts.nameCt,
      nameCt: portfolioHoldings.nameCt,
      symbolCt: portfolioHoldings.symbolCt,
      currency: portfolioHoldings.currency,
      // isCrypto is needed by /settings/investments and the holding-edit
      // form so the "Crypto asset" checkbox round-trips correctly. Adding
      // it here keeps GET /api/portfolio (the only consumer of this query)
      // a complete edit-form payload — saves a second round-trip vs.
      // hydrating from /api/portfolio/overview.
      isCrypto: portfolioHoldings.isCrypto,
      // Phase 1 of the portfolio-ops refactor flagged cash sleeves with this
      // boolean. The new operation forms (/portfolio/new) filter their pickers
      // by isCash so users can't pick a cash sleeve in the "Holding to buy"
      // dropdown or pick a stock in the "FX from" dropdown.
      isCash: portfolioHoldings.isCash,
      note: portfolioHoldings.note,
      // Sum of every tx's quantity column for this holding. Plaintext
      // metadata, no decryption needed. NULL coalesces to 0. Cast to
      // double precision so the pg driver returns a JS number rather than
      // a numeric string (PG SUM defaults to numeric, which the pg driver
      // parses as string and which would skip our share-count formatting
      // client-side — `Number(stringValue)` works but `(value as number).toLocaleString()`
      // on a string raw value renders as the original digits without grouping).
      currentShares: sql<number>`COALESCE((
        SELECT SUM(${transactions.quantity})
        FROM ${transactions}
        WHERE ${transactions.userId} = ${userId}
          AND ${transactions.portfolioHoldingId} = ${portfolioHoldings.id}
      ), 0)::float`,
    })
    .from(portfolioHoldings)
    .leftJoin(accounts, eq(portfolioHoldings.accountId, accounts.id))
    .where(eq(portfolioHoldings.userId, userId))
    .all();
}

// Budgets
export async function getBudgets(userId: string, month?: string) {
  const conditions = [eq(budgets.userId, userId)];
  if (month) conditions.push(eq(budgets.month, month));

  return db
    .select({
      id: budgets.id,
      categoryId: budgets.categoryId,
      // Stream D Phase 4 — plaintext `categories.name` dropped. Caller
      // decrypts `categoryNameCt` with session DEK; sorts in memory.
      categoryNameCt: categories.nameCt,
      categoryGroup: categories.group,
      categoryType: categories.type,
      month: budgets.month,
      amount: budgets.amount,
      currency: budgets.currency,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .where(and(...conditions))
    .orderBy(categories.group)
    .all();
}

export async function upsertBudget(userId: string, data: { categoryId: number; month: string; amount: number; currency?: string }) {
  const existing = await db
    .select()
    .from(budgets)
    .where(and(eq(budgets.categoryId, data.categoryId), eq(budgets.month, data.month), eq(budgets.userId, userId)))
    .get();

  if (existing) {
    const update: { amount: number; currency?: string } = { amount: data.amount };
    if (data.currency) update.currency = data.currency;
    return db.update(budgets).set(update).where(eq(budgets.id, existing.id)).returning().get();
  }
  // A new record's currency is never a hardcoded default (feedback #7): an
  // omitted currency means the user's display currency — the one every budget
  // screen shows amounts in. The old "CAD" made a USD user's 500 read as $365.
  const currency = data.currency?.trim().toUpperCase() || (await getDisplayCurrency(userId));
  return db.insert(budgets).values({ ...data, userId, currency }).returning().get();
}

export async function deleteBudget(id: number, userId: string) {
  return db.delete(budgets).where(and(eq(budgets.id, id), eq(budgets.userId, userId)));
}

// Budget Templates
export async function getBudgetTemplates(userId: string) {
  return db
    .select({
      id: budgetTemplates.id,
      name: budgetTemplates.name,
      categoryId: budgetTemplates.categoryId,
      // Stream D Phase 4 — plaintext `categories.name` dropped.
      categoryNameCt: categories.nameCt,
      categoryGroup: categories.group,
      amount: budgetTemplates.amount,
      createdAt: budgetTemplates.createdAt,
    })
    .from(budgetTemplates)
    .leftJoin(categories, eq(budgetTemplates.categoryId, categories.id))
    .where(eq(budgetTemplates.userId, userId))
    .orderBy(budgetTemplates.name)
    .all();
}

export async function createBudgetTemplate(userId: string, data: { name: string; categoryId: number; amount: number }) {
  return db
    .insert(budgetTemplates)
    .values({ ...data, userId, createdAt: new Date().toISOString() })
    .returning()
    .get();
}

export async function deleteBudgetTemplate(id: number, userId: string) {
  return db.delete(budgetTemplates).where(and(eq(budgetTemplates.id, id), eq(budgetTemplates.userId, userId)));
}

// Budget Rollover: get previous month overspend per category
export async function getBudgetRollover(userId: string, currentMonth: string) {
  const [y, m] = currentMonth.split("-").map(Number);
  const prevDate = new Date(y, m - 2, 1);
  const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;

  const prevBudgets = await getBudgets(userId, prevMonth);
  if (prevBudgets.length === 0) return [];

  const prevStartDate = `${prevMonth}-01`;
  const prevEndDate = `${prevMonth}-${new Date(prevDate.getFullYear(), prevDate.getMonth() + 1, 0).getDate()}`;
  const prevSpending = await getSpendingByCategory(userId, prevStartDate, prevEndDate);

  const spendMap = new Map<number, number>();
  prevSpending.forEach((s) => {
    if (s.categoryId != null) {
      spendMap.set(s.categoryId, Math.abs(s.total));
    }
  });

  return prevBudgets
    .map((b) => {
      const spent = spendMap.get(b.categoryId) ?? 0;
      const overspend = spent - b.amount;
      return {
        categoryId: b.categoryId,
        // Stream D Phase 4 — caller decrypts categoryNameCt for display.
        categoryNameCt: b.categoryNameCt,
        budgetAmount: b.amount,
        spent,
        rolloverAmount: overspend > 0 ? overspend : 0,
      };
    })
    .filter((r) => r.rolloverAmount > 0);
}

// Dashboard aggregations
//
// Stream D Phase 4 (2026-05-03): plaintext `accounts.name`/`alias` dropped.
// GROUP BY drops the name leg; result rows carry only `*_ct` columns and
// callers decrypt via the route handler. ORDER BY drops name as well —
// route sorts in memory after decrypt.
export async function getAccountBalances(userId: string, opts?: { includeArchived?: boolean }) {
  const conditions = [eq(accounts.userId, userId)];
  if (!opts?.includeArchived) conditions.push(eq(accounts.archived, false));
  return db
    .select({
      accountId: accounts.id,
      accountNameCt: accounts.nameCt,
      accountType: accounts.type,
      accountGroup: accounts.group,
      currency: accounts.currency,
      archived: accounts.archived,
      isInvestment: accounts.isInvestment,
      creditLimit: accounts.creditLimit,
      aliasCt: accounts.aliasCt,
      balance: sql<number>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(accounts)
    .leftJoin(transactions, eq(accounts.id, transactions.accountId))
    .where(and(...conditions))
    .groupBy(
      accounts.id,
      accounts.nameCt,
      accounts.type,
      accounts.group,
      accounts.currency,
      accounts.archived,
      accounts.isInvestment,
      accounts.creditLimit,
      accounts.aliasCt,
    )
    .orderBy(accounts.type, accounts.group)
    .all();
}

export async function getMonthlySpending(userId: string, startDate: string, endDate: string) {
  // Stream D Phase 4 — plaintext `categories.name` dropped. GROUP BY drops
  // the name leg; rows carry `categoryNameCt` for caller-side decryption.
  //
  // FINLYNQ-123 — monthly spending is a FLOW figure feeding anomaly/trend
  // detection. Emit per-(month, category, currency, reporting_currency) slices
  // with both the raw `amount` sum and the stored historical `reporting_amount`
  // sum so the caller (/api/insights) can convert each slice to the display
  // currency before aggregating. Without this, an FX swing between months reads
  // as a spending spike. The caller collapses the slices back per (month,
  // category).
  return db
    .select({
      month: monthExpr(flows.date),
      categoryGroup: categories.group,
      categoryNameCt: categories.nameCt,
      categoryType: categories.type,
      currency: flows.currency,
      reportingCurrency: flows.reportingCurrency,
      totalAmount: sql<number>`SUM(${flows.amount})`,
      totalReporting: sql<number | null>`SUM(${flows.reportingAmount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(and(eq(flows.userId, userId), gte(flows.date, startDate), lte(flows.date, endDate)))
    .groupBy(monthExpr(flows.date), categories.nameCt, categories.group, categories.type, flows.currency, flows.reportingCurrency)
    .orderBy(monthExpr(flows.date))
    .all();
}

/**
 * GH #457 — rows behind the dashboard's Top Merchants: expense-category
 * spending only (split rows under their own category, via the flows view),
 * leaving out transfer / brokerage / swap legs, investment trades and the
 * bookkeeping kinds (opening balance, balance adjustment). Payee is ciphertext
 * for the caller to decrypt; amounts are signed as stored, with the stored
 * reporting amount for display-currency conversion.
 */
export async function getMerchantSpendRows(userId: string, startDate: string, endDate: string) {
  return db
    .select({
      payee: flows.payee,
      amount: flows.amount,
      currency: flows.currency,
      reportingCurrency: flows.reportingCurrency,
      reportingAmount: flows.reportingAmount,
    })
    .from(flows)
    .innerJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        eq(categories.type, "E"),
        isNull(flows.linkId),
        isNull(flows.tradeLinkId),
        isNull(flows.swapLinkId),
        isNull(flows.portfolioHoldingId),
        sql`(${flows.kind} IS NULL OR ${flows.kind} NOT IN ('opening_balance', 'balance_adjustment'))`,
      ),
    )
    .all();
}

export async function getSpendingByCategory(userId: string, startDate: string, endDate: string) {
  // Stream D Phase 4 — plaintext `categories.name` dropped.
  return db
    .select({
      categoryId: categories.id,
      categoryNameCt: categories.nameCt,
      categoryGroup: categories.group,
      categoryType: categories.type,
      total: sql<number>`SUM(${flows.amount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        eq(categories.type, "E")
      )
    )
    .groupBy(categories.id, categories.nameCt, categories.group, categories.type)
    .orderBy(sql`SUM(${flows.amount})`)
    .all();
}

export async function getSpendingByCategoryAndCurrency(userId: string, startDate: string, endDate: string) {
  // Stream D Phase 4 — plaintext `categories.name` dropped.
  return db
    .select({
      categoryId: categories.id,
      categoryNameCt: categories.nameCt,
      categoryGroup: categories.group,
      categoryType: categories.type,
      currency: flows.currency,
      total: sql<number>`SUM(${flows.amount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        eq(categories.type, "E")
      )
    )
    .groupBy(categories.id, categories.nameCt, categories.group, categories.type, flows.currency)
    .orderBy(sql`SUM(${flows.amount})`)
    .all();
}

// Currency rework Phase 3 — return per-(month, type, currency, reporting_currency)
// slices so the dashboard route can convert each slice to the display currency
// (stored reporting_amount when it matches, else an on-the-fly fallback) before
// aggregating. Dashboard-only caller. See src/app/api/dashboard/route.ts.
export async function getIncomeVsExpenses(userId: string, startDate: string, endDate: string) {
  return db
    .select({
      month: monthExpr(flows.date),
      type: categories.type,
      currency: flows.currency,
      reportingCurrency: flows.reportingCurrency,
      totalAmount: sql<number>`SUM(${flows.amount})`,
      totalReporting: sql<number | null>`SUM(${flows.reportingAmount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        sql`${categories.type} IN ('E', 'I')`
      )
    )
    .groupBy(monthExpr(flows.date), categories.type, flows.currency, flows.reportingCurrency)
    .orderBy(monthExpr(flows.date))
    .all();
}

/**
 * FINLYNQ-128 — per-month, per-category, per-type income/expense slices so the
 * dashboard route can build the Income-vs-Expenses tooltip breakdown. Same WHERE
 * + currency/reporting slicing as getIncomeVsExpenses, but adds the category
 * grain (categoryId + nameCt for decryption). The route converts each slice to
 * the display currency and ranks per (month, type) via rankBreakdown.
 */
export async function getIncomeExpenseByCategory(userId: string, startDate: string, endDate: string) {
  return db
    .select({
      month: monthExpr(flows.date),
      type: categories.type,
      categoryId: categories.id,
      categoryNameCt: categories.nameCt,
      currency: flows.currency,
      reportingCurrency: flows.reportingCurrency,
      totalAmount: sql<number>`SUM(${flows.amount})`,
      totalReporting: sql<number | null>`SUM(${flows.reportingAmount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        sql`${categories.type} IN ('E', 'I')`
      )
    )
    .groupBy(
      monthExpr(flows.date),
      categories.type,
      categories.id,
      categories.nameCt,
      flows.currency,
      flows.reportingCurrency,
    )
    .orderBy(monthExpr(flows.date))
    .all();
}

// Currency rework Phase 3 — dashboard spending-by-category with per-currency +
// reporting slices so the route can convert to the display currency. Distinct
// from getSpendingByCategory (left raw for the budget-rollover internal caller).
export async function getSpendingByCategoryWithReporting(userId: string, startDate: string, endDate: string) {
  return db
    .select({
      categoryId: categories.id,
      categoryNameCt: categories.nameCt,
      categoryGroup: categories.group,
      categoryType: categories.type,
      currency: flows.currency,
      reportingCurrency: flows.reportingCurrency,
      totalAmount: sql<number>`SUM(${flows.amount})`,
      totalReporting: sql<number | null>`SUM(${flows.reportingAmount})`,
    })
    .from(flows)
    .leftJoin(categories, eq(flows.categoryId, categories.id))
    .where(
      and(
        eq(flows.userId, userId),
        gte(flows.date, startDate),
        lte(flows.date, endDate),
        eq(categories.type, "E")
      )
    )
    .groupBy(categories.id, categories.nameCt, categories.group, categories.type, flows.currency, flows.reportingCurrency)
    .all();
}

export async function getNetWorthOverTime(userId: string) {
  return db
    .select({
      month: monthExpr(transactions.date),
      currency: accounts.currency,
      cumulative: sql<number>`SUM(${transactions.amount})`,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(eq(transactions.userId, userId))
    .groupBy(monthExpr(transactions.date), accounts.currency)
    .orderBy(monthExpr(transactions.date))
    .all();
}

// ─── Net-worth / balance over time (plan/net-worth-over-time.md Part A) ──────
//
// Accurate merged series: cash/liability accounts computed live from
// `transactions`, investment accounts read from stored `portfolio_snapshots`.
// These two helpers feed the pure `buildNetWorthHistory` core; FX + the live
// today-override happen in /api/net-worth-history.

/**
 * Per-day, per-currency cash delta for NON-investment accounts (optionally a
 * single account). Investment accounts are excluded so their buy/sell legs
 * (which net to ~0) never get summed as a "balance" — their value comes from
 * snapshots instead. Returns deltas over ALL history (the cumulative on any
 * grid day needs every delta before the window).
 *
 * ARCHIVED ACCOUNTS ARE INCLUDED. `archived` is a list/picker visibility flag,
 * not a statement that the money never existed — see the "archived accounts
 * stay in the money math" invariant. Filtering them here rewrote the PAST:
 * archiving an account today erased its contribution from every historical
 * point, so a chart drawn six months ago silently changed. Measured on dev
 * (2026-09-12): archiving a $2,157.52 savings account moved the 6-months-ago
 * net-worth point from -11,177.42 to -12,217.15. Keep in lockstep with
 * {@link getCashDailyDeltasByAccount}, {@link getCashSnapshotsInRange} and
 * {@link getCashTxFingerprint} — the fingerprint decides when a rebuild runs,
 * and a rebuild REAPS every snapshot the builder didn't rewrite, so a filter
 * here plus no filter there permanently deletes stored history.
 */
export async function getCashDailyDeltas(userId: string, accountId?: number) {
  const conditions = [
    eq(transactions.userId, userId),
    eq(accounts.isInvestment, false),
  ];
  if (accountId != null) conditions.push(eq(transactions.accountId, accountId));
  return db
    .select({
      date: transactions.date,
      currency: accounts.currency,
      delta: sql<number>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(...conditions))
    .groupBy(transactions.date, accounts.currency)
    .orderBy(asc(transactions.date))
    .all();
}

/**
 * Per-account portfolio snapshot rows in [from, to], for INVESTMENT accounts
 * only. Pass `from="1900-01-01"` so the first grid day always has a
 * nearest-at-or-before value to carry forward. NEVER returns the
 * whole-portfolio NULL aggregate row (that would double-count against the
 * per-account sum the chart builds).
 *
 * The `accounts.is_investment = true` join is load-bearing: `buildDailySnapshot`
 * writes a per-account snapshot for ANY account with holdings — including a
 * misconfigured `is_investment=false` account that still has holdings (e.g. the
 * demo's Brokerage). Such an account is summed by `getCashDailyDeltas`
 * (`is_investment=false`), so without this filter its snapshots would ALSO land
 * in the investment pass → double-counting. Partitioning both passes on the
 * same `is_investment` flag the dashboard hero uses keeps them disjoint and the
 * latest point equal to the hero.
 */
export async function getInvestmentSnapshotsInRange(
  userId: string,
  from: string,
  to: string,
  accountId?: number,
) {
  const conditions = [
    eq(schema.portfolioSnapshots.userId, userId),
    gte(schema.portfolioSnapshots.snapDate, from),
    lte(schema.portfolioSnapshots.snapDate, to),
    eq(accounts.isInvestment, true),
  ];
  if (accountId != null) {
    conditions.push(eq(schema.portfolioSnapshots.accountId, accountId));
  } else {
    conditions.push(isNotNull(schema.portfolioSnapshots.accountId));
  }
  return db
    .select({
      accountId: schema.portfolioSnapshots.accountId,
      snapDate: schema.portfolioSnapshots.snapDate,
      marketValue: schema.portfolioSnapshots.marketValue,
      currency: schema.portfolioSnapshots.currency,
      // FINLYNQ-303 — the same balance in the ACCOUNT currency. NULL on rows
      // written before the dual-basis rebuild; the caller falls back to the
      // reporting basis rather than rendering zeros.
      nativeMarketValue: schema.portfolioSnapshots.nativeMarketValue,
      nativeCurrency: schema.portfolioSnapshots.nativeCurrency,
    })
    .from(schema.portfolioSnapshots)
    .innerJoin(accounts, eq(schema.portfolioSnapshots.accountId, accounts.id))
    .where(and(...conditions))
    .orderBy(asc(schema.portfolioSnapshots.snapDate))
    .all();
}

/**
 * Per-ACCOUNT per-day cash delta (is_investment=false; archived INCLUDED —
 * see {@link getCashDailyDeltas}). Mirror of {@link getCashDailyDeltas}
 * grouped by account_id so the cash-snapshot builder can keep a separate
 * running cumulative per account (each account has exactly one currency,
 * carried on the row). plan/net-worth-cash-snapshots.md Phase 2.
 *
 * This one is the BUILDER's input, so its account set is also the
 * `keepAccountIds` the reaper spares. Excluding archived accounts here is what
 * made `deleteOrphanCashSnapshots` delete their stored history outright.
 */
export async function getCashDailyDeltasByAccount(userId: string, accountId?: number) {
  const conditions = [
    eq(transactions.userId, userId),
    eq(accounts.isInvestment, false),
  ];
  if (accountId != null) conditions.push(eq(transactions.accountId, accountId));
  return db
    .select({
      accountId: transactions.accountId,
      currency: accounts.currency,
      date: transactions.date,
      delta: sql<number>`COALESCE(SUM(${transactions.amount}), 0)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(...conditions))
    .groupBy(transactions.accountId, accounts.currency, transactions.date)
    .orderBy(asc(transactions.date))
    .all();
}

/**
 * Stored CASH snapshots in [from, to] — the cash-side mirror of
 * {@link getInvestmentSnapshotsInRange}. Filters `is_investment=false` and
 * `source='cash'` (defense-in-depth: source + the is_investment partition keep
 * this disjoint from the investment reader, which filters `is_investment=true`).
 * Archived accounts are INCLUDED — see {@link getCashDailyDeltas}; the
 * investment reader never filtered them, so this was also the only reason an
 * archived CASH account vanished from the chart while an archived BROKERAGE
 * account did not. NEVER returns the whole-portfolio NULL
 * aggregate (the cash builder never writes one, and the inner join on a NULL
 * account_id wouldn't match anyway — the explicit isNotNull is belt-and-braces).
 * plan/net-worth-cash-snapshots.md Phase 2.
 */
export async function getCashSnapshotsInRange(
  userId: string,
  from: string,
  to: string,
  accountId?: number,
) {
  const conditions = [
    eq(schema.portfolioSnapshots.userId, userId),
    gte(schema.portfolioSnapshots.snapDate, from),
    lte(schema.portfolioSnapshots.snapDate, to),
    eq(accounts.isInvestment, false),
    eq(schema.portfolioSnapshots.source, "cash"),
  ];
  if (accountId != null) {
    conditions.push(eq(schema.portfolioSnapshots.accountId, accountId));
  } else {
    conditions.push(isNotNull(schema.portfolioSnapshots.accountId));
  }
  return db
    .select({
      accountId: schema.portfolioSnapshots.accountId,
      snapDate: schema.portfolioSnapshots.snapDate,
      marketValue: schema.portfolioSnapshots.marketValue,
      currency: schema.portfolioSnapshots.currency,
      // FINLYNQ-303 — the same balance in the ACCOUNT currency (see the
      // investment reader above for the NULL-fallback contract).
      nativeMarketValue: schema.portfolioSnapshots.nativeMarketValue,
      nativeCurrency: schema.portfolioSnapshots.nativeCurrency,
    })
    .from(schema.portfolioSnapshots)
    .innerJoin(accounts, eq(schema.portfolioSnapshots.accountId, accounts.id))
    .where(and(...conditions))
    .orderBy(asc(schema.portfolioSnapshots.snapDate))
    .all();
}

/**
 * Cheap staleness fingerprint over the user's CASH (is_investment=false)
 * transactions: the newest create/update instant plus the row count. `count`
 * is load-bearing — a DELETE leaves max-updated untouched, so only the count
 * drop reveals it. plan/net-worth-cash-snapshots.md Phase 2.
 *
 * MUST mirror the exact filter {@link getCashDailyDeltasByAccount} reads
 * through. It previously also filtered `archived=false`, and the pairing was
 * deliberate: archiving an account dropped its txns from the set, flipped the
 * count, and triggered a rebuild whose `keepAccountIds` no longer named that
 * account — so `deleteOrphanCashSnapshots` erased its stored history. Archived
 * accounts now stay in both, so the count no longer moves on archive and the
 * reaper no longer has a reason to fire.
 */
export async function getCashTxFingerprint(
  userId: string,
): Promise<{ maxUpdated: Date | null; count: number }> {
  const rows = await db
    .select({
      maxUpdated: sql<
        Date | string | null
      >`GREATEST(MAX(${transactions.createdAt}), MAX(${transactions.updatedAt}))`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        eq(accounts.isInvestment, false),
      ),
    )
    .all();
  const r = rows[0];
  const raw = r?.maxUpdated ?? null;
  const maxUpdated =
    raw == null ? null : raw instanceof Date ? raw : new Date(String(raw));
  return { maxUpdated, count: Number(r?.count ?? 0) };
}
