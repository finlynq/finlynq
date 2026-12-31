/**
 * Database queries for authentication (PostgreSQL-only mode).
 *
 * These queries operate on the users and password_reset_tokens tables.
 *
 * All functions are async for PostgreSQL Drizzle adapter via the db proxy.
 */

import { db } from "@/db";
import type { DrizzleDb } from "@/db";
import * as pgSchema from "@/db/schema-pg";
import { eq, count, sql, inArray, and, isNull } from "drizzle-orm";
import { normalizeDbRows } from "@/lib/db-utils";
import type { TableColFilter } from "@/lib/table-filters";
import crypto from "crypto";

/** Returns the PostgreSQL schema tables */
function getSchema(): typeof pgSchema {
  return pgSchema;
}

/**
 * The transaction handle passed to a `db.transaction(async (tx) => …)`
 * callback — derived from the Drizzle client so extracted transaction-scoped
 * helpers (e.g. `deleteAllUserDataTx`) can be typed without re-declaring it.
 */
type TxClient = Parameters<Parameters<DrizzleDb["transaction"]>[0]>[0];

// ─── User queries ────────────────────────────────────────────────────────────

export interface CreateUserInput {
  /** Required. Lowercased + validated by the caller (see lib/auth/username.ts). */
  username: string;
  /** Optional recovery channel. When omitted, no welcome / verify mail is sent. */
  email?: string;
  passwordHash: string;
  displayName?: string;
  /** Base64 envelope components. Required on new accounts; see lib/crypto/envelope.ts. */
  kekSalt: string;
  dekWrapped: string;
  dekWrappedIv: string;
  dekWrappedTag: string;
}

export async function createUser(input: CreateUserInput) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // Only generate a verify token when there's an email to verify. Username-only
  // accounts have nothing to verify (no recovery channel by design).
  let emailVerifyToken: string | null = null;
  let emailVerifyTokenHash: string | null = null;
  if (input.email) {
    // Finding #10 — generate a raw verify token and store only its SHA-256 hash.
    emailVerifyToken = crypto.randomBytes(32).toString("hex");
    emailVerifyTokenHash = crypto
      .createHash("sha256")
      .update(emailVerifyToken)
      .digest("hex");
  }

  await db.insert(getSchema().users)
    .values({
      id,
      username: input.username,
      email: input.email ?? null,
      passwordHash: input.passwordHash,
      displayName: input.displayName ?? null,
      role: "user",
      emailVerified: 0,
      emailVerifyToken: emailVerifyTokenHash,
      mfaEnabled: 0,
      mfaSecret: null,
      onboardingComplete: 0,
      plan: "free",
      planExpiresAt: null,
      kekSalt: input.kekSalt,
      dekWrapped: input.dekWrapped,
      dekWrappedIv: input.dekWrappedIv,
      dekWrappedTag: input.dekWrappedTag,
      encryptionV: 1,
      createdAt: now,
      updatedAt: now,
    });

  return { id, username: input.username, email: input.email ?? null, emailVerifyToken };
}

/**
 * Change a user's recovery email and reset its verified state. Stores the
 * SHA-256 hash of a fresh verify token (raw token mailed by the caller, see
 * createUser / verifyUserEmail for the same Finding #10 contract). Pass a null
 * tokenHash only if no verification is being sent.
 */
export async function updateUserEmail(
  userId: string,
  email: string,
  emailVerifyTokenHash: string | null,
) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({
      email,
      emailVerified: 0,
      emailVerifyToken: emailVerifyTokenHash,
      updatedAt: now,
    })
    .where(eq(getSchema().users.id, userId));
}

export async function getUserByEmail(email: string) {
  // Case-insensitive lookup so 'Foo@x.com' and 'foo@x.com' resolve to the same
  // row; matches the partial unique index on lower(email).
  const rows = await db
    .select()
    .from(getSchema().users)
    .where(sql`lower(${getSchema().users.email}) = lower(${email})`);
  return rows[0] ?? null;
}

export async function getUserByUsername(username: string) {
  const rows = await db
    .select()
    .from(getSchema().users)
    .where(sql`lower(${getSchema().users.username}) = lower(${username})`);
  return rows[0] ?? null;
}

/**
 * Login lookup helper: accepts a username OR an email and returns the user
 * row. Username-shaped and email-shaped strings overlap (usernames are
 * allowed to contain '@' and '.'), so a single SQL query checks both columns
 * via `lower(username) = ? OR lower(email) = ?`. The cross-column collision
 * rule enforced by isIdentifierClaimed at signup ensures this lookup is
 * unambiguous: a single string can match at most one user.
 *
 * Finding C-6 (2026-05-07) — collapsed two sequential queries into one. The
 * old "check username first, fall back to email" pattern was a timing oracle:
 * username-shaped identifiers returned in ~1 query of latency, email-shaped
 * identifiers returned in ~2. Combined with C-6's username-check enumeration
 * fix this closes the wall-clock side channel on `getUserByIdentifier`.
 */
export async function getUserByIdentifier(identifier: string) {
  const trimmed = identifier.trim();
  if (trimmed.length === 0) return null;
  const u = getSchema().users;
  const rows = await db
    .select()
    .from(u)
    .where(
      sql`lower(${u.username}) = lower(${trimmed}) OR lower(${u.email}) = lower(${trimmed})`
    )
    .limit(1);
  return rows[0] ?? null;
}

/**
 * True if `value` is already claimed by any user, in either the username or
 * email column (case-insensitive). Used by the register route to prevent a
 * new signup from picking a username that matches another user's email (or
 * an email that matches another user's username), which would otherwise
 * create a non-unique login lookup.
 */
export async function isIdentifierClaimed(value: string): Promise<boolean> {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  const u = getSchema().users;
  const rows = await db
    .select({ id: u.id })
    .from(u)
    .where(
      sql`lower(${u.username}) = lower(${trimmed}) OR lower(${u.email}) = lower(${trimmed})`
    )
    .limit(1);
  return rows.length > 0;
}

export async function getUserById(id: string) {
  const rows = await db
    .select()
    .from(getSchema().users)
    .where(eq(getSchema().users.id, id));
  return rows[0] ?? null;
}

/**
 * Grace migration: attach an envelope-encryption DEK to an existing account
 * that predates the encryption rollout. Called from the login handler after
 * password verification succeeds but the user row has no DEK columns.
 */
export async function promoteUserToEncryption(
  userId: string,
  wrap: { kekSalt: string; dekWrapped: string; dekWrappedIv: string; dekWrappedTag: string }
) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({
      kekSalt: wrap.kekSalt,
      dekWrapped: wrap.dekWrapped,
      dekWrappedIv: wrap.dekWrappedIv,
      dekWrappedTag: wrap.dekWrappedTag,
      encryptionV: 1,
      updatedAt: now,
    })
    .where(eq(getSchema().users.id, userId));
}

