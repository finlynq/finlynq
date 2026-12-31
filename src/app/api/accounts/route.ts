import { NextRequest, NextResponse } from "next/server";
import { getAccounts, getAccountById, createAccount, updateAccount, deleteAccount } from "@/lib/queries";
import { requireAuth } from "@/lib/auth/require-auth";
import { requireEncryption } from "@/lib/auth/require-encryption";
import { z } from "zod";
import { validateBody, nothingToUpdate, safeErrorMessage, logApiError } from "@/lib/validate";
import {
  buildNameFields,
  decryptNamedRows,
  decryptOptional,
  encryptOptional,
} from "@/lib/crypto/encrypted-columns";
import { backfillInvestmentAccount } from "@/lib/investment-account";
import { MAX_REASONABLE_AMOUNT } from "@/lib/utils/number";
import { currencyCodeSchema, UNKNOWN_CURRENCY_MESSAGE } from "@/lib/schemas/currency-code";
import { isKnownCurrencyCode } from "@/lib/fx/supported-currencies";
import { isPgErrorCode, pgErrorConstraint } from "@/lib/db-utils";
import { db } from "@/db";
import {
  getAccountDeleteBlockers,
  accountDeleteBlockedMessage,
} from "@/lib/accounts/delete-blockers";

/**
 * Account names are unique per user via the `accounts_user_name_lookup_uniq`
 * index over the name_lookup HMAC. Creating or renaming onto an existing name
 * is ordinary user behaviour, not a server fault — without this it escaped as a
 * raw 23505 ("Failed query: insert into \"accounts\" …") and the user got an
 * opaque 500 (prod `diagnostics_log` 2026-10-28 20:13, a EUR investment
 * account). Same shape as the categories route's `duplicateNameResponse`.
 */
function duplicateNameResponse(error: unknown): NextResponse | null {
  if (!isPgErrorCode(error, "23505")) return null;
  const constraint = pgErrorConstraint(error);
  if (constraint && constraint !== "accounts_user_name_lookup_uniq") return null;
  return NextResponse.json(
    { error: "An account with this name already exists. Pick a different name." },
    { status: 409 },
  );
}

// GH #493: in the account's currency; null = no limit. Same bounds as the form.
const creditLimitSchema = z.number().positive().max(MAX_REASONABLE_AMOUNT).nullable().optional();
// GH #510: day of the month a card's payment is due; null = not set.
const paymentDueDaySchema = z.number().int().min(1).max(31).nullable().optional();

/**
 * `accounts.note` is DEK-encrypted at rest (USER_ENCRYPTED_COLUMNS; the login
 * sweep upgrades legacy plaintext). Every response carries it decrypted, so
 * the account dialog and the Accounts list never show `v1:` ciphertext.
 */
function withPlainNote<T extends { note?: string | null }>(row: T, dek: Buffer | null): T {
  return row.note ? { ...row, note: decryptOptional(dek, row.note) } : row;
}

const postSchema = z.object({
  name: z.string(),
  type: z.string(),
  group: z.string(),
  currency: currencyCodeSchema,
  note: z.string().optional(),
  alias: z.string().max(64).trim().optional(),
  isInvestment: z.boolean().optional(),
  creditLimit: creditLimitSchema,
  paymentDueDay: paymentDueDaySchema,
});

const putSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  type: z.string().optional(),
  group: z.string().optional(),
  currency: z.string().optional(),
  note: z.string().optional(),
  archived: z.boolean().optional(),
  alias: z.string().max(64).trim().nullable().optional(),
  isInvestment: z.boolean().optional(),
  // GH #477: counts toward the emergency fund (null = automatic).
  emergencyFund: z.boolean().nullable().optional(),
  creditLimit: creditLimitSchema,
  paymentDueDay: paymentDueDaySchema,
});

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request); if (!auth.authenticated) return auth.response;
  try {
    const includeArchived = request.nextUrl.searchParams.get("includeArchived") === "1";
    const rows = await getAccounts(auth.context.userId, { includeArchived });
    // Stream D: decrypt name + alias from *_ct columns when a DEK is in cache,
    // else fall back to plaintext columns (pre-backfill or degraded session).
    const data = decryptNamedRows(rows, auth.context.dek, {
      nameCt: "name",
      aliasCt: "alias",
    }).map((row) => withPlainNote(row, auth.context.dek));
    return NextResponse.json(data);
  } catch (error: unknown) {
    await logApiError("GET", "/api/accounts", error, auth.context.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to load accounts") }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  // requireEncryption, not requireAuth: this handler calls buildNameFields,
  // which returns {} for a null DEK — the row would persist with NULL
  // name_ct/name_lookup and be permanently nameless (review 2026-07-30 #7).
  const auth = await requireEncryption(request); if (!auth.ok) return auth.response;
  const { userId, dek } = auth;
  try {
    const body = await request.json();
    const parsed = validateBody(body, postSchema);
    if (parsed.error) return parsed.error;
    const { alias, name, note, ...rest } = parsed.data;
    const normalizedAlias = alias ? alias : null;
    const enc = buildNameFields(dek, { name, alias: normalizedAlias });
    // Stream D Phase 4 — plaintext `name`/`alias` columns dropped. Only the
    // `*_ct`/`*_lookup` siblings get persisted via `enc`.
    const account = await createAccount(userId, {
      ...rest,
      ...(note !== undefined ? { note: encryptOptional(dek, note) ?? "" } : {}),
      ...enc,
    });
    // When the user creates an account already flagged investment, ensure
    // the per-account Cash holding exists so the constraint is satisfiable
    // out of the gate. No transactions to reassign on a fresh account.
    if (rest.isInvestment === true && account?.id != null) {
      try {
        await backfillInvestmentAccount(userId, account.id, dek);
      } catch (e) {
        // Backfill failure shouldn't undo the account creation — log only.
        await logApiError("POST-backfill", "/api/accounts", e, userId);
      }
    }
    return NextResponse.json(account ? withPlainNote(account, dek) : account, { status: 201 });
  } catch (error: unknown) {
    const duplicate = duplicateNameResponse(error);
    if (duplicate) return duplicate;
    await logApiError("POST", "/api/accounts", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to create account") }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  // requireEncryption — buildNameFields(null) yields {}, so a rename would
  // silently no-op while the request reported success (review 2026-07-30 #7).
  const auth = await requireEncryption(request); if (!auth.ok) return auth.response;
  const { userId, dek } = auth;
  try {
    const body = await request.json();
    const parsed = validateBody(body, putSchema);
    if (parsed.error) return parsed.error;
    const empty = nothingToUpdate(parsed.data, putSchema);
    if (empty) return empty;
    const { id, alias, name, note, ...data } = parsed.data;
    // A changed currency must be a real code. An unchanged one is let through,
    // so an account stored with a bad code before this check can still be renamed.
    if (data.currency !== undefined) {
      data.currency = data.currency.trim().toUpperCase();
      if (!isKnownCurrencyCode(data.currency)) {
        const before = await getAccountById(id, userId);
        if (!before) return NextResponse.json({ error: "Account not found" }, { status: 404 });
        if (before.currency.toUpperCase() !== data.currency) {
          return NextResponse.json({ error: UNKNOWN_CURRENCY_MESSAGE }, { status: 400 });
        }
      }
    }
    // Stream D Phase 4 — plaintext `name`/`alias` are NOT in the schema.
    // Strip them from the update set; only the encrypted siblings persist.
    const normalizedAlias = alias === undefined ? undefined : (alias ? alias : null);
    const toEncrypt: Record<string, string | null | undefined> = {};
    if (name !== undefined) toEncrypt.name = name;
    if (normalizedAlias !== undefined) toEncrypt.alias = normalizedAlias;
    const enc = buildNameFields(dek, toEncrypt);
    const normalized = note === undefined ? data : { ...data, note: encryptOptional(dek, note) ?? "" };
    // Detect false → true flip on isInvestment so we can run the backfill
    // (Cash holding + null-FK reassignment) in the same request.
    let needsInvestmentBackfill = false;
    if (normalized.isInvestment === true) {
      const before = await getAccountById(id, userId);
      if (before && before.isInvestment === false) needsInvestmentBackfill = true;
    }
    const account = await updateAccount(id, userId, { ...normalized, ...enc });
    if (!account) return NextResponse.json({ error: "Account not found" }, { status: 404 });
    if (needsInvestmentBackfill) {
      try {
        await backfillInvestmentAccount(userId, id, dek);
      } catch (e) {
        // Surface the backfill failure rather than leaving the user with a
        // freshly-flagged account whose existing rows still violate the
        // constraint. The flag flip already committed; the error tells
        // them to retry or investigate.
        await logApiError("PUT-backfill", "/api/accounts", e, userId);
        return NextResponse.json(
          {
            error: "Account flagged as investment, but the cash-holding backfill failed. Existing transactions in this account may not yet satisfy the constraint — retry the toggle or contact support.",
          },
          { status: 500 },
        );
      }
    }
    return NextResponse.json(withPlainNote(account, dek));
  } catch (error: unknown) {
    const duplicate = duplicateNameResponse(error);
    if (duplicate) return duplicate;
    await logApiError("PUT", "/api/accounts", error, userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to update account") }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request); if (!auth.authenticated) return auth.response;
  try {
    const idParam = request.nextUrl.searchParams.get("id");
    const id = idParam ? Number(idParam) : NaN;
    if (!Number.isFinite(id)) return NextResponse.json({ error: "id is required" }, { status: 400 });
    // Pre-check the ten ON DELETE NO ACTION referents, so the caller is told
    // what is actually in the way and the doomed DELETE never reaches Postgres
    // (every attempt lands in `diagnostics_log` as a db_error).
    const blockers = await getAccountDeleteBlockers(db, auth.context.userId, id);
    if (blockers.length > 0) {
      return NextResponse.json({ error: accountDeleteBlockedMessage(blockers) }, { status: 409 });
    }
    await deleteAccount(id, auth.context.userId);
    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    // Backstop for the race where a linked row appears between the pre-check
    // above and the DELETE.
    if (isPgErrorCode(error, "23503")) {
      return NextResponse.json(
        { error: "This account still has transactions or other records linked to it. Archive it instead, or remove the related records first." },
        { status: 409 },
      );
    }
    await logApiError("DELETE", "/api/accounts", error, auth.context.userId);
    return NextResponse.json({ error: safeErrorMessage(error, "Failed to delete account") }, { status: 500 });
  }
}
