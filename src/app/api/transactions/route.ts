import { NextRequest, NextResponse } from "next/server";
import { getTransactions, getTransactionCount, createTransaction, updateTransaction, getAccountById, type TxSortFilter } from "@/lib/queries";
import { parseCategoryFilter } from "@/lib/transactions/category-filter";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { encryptTxWrite, decryptTxRows, nameLookup, decryptName } from "@/lib/crypto/encrypted-columns";
import { findMatchingTransactionIds, getTransactionsByIds } from "@/lib/transactions/search-scan";
import { holdingDisplayName } from "@/lib/transactions/search-match";
import { loadDayTotals } from "@/lib/transactions/day-totals";
import { loadSplitSummaries, matchedSplitAmount, type SplitCategoryFilter } from "@/lib/transactions/split-summary";
import { invalidateUser as invalidateUserTxCache } from "@/lib/mcp/user-tx-cache";
import { rememberPayee, rememberPayeeIfChanged } from "@/lib/payees/store";
import { buildHoldingResolver } from "@/lib/external-import/portfolio-holding-resolver";
import { convertToAccountCurrency } from "@/lib/currency-conversion";
import { todayISO } from "@/lib/utils/date";
import { isPgErrorCode } from "@/lib/db-utils";
import { InvestmentHoldingRequiredError } from "@/lib/investment-account";
import { validateSignVsCategoryById } from "@/lib/transactions/sign-category-invariant";
import {
  applyLotEffectsForTx,
  buildLotContext,
  reverseLotsForDeleteHook,
  replanLotsAfterMutation,
} from "@/lib/portfolio/lots/write-hooks";
import { canEditPortfolioRow } from "@/lib/portfolio/operations";
import type { TxRowForLots } from "@/lib/portfolio/lots/types";
import { db, schema } from "@/db";
import { and, eq, ne, or } from "drizzle-orm";
import { markSnapshotsDirty } from "@/lib/portfolio/snapshots/dirty";
import { markCashSnapshotsDirty } from "@/lib/portfolio/snapshots/cash-dirty";
import { z } from "zod";
import { isoDateSchema } from "@/lib/schemas/iso-date";
import { validateBody, safeErrorMessage, logApiError } from "@/lib/validate";
import { isSortableColumnId } from "@/lib/transactions/columns";
import { deleteTransactionsCascade } from "@/lib/transactions/delete-cascade";
import { isTransactionSource, type TransactionSource } from "@/lib/tx-source";
import { verifyOwnership, OwnershipError } from "@/lib/verify-ownership";
import { securitiesReadEnabledForUser } from "@/lib/securities/flag";
import { transferLegChanges } from "@/lib/transactions/transfer-leg-guard";
import { getReviewState, markTransactionsReviewed } from "@/lib/transactions/review-store";

const postSchema = z.object({
  date: isoDateSchema,
  amount: z.number().optional(),       // account-currency amount; computed by server when entered* is provided
  accountId: z.number().int().positive({ message: "Please pick an account" }),
  // Reject 0 (the UI's "no selection" sentinel) up front — letting it through
  // to the INSERT raises a Postgres FK violation 23503 which surfaces as a
  // confusing 500. Real category ids are positive serial values.
  categoryId: z.number().int().positive({ message: "Please pick a category" }),
  currency: z.string().optional(),     // account currency; defaults to the account's currency
  // Phase 2 of the currency rework — the user-typed values. When provided,
  // the server triangulates to the account's currency and locks the rate.
  // When omitted, falls back to (amount, currency) being the entered side too.
  enteredAmount: z.number().optional(),
  enteredCurrency: z.string().optional(),
  payee: z.string().optional(),
  quantity: z.number().optional(),
  portfolioHolding: z.string().optional(),
  portfolioHoldingId: z.number().int().optional(),
  note: z.string().optional(),
  tags: z.string().optional(),
  isBusiness: z.number().optional(),
  splitPerson: z.string().optional(),
  splitRatio: z.number().optional(),
}).refine(
  (data) => data.amount != null || data.enteredAmount != null,
  { message: "Either amount or enteredAmount is required" }
);