export async function updateUserPassword(userId: string, passwordHash: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({ passwordHash, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

/**
 * Atomically update password hash AND the re-wrapped DEK envelope.
 * Used for password change: the DEK stays the same, only its wrapper changes.
 */
export async function updateUserPasswordAndWrap(
  userId: string,
  passwordHash: string,
  wrap: { kekSalt: string; dekWrapped: string; dekWrappedIv: string; dekWrappedTag: string }
) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({
      passwordHash,
      kekSalt: wrap.kekSalt,
      dekWrapped: wrap.dekWrapped,
      dekWrappedIv: wrap.dekWrappedIv,
      dekWrappedTag: wrap.dekWrappedTag,
      updatedAt: now,
    })
    .where(eq(getSchema().users.id, userId));
}

export async function enableUserMfa(userId: string, mfaSecret: string, dek: Buffer) {
  const { encryptField } = await import("@/lib/crypto/envelope");
  const now = new Date().toISOString();
  // Encrypt the TOTP seed under the user's DEK. A DB dump alone no longer
  // reveals the MFA secret; verification requires the user's live session DEK.
  const encrypted = encryptField(dek, mfaSecret);
  await db.update(getSchema().users)
    .set({ mfaEnabled: 1, mfaSecret: encrypted, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

export async function disableUserMfa(userId: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({ mfaEnabled: 0, mfaSecret: null, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

/** Record a successful login: bump the counter and stamp the timestamp. */
export async function recordSuccessfulLogin(userId: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({
      loginCount: sql`${getSchema().users.loginCount} + 1`,
      lastLoginAt: now,
    })
    .where(eq(getSchema().users.id, userId));
}

// FINLYNQ-166 — the throttled last-active bump lives in lib/auth/last-active.ts
// (bumpLastActive), wired from requireAuth (web + pf_ API key) and
// validateOauthToken (OAuth/MCP). It is intentionally NOT here to avoid a
// queries.ts ↔ require-auth.ts import cycle.

// ─── Password reset token queries ───────────────────────────────────────────

export async function createPasswordResetToken(userId: string, tokenHash: string, expiresAt: string) {
  const now = new Date().toISOString();
  await db.insert(getSchema().passwordResetTokens)
    .values({ userId, tokenHash, expiresAt, createdAt: now });
}

export async function getPasswordResetToken(tokenHash: string) {
  const rows = await db
    .select()
    .from(getSchema().passwordResetTokens)
    .where(eq(getSchema().passwordResetTokens.tokenHash, tokenHash));
  return rows[0] ?? null;
}

export async function markResetTokenUsed(tokenHash: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().passwordResetTokens)
    .set({ usedAt: now })
    .where(eq(getSchema().passwordResetTokens.tokenHash, tokenHash));
}

/**
 * Finding C-7 (2026-05-07) — count this user's unused, unexpired reset
 * tokens issued within the given window. Used to gate per-user reset-request
 * rate limits (3/hr, 10/day) on top of the existing per-IP bucket. Bounds a
 * distributed mailbomb against a single recipient.
 */
export async function countActiveResetTokensSince(userId: string, sinceMs: number): Promise<number> {
  const s = getSchema();
  const sinceIso = new Date(Date.now() - sinceMs).toISOString();
  const rows = await db
    .select({ total: count() })
    .from(s.passwordResetTokens)
    .where(
      sql`${s.passwordResetTokens.userId} = ${userId}
          AND ${s.passwordResetTokens.createdAt} >= ${sinceIso}`
    );
  return rows[0]?.total ?? 0;
}

/**
 * Finding C-7 (2026-05-07) — mark every existing unused, unexpired reset
 * token for this user as used. Called when a fresh token is issued so the
 * outstanding-tokens-per-user count stays bounded. Without this, a single
 * user could amass dozens of simultaneously-valid tokens (each independently
 * useful for account takeover if any single email is intercepted).
 */
export async function markStaleResetTokensUsed(userId: string): Promise<void> {
  const s = getSchema();
  const nowIso = new Date().toISOString();
  await db.update(s.passwordResetTokens)
    .set({ usedAt: nowIso })
    .where(
      sql`${s.passwordResetTokens.userId} = ${userId}
          AND ${s.passwordResetTokens.usedAt} IS NULL
          AND ${s.passwordResetTokens.expiresAt} > ${nowIso}`
    );
}

// ─── Email verification queries ─────────────────────────────────────────────

export async function verifyUserEmail(token: string) {
  const now = new Date().toISOString();
  // Finding #10 — stored column is a SHA-256 of the raw token.
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const rows = await db
    .select()
    .from(getSchema().users)
    .where(eq(getSchema().users.emailVerifyToken, tokenHash));

  const user = rows[0] ?? null;
  if (!user) return null;

  await db.update(getSchema().users)
    .set({ emailVerified: 1, emailVerifyToken: null, updatedAt: now })
    .where(eq(getSchema().users.id, user.id));

  return user;
}

// ─── Onboarding queries ─────────────────────────────────────────────────────

export async function completeOnboarding(userId: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({ onboardingComplete: 1, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

// ─── Admin queries (managed edition) ────────────────────────────────────────

export async function listUsers(options: { limit?: number; offset?: number } = {}) {
  const { limit = 50, offset = 0 } = options;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = getSchema() as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (db as any)
    .select({
      id: s.users.id,
      username: s.users.username,
      email: s.users.email,
      displayName: s.users.displayName,
      role: s.users.role,
      emailVerified: s.users.emailVerified,
      mfaEnabled: s.users.mfaEnabled,
      onboardingComplete: s.users.onboardingComplete,
      plan: s.users.plan,
      planExpiresAt: s.users.planExpiresAt,
      loginCount: s.users.loginCount,
      lastLoginAt: s.users.lastLoginAt,
      lastActiveAt: s.users.lastActiveAt,
      createdAt: s.users.createdAt,
      updatedAt: s.users.updatedAt,
    })
    .from(s.users)
    .limit(limit)
    .offset(offset) as Promise<{ id: string; username: string | null; email: string | null; displayName: string | null; role: string; emailVerified: number | boolean; mfaEnabled: number | boolean; onboardingComplete: number | boolean; plan: string; planExpiresAt: string | null; loginCount: number; lastLoginAt: string | null; lastActiveAt: string | Date | null; createdAt: string; updatedAt: string }[]>;
}

export async function getUserCount() {
  const rows = await db.select({ total: count() }).from(getSchema().users);
  return rows[0]?.total ?? 0;
}

// ─── Admin users table: server-side pagination + sort + filter ───────────────
//
// The admin users screen pages, sorts and filters SERVER-side. `listUsers`
// above stays as-is for callers that just want a bounded dump (e.g. the stats
// route); everything the admin table needs goes through `listUsersPage`, which
// returns the page AND its matching total from ONE code path so the two can
// never disagree. Paging with a filtered list but an unfiltered COUNT is
// exactly the "50 of 53" class of bug this replaced.

/**
 * Active span, in whole days, as SQL — the elapsed time from signup to last
 * recorded activity. Mirrors `spanDays` in `@/lib/auth/activity-span`; the two
 * MUST agree or a server-side filter would contradict the number rendered in
 * the row.
 *
 * Three load-bearing details:
 *  - `created_at` is a **text** column (ISO strings) while `last_active_at` is
 *    `timestamptz`, so the subtraction needs an explicit cast. Verified against
 *    pf_dev: 0 of 27 rows fail the ISO shape, so the cast cannot throw.
 *  - NULL `last_active_at` (never authenticated) COALESCEs to 0, so those users
 *    always render and always match a bucket instead of vanishing.
 *  - GREATEST(…, 0) clamps clock skew / backdated rows to 0 rather than
 *    surfacing a negative span.
 *
 * References `users` as `u` — every query below aliases it that way.
 *
 * Built LAZILY (a function, not a module-level const). Calling `sql` at module
 * scope makes importing this file — and anything that transitively imports it,
 * e.g. require-admin.ts — fail outright under a test that mocks `drizzle-orm`
 * without re-exporting `sql`.
 */
function activeSpanSql() {
  return sql`COALESCE(GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (u.last_active_at - u.created_at::timestamptz)) / 86400)), 0)::int`;
}

/**
 * Whitelist of sortable columns. The ONLY way a sort key reaches the query: the
 * client sends a key, it is checked against this list, and an unknown key is
 * rejected by the route. No user-supplied string is ever interpolated into SQL.
 *
 * Kept as plain data (no `sql` calls) so `isUserSortKey` — which the route needs
 * for validation — stays evaluable without a live drizzle module.
 */
const USER_SORT_KEY_LIST = [
  "user",
  "role",
  "plan",
  "verified",
  "mfa",
  "txns",
  "lastActive",
  "joined",
  "span",
] as const;

export type UserSortKey = (typeof USER_SORT_KEY_LIST)[number];

export const USER_SORT_KEYS: readonly UserSortKey[] = USER_SORT_KEY_LIST;

export function isUserSortKey(value: unknown): value is UserSortKey {
  return (
    typeof value === "string" &&
    (USER_SORT_KEY_LIST as readonly string[]).includes(value)
  );
}

/**
 * The SQL expression a sort key orders by. Exhaustive over `UserSortKey` — the
 * switch has no default, so adding a key without an expression is a type error.
 *
 * `lastActive` coalesces NULL to the epoch so never-active users sort as the
 * least-recently-active — matching `compareLastActive` in `@/lib/auth/dormancy`
 * (Postgres would otherwise sort NULLs last on ASC, flipping them to the top).
 */
function userSortSql(key: UserSortKey) {
  switch (key) {
    case "user":
      return sql`lower(COALESCE(NULLIF(u.display_name, ''), NULLIF(u.username, ''), NULLIF(u.email, ''), ''))`;
    case "role":
      return sql`u.role`;
    case "plan":
      return sql`u.plan`;
    case "verified":
      return sql`u.email_verified`;
    case "mfa":
      return sql`u.mfa_enabled`;
    case "txns":
      return sql`COALESCE(tx.total, 0)`;
    case "lastActive":
      return sql`COALESCE(u.last_active_at, 'epoch'::timestamptz)`;
    case "joined":
      return sql`u.created_at::timestamptz`;
    case "span":
      return activeSpanSql();
  }
}

/** Default ordering when the caller names none: newest signups first. */
const DEFAULT_USER_SORT: UserSortKey = "joined";

/**
 * Per-column filter → SQL predicate. Columns absent from this map are not
 * filterable and are IGNORED rather than erroring, so a stale saved filter for
 * a removed column degrades to "no filter" instead of a hard failure.
 *
 * Text search spans the three identity columns the User cell can render, so
 * filtering "User" finds a row by display name, username OR email — matching
 * what the cell actually shows.
 */
function userFilterSql(f: TableColFilter) {
  switch (f.columnId) {
    case "user": {
      if (f.type !== "text") return null;
      const needle = `%${f.value.trim().toLowerCase()}%`;
      return sql`(lower(COALESCE(u.display_name, '')) LIKE ${needle} OR lower(COALESCE(u.username, '')) LIKE ${needle} OR lower(COALESCE(u.email, '')) LIKE ${needle})`;
    }
    case "role":
      return f.type === "enum" ? sql`u.role IN ${f.values}` : null;
    case "plan":
      return f.type === "enum" ? sql`u.plan IN ${f.values}` : null;
    case "verified":
      return f.type === "enum"
        ? sql`u.email_verified IN ${f.values.map((v) => (v === "1" ? 1 : 0))}`
        : null;
    case "mfa":
      return f.type === "enum"
        ? sql`u.mfa_enabled IN ${f.values.map((v) => (v === "1" ? 1 : 0))}`
        : null;
    case "txns":
      return f.type === "numeric"
        ? numericPredicate(sql`COALESCE(tx.total, 0)`, f)
        : null;
    case "span":
      return f.type === "numeric" ? numericPredicate(activeSpanSql(), f) : null;
    case "lastActive":
      return f.type === "date" ? datePredicate(sql`u.last_active_at`, f) : null;
    case "joined":
      return f.type === "date"
        ? datePredicate(sql`u.created_at::timestamptz`, f)
        : null;
    default:
      return null;
  }
}

function numericPredicate(
  expr: ReturnType<typeof sql>,
  f: Extract<TableColFilter, { type: "numeric" }>,
) {
  if (!Number.isFinite(f.value)) return null;
  switch (f.op) {
    case "eq":
      return sql`${expr} = ${f.value}`;
    case "gt":
      return sql`${expr} > ${f.value}`;
    case "lt":
      return sql`${expr} < ${f.value}`;
    case "between":
      return f.value2 != null && Number.isFinite(f.value2)
        ? sql`${expr} BETWEEN ${f.value} AND ${f.value2}`
        : sql`${expr} >= ${f.value}`;
  }
}

/**
 * `to` is compared with `< to + 1 day` so an inclusive end date actually
 * includes that whole day — a bare `<= '2026-07-31'` casts to midnight and
 * silently excludes everything that happened during the day the user picked.
 */
function datePredicate(
  expr: ReturnType<typeof sql>,
  f: Extract<TableColFilter, { type: "date" }>,
) {
  const parts = [];
  if (f.from) parts.push(sql`${expr} >= ${f.from}::timestamptz`);
  if (f.to) parts.push(sql`${expr} < (${f.to}::timestamptz + interval '1 day')`);
  if (parts.length === 0) return null;
  return parts.length === 1
    ? parts[0]
    : sql`(${parts[0]} AND ${parts[1]})`;
}

export interface ListUsersPageOptions {
  limit: number;
  offset: number;
  sort?: UserSortKey | null;
  sortDir?: "asc" | "desc" | null;
  /** Per-column filters (see @/lib/table-filters). Unknown columns ignored. */
  filters?: TableColFilter[];
}

export interface AdminUserRow {
  id: string;
  username: string | null;
  email: string | null;
  displayName: string | null;
  role: string;
  emailVerified: number | boolean;
  mfaEnabled: number | boolean;
  onboardingComplete: number | boolean;
  plan: string;
  planExpiresAt: string | null;
  loginCount: number;
  lastLoginAt: string | null;
  lastActiveAt: string | Date | null;
  createdAt: string;
  updatedAt: string;
  transactionCount: number;
  activeSpanDays: number;
}

/**
 * One page of the admin users table, plus the total number of rows matching the
 * SAME filter.
 *
 * The transaction count is a LEFT JOIN rather than the previous per-page GROUP
 * BY joined in JS, because sorting by it has to happen in SQL — a JS join can
 * only order the rows already fetched, which is the bug this whole change is
 * about.
 *
 * Ordering always appends `u.id` as a tiebreaker. Without a deterministic total
 * order, LIMIT/OFFSET over a column with duplicate values (role, plan, a span
 * of 0 — the majority of rows) lets Postgres return a row on two different
 * pages, or none at all.
 */
export async function listUsersPage(
  options: ListUsersPageOptions,
): Promise<{ rows: AdminUserRow[]; total: number }> {
  const { limit, offset, sort, sortDir, filters = [] } = options;

  // Filter fragment, built ONCE and reused by both the page query and the
  // count query so they cannot drift apart.
  const predicates = filters
    .map((f) => userFilterSql(f))
    .filter((p): p is NonNullable<typeof p> => p != null);
  const whereSql =
    predicates.length === 0
      ? sql``
      : sql`WHERE ${sql.join(predicates, sql` AND `)}`;

  const sortKey: UserSortKey = isUserSortKey(sort) ? sort : DEFAULT_USER_SORT;
  const dirSql = sortDir === "asc" ? sql`ASC` : sql`DESC`;

  const pageResult = await db.execute(sql`
    WITH tx AS (
      SELECT user_id, COUNT(*)::int AS total
      FROM transactions
      GROUP BY user_id
    )
    SELECT
      u.id,
      u.username,
      u.email,
      u.display_name          AS "displayName",
      u.role,
      u.email_verified        AS "emailVerified",
      u.mfa_enabled           AS "mfaEnabled",
      u.onboarding_complete   AS "onboardingComplete",
      u.plan,
      u.plan_expires_at       AS "planExpiresAt",
      u.login_count           AS "loginCount",
      u.last_login_at         AS "lastLoginAt",
      u.last_active_at        AS "lastActiveAt",
      u.created_at            AS "createdAt",
      u.updated_at            AS "updatedAt",
      COALESCE(tx.total, 0)   AS "transactionCount",
      ${activeSpanSql()}      AS "activeSpanDays"
    FROM users u
    LEFT JOIN tx ON tx.user_id = u.id
    ${whereSql}
    ORDER BY ${userSortSql(sortKey)} ${dirSql}, u.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `);

  // The count carries the SAME tx join as the page query — `txns` is a
  // filterable column, so `tx.total` can appear in `whereSql` and a bare
  // `FROM users u` would fail to resolve it. Joining unconditionally keeps one
  // WHERE fragment valid in both statements, which is the property that stops
  // the total from drifting away from the rows.
  const countResult = await db.execute(sql`
    WITH tx AS (
      SELECT user_id, COUNT(*)::int AS total
      FROM transactions
      GROUP BY user_id
    )
    SELECT COUNT(*)::int AS total
    FROM users u
    LEFT JOIN tx ON tx.user_id = u.id
    ${whereSql}
  `);

  const rows = normalizeDbRows<AdminUserRow>(pageResult);
  const total = normalizeDbRows<{ total: number }>(countResult)[0]?.total ?? 0;

  return { rows, total: Number(total) };
}

/**
 * Emails of every admin user (role='admin') that has a recovery email set.
 * Used to route maintainer notifications (e.g. new feedback) to the actual
 * admin account(s) instead of a hardcoded address. Empty-string emails are
 * filtered out; returns [] when no admin has an email configured.
 */
export async function listAdminEmails(): Promise<string[]> {
  const rows = await db
    .select({ email: getSchema().users.email })
    .from(getSchema().users)
    .where(eq(getSchema().users.role, "admin"));
  return rows
    .map((r) => (r.email ?? "").trim())
    .filter((e) => e.length > 0);
}

export async function updateUserRole(userId: string, role: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({ role, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

export async function updateUserPlan(userId: string, plan: string, planExpiresAt?: string) {
  const now = new Date().toISOString();
  await db.update(getSchema().users)
    .set({ plan, planExpiresAt: planExpiresAt ?? null, updatedAt: now })
    .where(eq(getSchema().users.id, userId));
}

/**
 * Unlink a user's on-disk upload files (feedback attachments) from disk. Runs
 * BEFORE the wipe/delete transaction — unlink is not transactional, and we'd
 * rather leak a DB row than orphan a plaintext file on disk if the transaction
 * later fails. Swallows per-file errors (file may already be gone) and a
 * missing-table/column error on older deploys.
 */
async function unlinkUserUploadFiles(userId: string) {
  const s = getSchema();
  const { unlink } = await import("fs/promises");
  const unlinkPath = async (p: string | null) => {
    if (!p) return;
    try {
      await unlink(p);
    } catch {
      // File may already be gone — swallow. The DB row delete cleans it up.
    }
  };

  // FINLYNQ-226 — feedback SEED attachment files (plaintext on disk, owner's).
  try {
    const fbRows = await db
      .select({ attachmentPath: s.feedback.attachmentPath })
      .from(s.feedback)
      .where(eq(s.feedback.userId, userId));
    for (const row of fbRows) await unlinkPath(row.attachmentPath);
  } catch {
    // Missing feedback table / attachment column on older deploys — don't block.
  }

  // FINLYNQ-228 — per-message attachment files. Authorship-aware: unlink ONLY
  // the user's OWN reply files (author_role='user'); admin-authored reply
  // attachments are maintainer-owned and SURVIVE. Scope to this user's threads
  // via the feedback.user_id join.
  try {
    const msgRows = await db
      .select({ attachmentPath: s.feedbackMessages.attachmentPath })
      .from(s.feedbackMessages)
      .innerJoin(s.feedback, eq(s.feedbackMessages.feedbackId, s.feedback.id))
      .where(
        and(
          eq(s.feedback.userId, userId),
          eq(s.feedbackMessages.authorRole, "user"),
        ),
      );
    for (const row of msgRows) await unlinkPath(row.attachmentPath);
  } catch {
    // Missing feedback_messages attachment columns on older deploys — don't block.
  }
}

/**
 * Delete every per-user data row inside an open transaction, in FK-safe order
 * with strict user_id-only filters.
 *
 * Shared by `wipeUserDataAndRewrap` (which then rewraps the DEK and KEEPS the
 * user row) and `deleteUserAccount` (which then DROPS the user row). Keeping a
 * single deletion body is load-bearing: the two paths must never drift on which
 * tables they cover. Add a new per-user table here and BOTH paths pick it up.
 *
 * IMPORTANT — an `ON DELETE CASCADE` FK to `users` is NOT coverage. Only
 * `deleteUserAccount` drops the user row; WIPE keeps it, so a table that relies
 * on that cascade survives a wipe untouched. Cascading off a NOT NULL FK to a
 * table this function deletes (accounts / transactions / portfolio_holdings /
 * securities / holding_lots / backfill_runs / webhooks) DOES count. A NULLABLE
 * cascade parent does not — `portfolio_snapshots.account_id IS NULL` rows are
 * exactly how the whole-portfolio bars escaped.
 *
 * `tests/delete-all-user-data-coverage.test.ts` enforces this: every table in
 * `schema-pg.ts` carrying a `user_id` column must be deleted here or listed in
 * that test's documented exemptions.
 *
 * Each delete filters strictly by user_id — never by FK reach — so it can ONLY
 * remove rows owned by this user. If any other user's row holds an FK into one
 * of our accounts/categories, the final accounts/categories delete fails with
 * FK 23503 and the whole transaction rolls back. That's intended: cross-tenant
 * data must be cleaned up by an admin out-of-band, never silently destroyed by
 * a user-initiated wipe/delete.
 */
async function deleteAllUserDataTx(tx: TxClient, userId: string) {
  const s = getSchema();
  const BATCH = 900;

  // Delete user-scoped rows in FK-safe order. transaction_splits has no
  // user_id column — filter via the user's transaction IDs first.
  const userTxns = await tx
    .select({ id: s.transactions.id })
    .from(s.transactions)
    .where(eq(s.transactions.userId, userId));
  const txIds = userTxns.map((t) => t.id);
  if (txIds.length > 0) {
    for (let i = 0; i < txIds.length; i += BATCH) {
      const batch = txIds.slice(i, i + BATCH);
      await tx.delete(s.transactionSplits).where(inArray(s.transactionSplits.transactionId, batch));
    }
  }

  // Get this user's import-email address so we can purge matching
  // `incoming_emails` rows (the table has no user_id column).
  const emailRow = await tx
    .select({ value: s.settings.value })
    .from(s.settings)
    .where(and(eq(s.settings.key, "import_email"), eq(s.settings.userId, userId)))
    .limit(1);
  const userImportEmail: string | null = emailRow[0]?.value ?? null;

  await tx.delete(s.notifications).where(eq(s.notifications.userId, userId));
  await tx.delete(s.subscriptions).where(eq(s.subscriptions.userId, userId));
  await tx.delete(s.recurringTransactions).where(eq(s.recurringTransactions.userId, userId));
  await tx.delete(s.contributionRoom).where(eq(s.contributionRoom.userId, userId));
  // priceCache and fxRates are global shared caches — not per-user, nothing
  // to wipe here. User-specific FX overrides live in fxOverrides.
  await tx.delete(s.fxOverrides).where(eq(s.fxOverrides.userId, userId));
  await tx.delete(s.targetAllocations).where(eq(s.targetAllocations.userId, userId));
  await tx.delete(s.snapshots).where(eq(s.snapshots.userId, userId));
  // Issue #130 — goal_accounts FK references goals; wipe before parent.
  await tx.delete(s.goalAccounts).where(eq(s.goalAccounts.userId, userId));
  await tx.delete(s.goals).where(eq(s.goals.userId, userId));
  await tx.delete(s.loans).where(eq(s.loans.userId, userId));
  await tx.delete(s.budgets).where(eq(s.budgets.userId, userId));
  await tx.delete(s.budgetTemplates).where(eq(s.budgetTemplates.userId, userId));
  // Budget v2 — before categories (their category_id cascades, but a group
  // row has none and must go by user_id anyway).
  await tx.delete(s.budgetLineSettings).where(eq(s.budgetLineSettings.userId, userId));
  await tx.delete(s.budgetGroupAmounts).where(eq(s.budgetGroupAmounts.userId, userId));
  await tx.delete(s.budgetValueAmounts).where(eq(s.budgetValueAmounts.userId, userId));
  await tx.delete(s.budgetCarryoverSets).where(eq(s.budgetCarryoverSets.userId, userId));
  await tx.delete(s.budgetRules).where(eq(s.budgetRules.userId, userId));
  // FINLYNQ-219 guidance notes: revisions first (they reference the notes).
  await tx.delete(s.userGuidanceNoteRevisions).where(eq(s.userGuidanceNoteRevisions.userId, userId));
  await tx.delete(s.userGuidanceNotes).where(eq(s.userGuidanceNotes.userId, userId));
  // GH #427 saved reports / Transactions views (no FK children or parents).
  await tx.delete(s.savedViews).where(eq(s.savedViews.userId, userId));
  // Forecast (2026-11-25): snapshots and revisions before scenarios (they
  // reference them); variants reference parents in the same table, which one
  // statement deleting all of the user's rows satisfies.
  await tx.delete(s.forecastSnapshots).where(eq(s.forecastSnapshots.userId, userId));
  await tx.delete(s.forecastScenarioRevisions).where(eq(s.forecastScenarioRevisions.userId, userId));
  await tx.delete(s.forecastScenarios).where(eq(s.forecastScenarios.userId, userId));
  await tx.delete(s.transactionRules).where(eq(s.transactionRules.userId, userId));
  await tx.delete(s.importTemplates).where(eq(s.importTemplates.userId, userId));
  await tx.delete(s.transactions).where(eq(s.transactions.userId, userId));
  // Two-ledger refactor (2026-05-22) — delete the bank-side ledger AFTER
  // transactions because `transactions.bank_transaction_id` has ON DELETE SET
  // NULL; deleting transactions first means the bank-ledger rows are no longer
  // referenced and can be safely dropped via the user_id filter alone.
  await tx.delete(s.bankTransactions).where(eq(s.bankTransactions.userId, userId));
  await tx.delete(s.portfolioHoldings).where(eq(s.portfolioHoldings.userId, userId));
  // Securities master (Tier 2) — MUST come after portfolioHoldings: the
  // `portfolio_holdings.security_id` FK is ON DELETE SET NULL, so deleting
  // securities first would pointlessly rewrite rows we're about to drop.
  // `custom_security_prices.security_id` is NOT NULL ON DELETE CASCADE, so the
  // user's manual price marks go with it — no separate delete needed.
  //
  // This carries the user's DEK-encrypted `symbol_ct`/`name_ct` +
  // `symbol_lookup`/`name_lookup`, so leaving it behind meant encrypted
  // security identities SURVIVED an account deletion. The table has NO FK to
  // `users` at all — neither delete path reached it.
  await tx.delete(s.securities).where(eq(s.securities.userId, userId));
  // GH #496 category attributes (encrypted names): assignments, then values,
  // then the attributes, all before categories.
  await tx.delete(s.categoryAttributeAssignments).where(eq(s.categoryAttributeAssignments.userId, userId));
  await tx.delete(s.categoryAttributeValues).where(eq(s.categoryAttributeValues.userId, userId));
  await tx.delete(s.categoryAttributes).where(eq(s.categoryAttributes.userId, userId));
  await tx.delete(s.categories).where(eq(s.categories.userId, userId));
  // Staged import pipeline — MUST precede `accounts`. Both reference it with
  // ON DELETE NO ACTION (`staged_imports.bound_account_id`,
  // `staged_transactions.target_account_id`), so leaving them until later in
  // the sweep made the `accounts` DELETE raise 23503 and abort the WHOLE
  // transaction: any user who had ever uploaded a statement bound to an
  // account could not delete their account or wipe their data at all.
  // staged_transactions first — `staged_transactions.staged_import_id` is
  // NOT NULL ON DELETE CASCADE off staged_imports, so the child goes first.
  await tx.delete(s.stagedTransactions).where(eq(s.stagedTransactions.userId, userId));
  await tx.delete(s.stagedImports).where(eq(s.stagedImports.userId, userId));
  // GH #420: cascades off accounts anyway; deleted explicitly so the coverage
  // gate sees it and the encrypted image never outlives its account.
  await tx.delete(s.accountLogos).where(eq(s.accountLogos.userId, userId));
  await tx.delete(s.subscriptionDismissals).where(eq(s.subscriptionDismissals.userId, userId));
  // The payee suggestion list (encrypted names). Its category FK is SET NULL.
  await tx.delete(s.payees).where(eq(s.payees.userId, userId));
  await tx.delete(s.payeeLogos).where(eq(s.payeeLogos.userId, userId));
  await tx.delete(s.accounts).where(eq(s.accounts.userId, userId));

  // ── Portfolio snapshot / lot bookkeeping ──────────────────────────────────
  // None of these have an FK to `users`, so NEITHER path reached them.
  // `portfolio_snapshots.account_id` cascades from accounts, but it is
  // NULLABLE (account_id IS NULL = the whole-portfolio aggregate bar), so the
  // aggregate rows survived even on delete-account. The rest are keyed on
  // user_id alone with no FK anywhere.
  //
  // Not listed (covered transitively, all NOT NULL ON DELETE CASCADE):
  //   holding_accounts / holding_lots  → portfolio_holdings
  //   holding_lot_closures             → holding_lots
  //   custom_security_prices           → securities
  await tx.delete(s.portfolioSnapshots).where(eq(s.portfolioSnapshots.userId, userId));
  await tx.delete(s.portfolioSnapshotDirty).where(eq(s.portfolioSnapshotDirty.userId, userId));
  await tx
    .delete(s.portfolioCashSnapshotDirty)
    .where(eq(s.portfolioCashSnapshotDirty.userId, userId));
  await tx
    .delete(s.portfolioCashSnapshotMeta)
    .where(eq(s.portfolioCashSnapshotMeta.userId, userId));
  await tx.delete(s.portfolioLotsStatus).where(eq(s.portfolioLotsStatus.userId, userId));
  await tx
    .delete(s.portfolioLegacyRealizedGainSnapshot)
    .where(eq(s.portfolioLegacyRealizedGainSnapshot.userId, userId));
  await tx
    .delete(s.reportingRecomputeStatus)
    .where(eq(s.reportingRecomputeStatus.userId, userId));

  // Tables missed by the original implementation — Finding #5. Covers the
  // tokens that would survive a "wipe my account" click and still decrypt the
  // user's session DEK after wipe, plus the staged-import plaintext buffer.
  // (The mcp_uploads delete was removed with the table — v4.1 retirement.)
  // FINLYNQ-226/228 — feedback rows are maintainer-owned support records and are
  // deliberately NOT deleted on wipe/delete (the maintainer keeps the bug
  // report). But the privacy-sensitive attachments are removed: the on-disk
  // files were already unlinked by unlinkUserUploadFiles() before this tx
  // (authorship-aware — admin reply files SURVIVE), so here we null the
  // now-dangling pointer columns. Text survives.
  //   (a) the SEED attachment on the feedback row, and
  //   (b) the user's OWN reply-message attachments (author_role='user').
  // Admin-authored reply pointers are LEFT intact (maintainer-owned content).
  await tx
    .update(s.feedback)
    .set({
      attachmentPath: null,
      attachmentFilename: null,
      attachmentMime: null,
      attachmentSize: null,
    })
    .where(eq(s.feedback.userId, userId));
  const ownFeedbackIds = (
    await tx
      .select({ id: s.feedback.id })
      .from(s.feedback)
      .where(eq(s.feedback.userId, userId))
  ).map((r) => r.id);
  if (ownFeedbackIds.length > 0) {
    for (let i = 0; i < ownFeedbackIds.length; i += BATCH) {
      const batch = ownFeedbackIds.slice(i, i + BATCH);
      await tx
        .update(s.feedbackMessages)
        .set({
          attachmentPath: null,
          attachmentFilename: null,
          attachmentMime: null,
          attachmentSize: null,
        })
        .where(
          and(
            inArray(s.feedbackMessages.feedbackId, batch),
            eq(s.feedbackMessages.authorRole, "user"),
          ),
        );
    }
  }
  // Email inbox + rules (Epic B2). email_inbox FKs email_import_rules
  // (SET NULL), so delete the inbox first to keep the "email" group together.
  // Both also carry user_id ON DELETE CASCADE for the delete-account path, but
  // wipe keeps the user row so we delete explicitly here.
  await tx.delete(s.emailInbox).where(eq(s.emailInbox.userId, userId));
  await tx.delete(s.emailImportRules).where(eq(s.emailImportRules.userId, userId));
  await tx
    .delete(s.simplefinPendingTransactions)
    .where(eq(s.simplefinPendingTransactions.userId, userId));
  await tx
    .delete(s.simplefinHoldingSnapshots)
    .where(eq(s.simplefinHoldingSnapshots.userId, userId));
  // GH #501: passkeys and their device fallback. Their wrapped copies of the
  // data key would be stale after a password reset (new DEK), and Clear All
  // Data drops every other sign-in too (OAuth tokens, recovery codes).
  await tx.delete(s.passkeyDevices).where(eq(s.passkeyDevices.userId, userId));
  await tx.delete(s.userPasskeys).where(eq(s.userPasskeys.userId, userId));
  await tx.delete(s.passwordResetTokens).where(eq(s.passwordResetTokens.userId, userId));
  await tx.delete(s.oauthAccessTokens).where(eq(s.oauthAccessTokens.userId, userId));
  await tx.delete(s.oauthAuthorizationCodes).where(eq(s.oauthAuthorizationCodes.userId, userId));
  if (userImportEmail) {
    // incoming_emails has no user_id; match on the user's own import-* address.
    // Typo'd emails routed to trash by display_name match are left in place
    // (best-effort; don't cascade-delete unrelated admin-inbox content).
    await tx.delete(s.incomingEmails).where(eq(s.incomingEmails.toAddress, userImportEmail));
  }

  // GH #500 — MFA recovery codes. Wipe clears MFA (new data key), so the
  // codes that stood in for it go too.
  await tx.delete(s.mfaRecoveryCodes).where(eq(s.mfaRecoveryCodes.userId, userId));

  // FINLYNQ-301 — per-user prompt completion acks (generic decision surface).
  await tx.delete(s.userPromptAcks).where(eq(s.userPromptAcks.userId, userId));
  // Per-user read/dismiss state for global admin announcements. Its only FK is
  // to `announcements` (which are never deleted), so nothing cleaned it up.
  await tx.delete(s.announcementReads).where(eq(s.announcementReads.userId, userId));

  // ── users-CASCADE-only tables ─────────────────────────────────────────────
  // These DO cascade off the `users` row, which covers `deleteUserAccount` —
  // but WIPE keeps the user row, so without an explicit delete here a "wipe my
  // account" left them fully intact. Same reasoning as the email group above.
  await tx.delete(s.backfillProposals).where(eq(s.backfillProposals.userId, userId));
  await tx.delete(s.backfillRuns).where(eq(s.backfillRuns.userId, userId));
  // webhook_deliveries cascades off webhooks (NOT NULL) — no separate delete.
  await tx.delete(s.webhooks).where(eq(s.webhooks.userId, userId));
  // No FK to users at all; previously deleted only on the delete-account path,
  // so a wipe left the keys behind. Belongs in the shared body like everything
  // else — see the header note about the two paths never drifting.
  await tx.delete(s.mcpIdempotencyKeys).where(eq(s.mcpIdempotencyKeys.userId, userId));

  // settings last — it holds the api_key/api_key_dek/email_webhook_* rows and
  // we also just read the import_email from here above.
  await tx.delete(s.settings).where(eq(s.settings.userId, userId));

  // Send the user back through onboarding. Every caller of this body has just
  // removed ALL of their data, so the account is indistinguishable from a fresh
  // signup and should be treated as one — the wizard is where the display
  // currency, starter accounts and budgets come from, and `settings` (including
  // `display_currency`) was just dropped one line above, so without this the
  // user lands on an empty dashboard with no way back to that setup flow.
  //
  // This also keeps the FINLYNQ-301 prompt gate coherent: `getPendingPrompts`
  // returns nothing while `onboarding_complete = 0`, so a freshly-cleared user
  // is asked by the wizard rather than by a decision prompt — exactly as a new
  // signup is.
  //
  // No-op for `deleteUserAccount`, which drops the row immediately after.
  await tx
    .update(s.users)
    .set({ onboardingComplete: 0 })
    .where(eq(s.users.id, userId));
}

/**
 * Permanently wipe all user-owned data (transactions, splits, accounts,
 * categories, etc.) and swap in a fresh DEK wrapped by the new password.
 *
 * Called from:
 *  - POST /api/auth/wipe-account (user-initiated, password confirmed)
 *  - POST /api/auth/password-reset/confirm (token-confirmed recovery)
 *
 * The user row is preserved (id, email, MFA, etc.) but `encryptionV` bumps
 * because the DEK changed — any in-flight session cache entries holding the
 * old DEK become invalid. To DELETE the account entirely (drop the user row),
 * use `deleteUserAccount` instead.
 */
export async function wipeUserDataAndRewrap(
  userId: string,
  passwordHash: string,
  wrap: { kekSalt: string; dekWrapped: string; dekWrappedIv: string; dekWrappedTag: string }
) {
  const s = getSchema();

  await unlinkUserUploadFiles(userId);

  // Atomic: every delete + the DEK rewrap commits together, or nothing does.
  // Pre-fix this function ran each delete as its own auto-commit, so a late
  // FK failure (e.g. cross-tenant transaction_splits) left the user signed
  // in to a half-wiped account whose DEK was never rotated.
  await db.transaction(async (tx) => {
    // FINLYNQ-154 — revoke every live OAuth grant FIRST. `deleteAllUserDataTx`
    // already DELETEs these rows, so the security outcome (the orphaned wrapped
    // DEK in any old access/refresh token can no longer be used → validateOauthToken
    // 401s) is guaranteed either way. We flip `revoked_at` explicitly before the
    // delete so the intent is encoded at the WIPE chokepoint and the post-reset
    // window (between this UPDATE and the row delete in the same tx) is closed.
    await tx
      .update(s.oauthAccessTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(s.oauthAccessTokens.userId, userId), isNull(s.oauthAccessTokens.revokedAt)));

    await deleteAllUserDataTx(tx, userId);

    // Rewrap the DEK with the new password + bump encryption version so any
    // cached session DEK gets invalidated on next auth check.
    //
    // B7 (M-6): clear MFA in the same transaction. The MFA secret was
    // encrypted under the OLD DEK; after the rewrap it would fail to
    // decrypt on next login, locking the user out. The user can re-enable
    // MFA after they log back in if they want it.
    const now = new Date().toISOString();
    await tx.update(s.users)
      .set({
        passwordHash,
        kekSalt: wrap.kekSalt,
        dekWrapped: wrap.dekWrapped,
        dekWrappedIv: wrap.dekWrappedIv,
        dekWrappedTag: wrap.dekWrappedTag,
        encryptionV: sql`${s.users.encryptionV} + 1`,
        mfaEnabled: 0,
        mfaSecret: null,
        updatedAt: now,
      })
      .where(eq(s.users.id, userId));
  });
}

/**
 * Clear every per-user data row but KEEP the account (and its DEK) — the
 * "Clear All Data" danger-zone action, `DELETE /api/data`.
 *
 * Exists because that route used to carry its OWN hand-rolled delete list: 15
 * tables against this function's ~50, outside a transaction, and with no
 * `staged_imports` / `staged_transactions` delete even though it deleted
 * `accounts` (which they reference NO ACTION). Consequences, all observed on
 * dev 2026-07-27:
 *   - `settings` survived, so a user's `display_currency` and custom
 *     `active_currencies` came back after "delete everything".
 *   - `onboarding_complete` stayed 1, so the wizard never replayed.
 *   - The `accounts` DELETE 23503'd for any user with a bound staged import,
 *     and because each delete auto-committed, it left a HALF-WIPED account
 *     (the demo user lost transactions/categories/budgets/goals/holdings but
 *     kept its 4 accounts).
 * The UI promises "permanently delete all your data", so the fix is to route
 * it through the same audited body as the other two paths rather than to keep
 * a third list in sync.
 *
 * Differs from `wipeUserDataAndRewrap` only in NOT rotating the DEK — this
 * path has no password to re-derive a KEK from. The data it protected is gone
 * either way.
 */
export async function clearAllUserData(userId: string) {
  await unlinkUserUploadFiles(userId);
  await db.transaction(async (tx) => {
    await deleteAllUserDataTx(tx, userId);
  });
}

/**
 * Permanently DELETE a user account: every per-user data row PLUS the `users`
 * row itself. Used by POST /api/auth/delete-account.
 *
 * Unlike `wipeUserDataAndRewrap`, there is no DEK to rewrap afterward — the
 * identity is gone. `deleteAllUserDataTx` now covers every per-user table
 * explicitly (including the ones that merely cascade off the `users` row, which
 * the wipe path could not rely on), so the final `DELETE FROM users` should
 * find nothing left to cascade. That is asserted by
 * `tests/delete-all-user-data-coverage.test.ts`.
 *
 * Edge case — `admin_audit.admin_user_id` is NOT NULL with no cascade. A normal
 * `role='user'` account has zero rows there, so the delete is safe. If an admin
 * who recorded audit rows ever self-deletes, the FK (23503) rolls the whole
 * transaction back atomically and the caller surfaces an error — an operator
 * job, by design (same philosophy as the cross-tenant note in
 * `deleteAllUserDataTx`). We do NOT delete `admin_audit` rows — it's
 * append-only by policy.
 */
export async function deleteUserAccount(userId: string) {
  const s = getSchema();

  await unlinkUserUploadFiles(userId);

  await db.transaction(async (tx) => {
    await deleteAllUserDataTx(tx, userId);
    // Final — drops the identity row. Any ON DELETE CASCADE child is already
    // gone (deleteAllUserDataTx deletes them explicitly so WIPE covers them too).
    await tx.delete(s.users).where(eq(s.users.id, userId));
  });
}

export async function getUsageStats() {
  const userRows = await db.select({ total: count() }).from(getSchema().users);
  const txRows = await db.select({ total: count() }).from(getSchema().transactions);
  const acctRows = await db.select({ total: count() }).from(getSchema().accounts);

  return {
    totalUsers: userRows[0]?.total ?? 0,
    totalTransactions: txRows[0]?.total ?? 0,
    totalAccounts: acctRows[0]?.total ?? 0,
  };
}

/** Per-(prompt, version) completion counts from `user_prompt_acks` (FINLYNQ-301). */
export interface PromptAckStat {
  promptId: string;
  version: number;
  answered: number;
  deferred: number;
  dismissed: number;
}

/**
 * Group `user_prompt_acks` by (prompt_id, version) into answered/deferred/
 * dismissed counts, for the /admin operator view — so per-prompt completion is
 * visible without SQL. Rows exist only once a user has interacted with a prompt;
 * the stats route merges in registered prompts that have zero acks so a live
 * prompt still shows a row.
 */
export async function getPromptAckStats(): Promise<PromptAckStat[]> {
  const s = getSchema();
  const rows = await db
    .select({
      promptId: s.userPromptAcks.promptId,
      version: s.userPromptAcks.version,
      answered: count(sql`CASE WHEN ${s.userPromptAcks.status} = 'answered' THEN 1 END`),
      deferred: count(sql`CASE WHEN ${s.userPromptAcks.status} = 'deferred' THEN 1 END`),
      dismissed: count(sql`CASE WHEN ${s.userPromptAcks.status} = 'dismissed' THEN 1 END`),
    })
    .from(s.userPromptAcks)
    .groupBy(s.userPromptAcks.promptId, s.userPromptAcks.version);
  return rows.map((r) => ({
    promptId: r.promptId,
    version: Number(r.version),
    answered: Number(r.answered),
    deferred: Number(r.deferred),
    dismissed: Number(r.dismissed),
  }));
}

/** Rolling "active now" counts derived from `users.last_active_at`. */
export interface ActiveUserCounts {
  /** Users with an authenticated request in the last 15 minutes. */
  activeLast15Min: number;
  /** Users with an authenticated request in the last 60 minutes. */
  activeLast60Min: number;
  /** Users with an authenticated request in the last 24 hours. */
  activeLast24Hours: number;
}

/**
 * Near-real-time active-user counts across three rolling windows, from
 * `users.last_active_at` — which is bumped on ANY authenticated access (web
 * session, OAuth/MCP token, or `pf_` API key), throttled to one write per
 * 15-min window (see `lib/auth/last-active.ts`). Unlike `last_login_at` this
 * captures MCP-only and API-key-only users, so it reflects real activity — the
 * signal an operator wants before restarting/deploying.
 *
 * One round-trip: three `COUNT(*) FILTER` aggregates over a single scan.
 */
export async function getActiveUserCounts(): Promise<ActiveUserCounts> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await (db as any).execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE last_active_at > NOW() - interval '15 minutes') AS active_15m,
      COUNT(*) FILTER (WHERE last_active_at > NOW() - interval '60 minutes') AS active_60m,
      COUNT(*) FILTER (WHERE last_active_at > NOW() - interval '24 hours')   AS active_24h
    FROM users
  `);
  const row = normalizeDbRows<{
    active_15m: number | string;
    active_60m: number | string;
    active_24h: number | string;
  }>(result)[0];
  return {
    activeLast15Min: Number(row?.active_15m ?? 0),
    activeLast60Min: Number(row?.active_60m ?? 0),
    activeLast24Hours: Number(row?.active_24h ?? 0),
  };
}