const putSchema = z.object({
  id: z.number(),
  date: isoDateSchema.optional(),
  amount: z.number().optional(),
  accountId: z.number().int().positive({ message: "Please pick an account" }).optional(),
  categoryId: z.number().int().positive({ message: "Please pick a category" }).optional(),
  currency: z.string().optional(),
  enteredAmount: z.number().optional(),
  enteredCurrency: z.string().optional(),
  payee: z.string().optional(),
  quantity: z.number().optional(),
  portfolioHolding: z.string().optional(),
  portfolioHoldingId: z.number().int().nullable().optional(),
  note: z.string().optional(),
  tags: z.string().optional(),
  isBusiness: z.number().optional(),
  splitPerson: z.string().optional(),
  splitRatio: z.number().optional(),
  // FINLYNQ-176 — when true, a lot-locked edit (canEditPortfolioRow → not
  // allowed) reallocates the dependent closures instead of returning 409.
  // Stripped from `data` before the row is updated.
  confirmReallocation: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  // GET must stay accessible even when the session has no cached DEK
  // (e.g. first request after a server restart). `decryptTxRows` passes
  // rows through unchanged when dek is null — encrypted rows surface as
  // `v1:...` ciphertext, which is ugly but recoverable (re-login
  // repopulates the DEK cache), whereas 423-ing the whole transactions
  // page blocks the user entirely.
  //
  // Take the DEK from `auth.context`, which every strategy populates: the
  // session cache for cookie auth (account.ts), and the api_key_dek unwrap
  // for Bearer `pf_...` callers (api-key.ts). Re-deriving it from `sessionId`
  // here dropped the DEK for API-key and OAuth clients -- which have no
  // session -- so every row came back as `v1:` ciphertext for them.
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId, dek } = auth.context;

  const params = request.nextUrl.searchParams;
  const search = params.get("search") ?? undefined;
  // `portfolioHolding` (name) is resolved server-side to a holding id and
  // applied as a SQL `WHERE portfolio_holding_id = ?` filter. Phase 5
  // (2026-04-29) eliminated the in-memory ciphertext scan — the FK is the
  // source of truth and the legacy text column is NULL on every row.
  const portfolioHoldingNameParam = params.get("portfolioHolding") ?? undefined;
  const portfolioHoldingIdParam = params.get("portfolioHoldingId");
  const portfolioHoldingId = portfolioHoldingIdParam
    ? parseInt(portfolioHoldingIdParam)
    : undefined;
  // Resolve `portfolioHolding` → holding-id set via the user's lookup HMAC.
  // Drill-through "View transactions" links from /portfolio pass the holding's
  // DISPLAY value, which is the NAME for cash/custom rows but the SYMBOL for
  // metals/securities (e.g. gold shows "XAU" though it's named "Gold"). Match
  // name_lookup OR symbol_lookup so the symbol-display case isn't a silent miss,
  // and collect EVERY matching position (a holding spread across accounts)
  // rather than limit(1) so the aggregate drill shows all accounts. The HMAC is
  // the same function for both columns (`symbol_lookup = nameLookup(dek, symbol)`),
  // so one `lookup` value compares against both. An empty result → match nothing
  // (combined below), never a silent drop to the full list.
  let portfolioHoldingNameIds: number[] | undefined;
  if (
    portfolioHoldingNameParam &&
    (portfolioHoldingId == null || !Number.isFinite(portfolioHoldingId))
  ) {
    if (dek) {
      const lookup = nameLookup(dek, portfolioHoldingNameParam);
      const matched = await db
        .select({ id: schema.portfolioHoldings.id })
        .from(schema.portfolioHoldings)
        .where(and(
          eq(schema.portfolioHoldings.userId, userId),
          or(
            eq(schema.portfolioHoldings.nameLookup, lookup),
            eq(schema.portfolioHoldings.symbolLookup, lookup),
          ),
        ));
      portfolioHoldingNameIds = matched.map((m) => m.id);
    } else {
      portfolioHoldingNameIds = [];
    }
  }
  // Tag is an in-memory exact-match filter on the comma-split list. The
  // column is ciphertext-at-rest so SQL LIKE won't work, and substring
  // match on decrypted text would false-match (e.g. `source:X` in one tag
  // shouldn't match `source:XY` in another). Split then exact-compare each.
  const tag = params.get("tag") ?? undefined;

  // Issue #59 — parse the new sort + per-column filter query params. SQL-
  // pushdown filters (date / numeric / multi-id / enum) are wired into
  // `getTransactions`. Substring filters on encrypted columns stay
  // post-decryption (handled below alongside the legacy `search`).
  const sortColumnIdRaw = params.get("sort") ?? undefined;
  const sortDirRaw = params.get("sortDir") ?? undefined;
  const sortColumnId = sortColumnIdRaw && isSortableColumnId(sortColumnIdRaw)
    ? sortColumnIdRaw
    : undefined;
  const sortDirection: "asc" | "desc" | undefined =
    sortDirRaw === "asc" || sortDirRaw === "desc" ? sortDirRaw : undefined;

  const parseNum = (key: string): number | undefined => {
    const v = params.get(key);
    if (v == null || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const parseIdList = (key: string): number[] | undefined => {
    const v = params.get(key);
    if (!v) return undefined;
    const ids = v.split(",").map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
    return ids.length > 0 ? ids : undefined;
  };
  const parseSourcesList = (): TransactionSource[] | undefined => {
    const v = params.get("sources");
    if (!v) return undefined;
    const out = v.split(",").map((s) => s.trim()).filter(isTransactionSource);
    return out.length > 0 ? out : undefined;
  };

  // Encrypted-column substring filters — payee / note / accountName /
  // categoryName / portfolioHolding etc. Trigger the post-decrypt widening
  // since SQL LIKE on ciphertext returns garbage.
  const filterPayee = params.get("filter_payee") ?? undefined;
  const filterNote = params.get("filter_note") ?? undefined;
  const filterAccountName = params.get("filter_accountName") ?? undefined;
  const filterAccountAlias = params.get("filter_accountAlias") ?? undefined;
  const filterPortfolio = params.get("filter_portfolio") ?? undefined;
  const filterPortfolioTicker = params.get("filter_portfolioTicker") ?? undefined;
  const filterTags = params.get("filter_tags") ?? undefined;
  // NOTE: `filterPortfolioTicker` is deliberately NOT in this set. Unlike the
  // other encrypted-substring filters (matched on decrypted text by
  // transactions/search-scan.ts), the ticker filter is resolved to a
  // holding-id set below and pushed into SQL, which needs no decrypt scan.
  const hasEncryptedSubstringFilter = !!(
    filterPayee || filterNote || filterAccountName || filterAccountAlias ||
    filterPortfolio || filterTags
  );

  // Resolve the ticker substring against the user's (small) holdings/securities
  // symbol set. Symbols are Stream-D encrypted, so SQL can't LIKE on them — but
  // there are only tens of holdings per user, so decrypt them here, substring-
  // match the needle (case-insensitive, matching the post-decrypt semantics the
  // ticker column always had), and push the matching `portfolio_holding_id` set
  // into the SQL WHERE. When the filter is present we ALWAYS bind a result set
  // (possibly empty = "no holding matched") so the filter is never silently
  // dropped — including the no-DEK case, which can't decrypt any symbol.
  let portfolioTickerHoldingIds: number[] | undefined;
  if (filterPortfolioTicker) {
    if (dek) {
      const needle = filterPortfolioTicker.toLowerCase();
      const holdingRows = await db
        .select({
          id: schema.portfolioHoldings.id,
          symbolCt: schema.portfolioHoldings.symbolCt,
          securitySymbolCt: schema.securities.symbolCt,
        })
        .from(schema.portfolioHoldings)
        .leftJoin(schema.securities, eq(schema.portfolioHoldings.securityId, schema.securities.id))
        .where(eq(schema.portfolioHoldings.userId, userId));
      const ids: number[] = [];
      for (const h of holdingRows) {
        const sym = decryptName(h.symbolCt, dek, null);
        const secSym = decryptName(h.securitySymbolCt, dek, null);
        if (
          (sym && sym.toLowerCase().includes(needle)) ||
          (secSym && secSym.toLowerCase().includes(needle))
        ) {
          ids.push(h.id);
        }
      }
      portfolioTickerHoldingIds = ids;
    } else {
      portfolioTickerHoldingIds = [];
    }
  }

  // Combine the holding-id constraints (the Ticker column filter + the
  // name/symbol drill) into ONE id set pushed into SQL. Both present →
  // intersection (AND, e.g. ticker-filtering inside a drilled holding); either
  // alone → that set; neither → undefined (no holding-id constraint). An empty
  // resulting set means "matched no holding" → `1 = 0` in the query.
  const holdingIdSets = [portfolioTickerHoldingIds, portfolioHoldingNameIds].filter(
    (s): s is number[] => s !== undefined,
  );
  const portfolioHoldingIds: number[] | undefined =
    holdingIdSets.length === 0
      ? undefined
      : holdingIdSets.reduce((acc, s) => acc.filter((id) => s.includes(id)));

  // FINLYNQ-177 — single-transaction id deep link. Owner-scoped SQL pushdown
  // (combined with the user_id predicate in buildTxFilterConditions). A present
  // but non-positive / non-numeric `id` param can never match a real serial id,
  // so short-circuit to the empty state rather than silently dropping the
  // filter and rendering the full list.
  const idParamRaw = params.get("id");
  let idFilter: number | undefined;
  if (idParamRaw != null && idParamRaw !== "") {
    const parsed = parseInt(idParamRaw, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      idFilter = parsed;
    } else {
      return NextResponse.json({ data: [], total: 0 });
    }
  }

  // GH #454 — category filters accept `none` ("(Blank)": no category).
  const topCategory = parseCategoryFilter(params.get("categoryId"));
  const columnCategories = parseCategoryFilter(params.get("categoryIds"));
  // GH #441 — "is not": the same list format, hidden instead of shown.
  const excludedCategories = parseCategoryFilter(params.get("excludeCategoryIds"));

  // FK filter is SQL-side, so it's NOT a postDecryptFilter — paginate normally.
  const postDecryptFilter = search || tag || hasEncryptedSubstringFilter;
  const limit = params.get("limit") ? parseInt(params.get("limit")!) : 100;
  const offset = params.get("offset") ? parseInt(params.get("offset")!) : 0;
  const filters: TxSortFilter = {
    id: idFilter,
    startDate: params.get("startDate") ?? undefined,
    endDate: params.get("endDate") ?? undefined,
    createdAtFrom: params.get("createdAtFrom") ?? undefined,
    createdAtTo: params.get("createdAtTo") ?? undefined,
    updatedAtFrom: params.get("updatedAtFrom") ?? undefined,
    updatedAtTo: params.get("updatedAtTo") ?? undefined,
    accountId: params.get("accountId") ? parseInt(params.get("accountId")!) : undefined,
    categoryId: topCategory && topCategory.ids.length > 0 ? topCategory.ids[0] : undefined,
    categoryNone: topCategory?.includeNone ?? false,
    portfolioHoldingId: Number.isFinite(portfolioHoldingId) ? portfolioHoldingId : undefined,
    portfolioHoldingIds,
    accountIds: parseIdList("accountIds"),
    categoryIds: columnCategories?.ids,
    categoryIdsIncludeNone: columnCategories?.includeNone ?? false,
    excludeCategoryIds: excludedCategories?.ids,
    excludeCategoryNone: excludedCategories?.includeNone ?? false,
    amountMin: parseNum("amountMin"),
    amountMax: parseNum("amountMax"),
    amountEq: parseNum("amountEq"),
    quantityMin: parseNum("quantityMin"),
    quantityMax: parseNum("quantityMax"),
    quantityEq: parseNum("quantityEq"),
    sources: parseSourcesList(),
    // GH #474 — the New review list (`review=new`).
    reviewNew: params.get("review") === "new" ? await getReviewState(userId) : undefined,
    sortColumnId,
    sortDirection,
    limit,
    offset,
  };

  // Securities master read-flip — when on, the displayed holding identity comes
  // from the centralized `securities` row (single source of truth), so a renamed
  // security (e.g. a cash sleeve "Cash USD") shows here, not the stale position
  // name. Off / unlinked → the holding's own name (legacy behavior).
  const securitiesRead = await securitiesReadEnabledForUser(userId);

  // Search, tag and the encrypted-column substring filters match DECRYPTED
  // text, so SQL can't apply them. Match them across EVERY row the SQL filters
  // allow, then fetch full rows for the requested page only. They used to run
  // over the newest 1000 rows, so older transactions never matched and the
  // total only counted that window (in-app feedback #28, 2026-10-29).
  let rawRows: Awaited<ReturnType<typeof getTransactions>>;
  let total: number;
  let matchedIds: number[] | null = null;
  if (postDecryptFilter) {
    matchedIds = await findMatchingTransactionIds(
      userId,
      dek,
      filters,
      {
        search,
        tag,
        payee: filterPayee,
        note: filterNote,
        accountName: filterAccountName,
        accountAlias: filterAccountAlias,
        portfolio: filterPortfolio,
        tags: filterTags,
      },
      { securitiesRead },
    );
    total = matchedIds.length;
    rawRows = await getTransactionsByIds(userId, filters, matchedIds.slice(offset, offset + limit));
  } else {
    rawRows = await getTransactions(userId, filters);
    total = await getTransactionCount(userId, filters);
  }
  let decrypted = decryptTxRows(dek, rawRows as Array<Parameters<typeof decryptTxRows>[1][number]>);

  // Resolve every Stream-D-encrypted display name and strip the *_ct
  // companion fields before serializing. Falls back to plaintext (legacy
  // rows + DEK-mismatch users) via decryptName's ladder. Without the
  // category + account decrypts, the /transactions page and the Reports
  // tabs render empty cells for every Phase-3-NULL'd user.
  decrypted = decrypted.map((r) => {
    const row = r as typeof r & {
      accountName?: string | null;
      accountNameCt?: string | null;
      accountAlias?: string | null;
      accountAliasCt?: string | null;
      categoryName?: string | null;
      categoryNameCt?: string | null;
      portfolioHoldingName?: string | null;
      portfolioHoldingNameCt?: string | null;
      portfolioHoldingSymbol?: string | null;
      portfolioHoldingSymbolCt?: string | null;
      securityNameCt?: string | null;
      securitySymbolCt?: string | null;
      portfolioHolding?: string | null;
    };
    row.accountName = decryptName(row.accountNameCt, dek, row.accountName);
    row.accountAlias = decryptName(row.accountAliasCt, dek, row.accountAlias);
    row.categoryName = decryptName(row.categoryNameCt, dek, row.categoryName);
    // Holding name — prefer the security's name when the read-flip is on.
    row.portfolioHolding = holdingDisplayName(
      row.securityNameCt,
      row.portfolioHoldingNameCt,
      dek,
      securitiesRead,
      row.portfolioHoldingName ?? null,
    );
    // Symbol — same preference. The security's symbol equals the holding's for
    // tickered rows; null for cash → falls back to the holding's.
    let resolvedSymbol: string | null = null;
    if (securitiesRead && row.securitySymbolCt) {
      resolvedSymbol = decryptName(row.securitySymbolCt, dek, null);
    }
    if (resolvedSymbol == null) {
      resolvedSymbol = decryptName(row.portfolioHoldingSymbolCt, dek, row.portfolioHoldingSymbol);
    }
    row.portfolioHoldingSymbol = resolvedSymbol;
    delete row.accountNameCt;
    delete row.accountAliasCt;
    delete row.categoryNameCt;
    delete row.portfolioHoldingName;
    delete row.portfolioHoldingNameCt;
    delete row.portfolioHoldingSymbolCt;
    delete row.securityNameCt;
    delete row.securitySymbolCt;
    return row;
  });

  // Split transactions (feedback #37): each row carries its split rows so the
  // list can show "Split (N)" instead of a category that only covers part of
  // the money, and, under a category filter, the part of the amount that
  // belongs to the filtered categories (the same split the Reports count).
  {
    const splitFilter: SplitCategoryFilter = {
      sets: [topCategory, columnCategories].filter((f): f is NonNullable<typeof f> => !!f),
      exclude: excludedCategories,
    };
    const splitMap = await loadSplitSummaries(
      userId,
      rawRows.map((r) => r.id),
      dek,
    );
    decrypted = decrypted.map((r) => {
      const row = r as typeof r & { id: number; amount: number; categoryId: number | null };
      const splits = splitMap.get(row.id);
      if (!splits) return r;
      return {
        ...r,
        splits,
        splitMatchAmount: matchedSplitAmount(
          { amount: Number(row.amount), categoryId: row.categoryId ?? null },
          splits,
          splitFilter,
        ),
      };
    });
  }

  // GH #465 — the "By day" view asks for each day's totals with the page.
  // They cover the WHOLE day under the same filters (not just this page's
  // rows), so a day split across two pages shows its full total on both.
  if (params.get("dayTotals") === "1") {
    const dates = rawRows.map((r) => r.date);
    const dayTotals = await loadDayTotals(userId, filters, dates, matchedIds);
    return NextResponse.json({ data: decrypted, total, dayTotals });
  }

  return NextResponse.json({ data: decrypted, total });
}

/**
 * Resolve the entered/account-currency trilogy on a write payload.
 *
 * Branches:
 *  - enteredAmount + enteredCurrency provided → triangulate to account's
 *    currency, lock the rate. Refuses to write on source='fallback' so we
 *    don't silently store rate=1 for unsupported currencies.
 *  - enteredAmount alone (no enteredCurrency) → assume entered currency
 *    matches the account currency.
 *  - amount + currency provided (legacy callers) → mirror them as the
 *    entered side too with rate=1.
 *  - Neither → caller bug; rejected by Zod refine().
 */
async function resolveTxAmounts(
  data: {
    accountId?: number;
    currency?: string;
    amount?: number;
    enteredAmount?: number;
    enteredCurrency?: string;
    date?: string;
  },
  userId: string,
  isUpdate: boolean,
  currentTx?: {
    enteredCurrency?: string | null;
    enteredAmount?: number | null;
  }
): Promise<{
  ok: true;
  fields: {
    amount?: number;
    currency?: string;
    enteredAmount?: number;
    enteredCurrency?: string;
    enteredFxRate?: number;
  };
} | { ok: false; response: NextResponse }> {
  // For UPDATEs: only resolve if the user touched amount/entered fields.
  // Allow updates to date/payee/note/etc. without re-running FX.
  const touchedAmounts =
    data.amount !== undefined ||
    data.enteredAmount !== undefined ||
    data.enteredCurrency !== undefined ||
    data.currency !== undefined;
  if (isUpdate && !touchedAmounts) {
    return { ok: true, fields: {} };
  }

  // Need an account to know the settlement currency. For updates without
  // accountId in the payload, look up the existing tx's account.
  const accountId = data.accountId;
  if (accountId == null) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "accountId is required when amount or currency is being changed" },
        { status: 400 }
      ),
    };
  }
  const account = await getAccountById(accountId, userId);
  if (!account) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Account ${accountId} not found` },
        { status: 404 }
      ),
    };
  }
  const accountCurrency = account.currency.toUpperCase();
  const date = data.date ?? todayISO();

  // Path 1: caller gave us entered fields — triangulate.
  if (data.enteredAmount != null) {
    const enteredCurrency = (data.enteredCurrency ?? accountCurrency).toUpperCase();
    const conversion = await convertToAccountCurrency({
      enteredAmount: data.enteredAmount,
      enteredCurrency,
      accountCurrency,
      date,
      userId,
    });
    if (conversion.source === "fallback") {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: `No FX rate available for ${enteredCurrency}. Add a custom rate via Settings → Custom exchange rates first.`,
            code: "fx-currency-needs-override",
            currency: enteredCurrency,
          },
          { status: 409 }
        ),
      };
    }
    return {
      ok: true,
      fields: {
        amount: conversion.amount,
        currency: accountCurrency,
        enteredAmount: data.enteredAmount,
        enteredCurrency,
        enteredFxRate: conversion.enteredFxRate,
      },
    };
  }

  // Path 2: legacy caller — only `amount` (+ maybe `currency`). Treat the
  // recorded amount as both entered and account, with rate=1. If the caller
  // passed a currency that doesn't match the account, that's a cross-
  // currency entry without conversion (same as today's broken behavior); we
  // preserve it for back-compat but it will get flagged by tx_currency_audit.
  //
  // UPDATE (amount-only): when updating an existing cross-currency transaction
  // with only amount (no enteredAmount), keep the existing entered_amount and
  // recompute entered_fx_rate to stay consistent. Same-currency transactions
  // get entered_amount = amount, entered_fx_rate = 1.
  if (data.amount != null) {
    const currency = (data.currency ?? accountCurrency).toUpperCase();

    // For amount-only UPDATEs with cross-currency transactions: preserve entered_amount
    if (isUpdate && currentTx?.enteredCurrency && currentTx.enteredAmount != null) {
      const existingEnteredCurrency = currentTx.enteredCurrency.toUpperCase();
      const existingEnteredAmount = currentTx.enteredAmount;

      if (existingEnteredCurrency !== accountCurrency && existingEnteredAmount !== 0) {
        // Cross-currency case: keep entered_amount, recompute entered_fx_rate
        return {
          ok: true,
          fields: {
            amount: data.amount,
            currency,
            enteredAmount: existingEnteredAmount,
            enteredCurrency: existingEnteredCurrency,
            enteredFxRate: data.amount / existingEnteredAmount,
          },
        };
      }
    }

    // Same-currency case (or not an update): entered = amount with rate 1
    return {
      ok: true,
      fields: {
        amount: data.amount,
        currency,
        enteredAmount: data.amount,
        enteredCurrency: currency,
        enteredFxRate: 1,
      },
    };
  }

  return { ok: true, fields: {} };
}

export async function POST(request: NextRequest) {
  const auth = await requireEncryption(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json();
    const parsed = validateBody(body, postSchema);
    if (parsed.error) return parsed.error;
    const data = { ...parsed.data };

    const resolved = await resolveTxAmounts(data, auth.userId, false);
    if (!resolved.ok) return resolved.response;
    Object.assign(data, resolved.fields);

    // Cross-tenant FK guard (H-1) — verify the caller owns every FK id
    // supplied in the body BEFORE the resolver auto-creates anything or the
    // INSERT fires. `portfolioHoldingId` is checked when present; the name
    // resolver below scopes by `auth.userId` so the resolved-from-name path
    // can't cross tenants.
    await verifyOwnership(auth.userId, {
      accountIds: [data.accountId],
      categoryIds: [data.categoryId],
      holdingIds: data.portfolioHoldingId != null ? [data.portfolioHoldingId] : undefined,
    });

    // Resolve portfolioHolding name → portfolio_holdings.id when the caller
    // didn't supply the FK directly. Auto-creates a holding scoped to the
    // tx's account when missing — matches the import-pipeline behavior so
    // ad-hoc tx creation and bulk imports converge on the same FK.
    if (
      data.portfolioHoldingId == null &&
      data.portfolioHolding &&
      data.accountId != null
    ) {
      const resolver = await buildHoldingResolver(auth.userId, auth.dek);
      data.portfolioHoldingId =
        (await resolver.resolve(data.accountId, data.portfolioHolding)) ?? undefined;
    }
    // Phase 5: never persist the legacy text column. The FK is the source
    // of truth and the column is being dropped in a follow-up release.
    delete data.portfolioHolding;
    // FINLYNQ-97 — sign-vs-category check is advisory. Compute the message
    // BEFORE encryption / INSERT so it sees the post-resolve amount; row
    // lands regardless. A returned non-null error surfaces as `warning`
    // on the 201 body.
    const signWarn =
      data.amount != null
        ? await validateSignVsCategoryById(
            auth.userId,
            auth.dek,
            data.categoryId,
            Number(data.amount),
          )
        : null;
    const encrypted = encryptTxWrite(auth.dek, data);
    // Issue #28: hard-code the writer surface at the route boundary rather
    // than relying on the schema default. Defensive against a future writer
    // path that forgets to set it — every entry point is grep-discoverable.
    const tx = await createTransaction(auth.userId, { ...encrypted, source: "manual" }, auth.dek);
    invalidateUserTxCache(auth.userId);
    // Keep the Payee field's suggestion list current (never fails the save).
    await rememberPayee(auth.userId, auth.dek, data.payee, data.categoryId ?? null);
    // Portfolio lot tracking — open/close a lot when the row touches a
    // portfolio holding. Soft-fails internally; never blocks the REST
    // response on lot-side errors.
    if (tx && tx.portfolioHoldingId != null && tx.quantity != null && tx.quantity !== 0) {
      const ctx = await buildLotContext(auth.userId, auth.dek);
      await applyLotEffectsForTx(tx as TxRowForLots, ctx);
    }
    // Snapshot history is stale from this date forward. Investment rows stamp
    // the per-user investment marker; cash rows stamp the per-account cash
    // marker so the chart-load cash self-heal rebuilds ONLY this account from
    // this date forward (not full history across every cash account).
    if (tx && tx.portfolioHoldingId != null) {
      await markSnapshotsDirty(auth.userId, tx.date);
    } else if (tx && tx.accountId != null) {
      await markCashSnapshotsDirty(auth.userId, tx.accountId, tx.date);
    }
    return NextResponse.json(
      signWarn ? { ...tx, warning: signWarn.message } : tx,
      { status: 201 },
    );
  } catch (error: unknown) {
    if (error instanceof InvestmentHoldingRequiredError) {
      return NextResponse.json(
        { error: error.message, code: error.code, accountId: error.accountId },
        { status: 400 },
      );
    }
    if (error instanceof OwnershipError) {
      // 404 (not 403) — same shape as "not found" so the caller can't
      // distinguish "another user's id" from "non-existent id". H-1.
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    // Postgres FK violation — typically a stale categoryId / accountId /
    // portfolioHoldingId from a stale UI form. Map to 400 with a friendly
    // pointer instead of leaking the SQL error as a 500.
    if (isPgErrorCode(error, "23503")) {
      return NextResponse.json(
        { error: "Pick a valid account, category, and portfolio holding — one of them no longer exists.", code: "fk_violation" },
        { status: 400 },
      );
    }
    await logApiError("POST", "/api/transactions", error, auth.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to create transaction") }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireEncryption(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json();
    const parsed = validateBody(body, putSchema);
    if (parsed.error) return parsed.error;
    const { id, confirmReallocation, ...data } = parsed.data;

    // Portfolio edit-guard (Phase 2 of the operations refactor). When a
    // buy/transfer-in tx's opened lot has been sold or transferred out, the
    // guard reports the dependent closures.
    //   - Without confirmReallocation → keep the existing 409 affordance so
    //     the client can fetch the reallocation preview (FINLYNQ-176).
    //   - With confirmReallocation → re-plan the dependent closures against
    //     the post-edit inventory instead of refusing.
    const guard = await canEditPortfolioRow(auth.userId, id);
    const reallocate = !guard.allowed && confirmReallocation === true;
    const dependentCloseTxIds = guard.blockingClosureTxIds ?? [];
    if (!guard.allowed && !reallocate) {
      return NextResponse.json(
        {
          error: guard.reason,
          code: "portfolio_edit_blocked",
          blockingClosureTxIds: dependentCloseTxIds,
        },
        { status: 409 },
      );
    }

    // Transfer-leg guard (2026-10-07). Rewriting one leg's amount / account /
    // date / currency here leaves its partner leg as it was, so the pair stops
    // agreeing. Those edits belong on PUT /api/transactions/transfer, which
    // rewrites both legs together. Only applies while a partner leg actually
    // exists (an orphaned leg has nothing to fall out of step with), and only
    // to fields the patch CHANGES (see transferLegChanges).
    const leg = await db
      .select({
        linkId: schema.transactions.linkId,
        amount: schema.transactions.amount,
        accountId: schema.transactions.accountId,
        date: schema.transactions.date,
        currency: schema.transactions.currency,
        enteredAmount: schema.transactions.enteredAmount,
        enteredCurrency: schema.transactions.enteredCurrency,
      })
      .from(schema.transactions)
      .where(and(eq(schema.transactions.id, id), eq(schema.transactions.userId, auth.userId)))
      .get();
    if (leg?.linkId) {
      const changed = transferLegChanges(leg, data);
      if (changed.length > 0) {
        const partner = await db
          .select({ id: schema.transactions.id })
          .from(schema.transactions)
          .where(
            and(
              eq(schema.transactions.userId, auth.userId),
              eq(schema.transactions.linkId, leg.linkId),
              ne(schema.transactions.id, id),
            ),
          )
          .get();
        if (partner) {
          return NextResponse.json(
            {
              error: `This is one side of a transfer, so its ${changed.join(", ")} can't be changed on its own. Edit it as a transfer so both accounts stay in step.`,
              code: "transfer_leg_edit_refused",
              fields: changed,
              partnerTransactionId: partner.id,
            },
            { status: 409 },
          );
        }
      }
    }

    // Fetch current transaction's entered_* fields for amount-only update handling.
    // This is used by resolveTxAmounts to keep cross-currency transactions consistent
    // when only the amount is being updated.
    let currentTx: { enteredCurrency?: string | null; enteredAmount?: number | null } = {};
    if (data.amount !== undefined && data.enteredAmount === undefined && data.enteredCurrency === undefined) {
      const curr = await db
        .select({
          enteredCurrency: schema.transactions.enteredCurrency,
          enteredAmount: schema.transactions.enteredAmount,
        })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.id, id),
            eq(schema.transactions.userId, auth.userId),
          ),
        )
        .get();
      if (curr) currentTx = curr;
    }

    const resolved = await resolveTxAmounts(data, auth.userId, true, currentTx);
    if (!resolved.ok) return resolved.response;
    Object.assign(data, resolved.fields);

    // Cross-tenant FK guard (H-1). The transaction id itself is checked by
    // the SQL `eq(transactions.userId, ...)` in `updateTransaction`, but the
    // FK ids in the update body would otherwise re-attribute the row to
    // another user's account/category/holding.
    await verifyOwnership(auth.userId, {
      accountIds: data.accountId != null ? [data.accountId] : undefined,
      categoryIds: data.categoryId != null ? [data.categoryId] : undefined,
      // `null` is an explicit clear-the-FK; only verify positive ids.
      holdingIds:
        data.portfolioHoldingId != null && data.portfolioHoldingId > 0
          ? [data.portfolioHoldingId]
          : undefined,
    });

    // Same name→id resolution as POST. Only runs when caller passed a name
    // without explicitly supplying (or nulling) the FK.
    if (
      data.portfolioHoldingId === undefined &&
      data.portfolioHolding &&
      data.accountId != null
    ) {
      const resolver = await buildHoldingResolver(auth.userId, auth.dek);
      data.portfolioHoldingId =
        (await resolver.resolve(data.accountId, data.portfolioHolding)) ?? undefined;
    }
    // Phase 5: never persist the legacy text column.
    delete data.portfolioHolding;
    // FINLYNQ-97 — sign-vs-category check is advisory on PUT too. Compute
    // the post-merge amount + category by falling back to the existing
    // row's values when the patch doesn't touch them, then validate.
    // The row is updated either way; a non-null result is attached as
    // `warning` on the 200 body.
    let signWarn: { message: string } | null = null;
    if (data.amount !== undefined || data.categoryId !== undefined) {
      const current = await db
        .select({
          amount: schema.transactions.amount,
          categoryId: schema.transactions.categoryId,
        })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.id, id),
            eq(schema.transactions.userId, auth.userId),
          ),
        )
        .get();
      if (current) {
        const postAmount =
          data.amount !== undefined ? data.amount : current.amount;
        const postCategoryId =
          data.categoryId !== undefined ? data.categoryId : current.categoryId;
        if (postAmount != null) {
          signWarn = await validateSignVsCategoryById(
            auth.userId,
            auth.dek,
            postCategoryId,
            Number(postAmount),
          );
        }
      }
    }
    // Capture the PRE-EDIT position so a date-moved-later or cross-account edit
    // dirties the OLD (account, date) too — otherwise stamping only the new date
    // misses the day the row LEFT. LEAST coalescing makes double-stamping safe.
    let preEditCash: { accountId: number; date: string } | null = null;
    let preEditInvestmentDate: string | null = null;
    try {
      const before = await db
        .select({
          accountId: schema.transactions.accountId,
          date: schema.transactions.date,
          portfolioHoldingId: schema.transactions.portfolioHoldingId,
        })
        .from(schema.transactions)
        .where(
          and(
            eq(schema.transactions.id, id),
            eq(schema.transactions.userId, auth.userId),
          ),
        )
        .get();
      if (before) {
        if (before.portfolioHoldingId != null) {
          preEditInvestmentDate = before.date;
        } else if (before.accountId != null) {
          preEditCash = { accountId: before.accountId, date: before.date };
        }
      }
    } catch {
      /* best-effort — never block the edit */
    }
    // A CHANGED payee joins the suggestion list; read before the row changes.
    await rememberPayeeIfChanged(auth.userId, auth.dek, id, data.payee, data.categoryId ?? null);
    const encrypted = encryptTxWrite(auth.dek, data);
    const tx = await updateTransaction(id, auth.userId, encrypted, auth.dek);
    invalidateUserTxCache(auth.userId);
    if (reallocate) {
      // FINLYNQ-176 — the edited buy/transfer-in had dependent closures.
      // Re-plan them against the post-edit inventory (strict, all-or-nothing):
      // reverse dependents + target, redo the edited target, re-close each
      // dependent (FIFO + auto-short). Throws on any error → 500 rollback.
      await replanLotsAfterMutation(
        auth.userId,
        { op: "edit", targetTxId: id, dependentCloseTxIds },
        { dryRun: false, dek: auth.dek },
      );
    } else {
      // Portfolio lot tracking — UPDATE may have changed quantity / amount /
      // category / holding, so the conservative move is reverse + redo.
      // Pure-metadata edits (note / payee / tags / date) still spend the
      // reverse cycle, but reverseLotsForDeleteHook is a no-op when there
      // are no lots tied to this tx.
      await reverseLotsForDeleteHook(auth.userId, id);
      if (tx && tx.portfolioHoldingId != null && tx.quantity != null && tx.quantity !== 0) {
        const ctx = await buildLotContext(auth.userId, auth.dek);
        await applyLotEffectsForTx(tx as TxRowForLots, ctx);
      }
    }
    // Snapshot history is stale from this date forward (a back-dated edit can
    // move the affected date earlier than today). Stamp the NEW position's
    // marker, plus the PRE-EDIT position's marker so a date/account move dirties
    // both ends. Investment → per-user marker; cash → per-account marker.
    if (tx && tx.portfolioHoldingId != null) {
      await markSnapshotsDirty(auth.userId, tx.date);
    } else if (tx && tx.accountId != null) {
      await markCashSnapshotsDirty(auth.userId, tx.accountId, tx.date);
    }
    if (preEditInvestmentDate) {
      await markSnapshotsDirty(auth.userId, preEditInvestmentDate);
    }
    if (preEditCash) {
      await markCashSnapshotsDirty(auth.userId, preEditCash.accountId, preEditCash.date);
    }
    // GH #474 — editing a synced row counts as reviewing it. Best effort: a
    // failure here must not fail a saved edit.
    await markTransactionsReviewed(auth.userId, [id]).catch(() => 0);
    return NextResponse.json(
      signWarn ? { ...tx, warning: signWarn.message } : tx,
    );
  } catch (error: unknown) {
    if (error instanceof InvestmentHoldingRequiredError) {
      return NextResponse.json(
        { error: error.message, code: error.code, accountId: error.accountId },
        { status: 400 },
      );
    }
    if (error instanceof OwnershipError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (isPgErrorCode(error, "23503")) {
      return NextResponse.json(
        { error: "Pick a valid account, category, and portfolio holding — one of them no longer exists.", code: "fk_violation" },
        { status: 400 },
      );
    }
    await logApiError("PUT", "/api/transactions", error, auth.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to update transaction") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  // DELETE doesn't need the DEK — IDs and user-scope only.
  const auth = await requireAuth(request);
  if (!auth.authenticated) return auth.response;
  const { userId } = auth.context;
  const params = request.nextUrl.searchParams;
  const id = parseInt(params.get("id") ?? "0");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  // FINLYNQ-176 — `?confirmReallocation=1` opts into warn-and-reallocate
  // instead of the hard `portfolio_edit_blocked` 409.
  const confirmReallocation = params.get("confirmReallocation") === "1";

  // Thin wrapper (2026-07-30): expansion, edit-guard, lot reversal, the
  // single-statement delete, the dirty markers and the tx-cache invalidation
  // all live in `deleteTransactionsCascade` so the bulk / MCP / stdio delete
  // paths get identical semantics. Only the HTTP shaping stays here.
  try {
    const outcome = await deleteTransactionsCascade(userId, [id], {
      setAsideAutoBankRows: true,
      confirmReallocation,
      requireAllSeeds: true,
    });
    if (!outcome.ok) {
      if (outcome.reason === "not_found") {
        return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
      }
      // FINLYNQ-176 — keep the 409 affordance so the client can fetch the
      // reallocation preview before retrying with ?confirmReallocation=1.
      return NextResponse.json(
        {
          error: outcome.message,
          code: "portfolio_edit_blocked",
          blockingClosureTxIds: outcome.blockingClosureTxIds,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({
      success: true,
      deletedIds: outcome.deletedIds,
      cascaded: outcome.cascaded,
      ...(outcome.reallocated.length > 0 ? { reallocated: outcome.reallocated } : {}),
    });
  } catch (error: unknown) {
    await logApiError("DELETE", "/api/transactions", error, userId);
    return NextResponse.json(
      { error: safeErrorMessage(error, "Failed to delete transaction") },
      { status: 500 },
    );
  }
}
