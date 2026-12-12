/**
 * MCP HTTP tool group: accounts (FINLYNQ-109 extraction; FINLYNQ-263 consolidation).
 *
 * FINLYNQ-263 phase 1 — `add_account`, `update_account`, `delete_account`, and
 * `set_account_mode` are folded into ONE `manage_accounts` discriminated-union
 * tool (`op: add | update | delete | set_mode`). Handler bodies are lifted
 * VERBATIM; the delete op keeps the FINLYNQ-264 `withConfirmation` preview→token
 * two-step by reusing the SAME built handler. Each old name stays a HIDDEN
 * back-compat alias (owner decision #1).
 *
 * Handler bodies moved VERBATIM out of register-tools-pg.ts. Do not reformat or
 * re-logic the handlers.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  q,
  text,
  err,
  dataResponse,
  suggestionList,
  resolveAccountStrict,
  resolveEntity,
  decryptNameish,
  supportedCurrencyEnum,
  type Row,
  type PgToolContext,
} from "./_shared";
import {
  sql,
} from "drizzle-orm";
import {
  z,
} from "zod";
import {
  encryptName,
  nameLookup,
} from "../../src/lib/crypto/encrypted-columns";
import {
  invalidateUser as invalidateUserTxCache,
} from "../../src/lib/mcp/user-tx-cache";
import { withConfirmation, PreviewAbortError } from "./_confirm";
import { registerManageTool } from "./_consolidate";
import { resolveReportingCurrency } from "../reporting-currency";
import {
  getAccountDeleteBlockers,
  accountDeleteBlockedMessage,
} from "../../src/lib/accounts/delete-blockers";
import { isPgErrorCode, pgErrorConstraint } from "../../src/lib/db-utils";
import { MAX_REASONABLE_AMOUNT } from "../../src/lib/utils/number";

/**
 * Account names are unique per user (`accounts_user_name_lookup_uniq` over the
 * name_lookup HMAC). The add/update ops pre-check the lookup, but a concurrent
 * add or a rename that races past the pre-check still trips the index, and the
 * SDK would surface Drizzle's raw "Failed query: insert into \"accounts\" …" as
 * the tool error. Mirrors the REST route's `duplicateNameResponse`. Returns
 * null for anything else so the caller rethrows.
 */
function duplicateAccountNameError(error: unknown, name: string): string | null {
  if (!isPgErrorCode(error, "23505")) return null;
  const constraint = pgErrorConstraint(error);
  if (constraint && constraint !== "accounts_user_name_lookup_uniq") return null;
  return `Account "${name}" already exists. Pick a different name.`;
}

const CREDIT_LIMIT_LIABILITY_ONLY = "A credit limit only applies to a liability account (type 'L').";
const PAYMENT_DUE_DAY_LIABILITY_ONLY = "A payment due day only applies to a liability account (type 'L').";

type ToolResult = { content: Array<{ type: "text"; text: string }> };

export function registerAccountsTools(server: McpServer, ctx: PgToolContext) {
  const { db, userId, dek, encNote } = ctx;

  // ── op: add — lifted VERBATIM from add_account ─────────────────────────────
  async function opAdd(args: {
    name: string;
    type: "A" | "L";
    group?: string;
    currency?: string;
    note?: string;
    alias?: string;
    credit_limit?: number;
    payment_due_day?: number;
  }): Promise<ToolResult> {
    const { name, type, group, currency, note, alias, credit_limit, payment_due_day } = args;
    if (credit_limit != null && type !== "L") return err(CREDIT_LIMIT_LIABILITY_ONLY);
    if (payment_due_day != null && type !== "L") return err(PAYMENT_DUE_DAY_LIABILITY_ONLY);
    // Stream D Phase 4 — plaintext name dropped; lookup-only collision check.
    const lookup = dek ? nameLookup(dek, name) : null;
    if (!lookup) return err("Cannot create account without an unlocked DEK (Stream D Phase 4).");
    const existing = await q(db, sql`
      SELECT id FROM accounts WHERE user_id = ${userId} AND name_lookup = ${lookup}
    `);
    if (existing.length) return err(`Account "${name}" already exists (id: ${existing[0].id})`);

    const aliasValue = alias && alias.trim() ? alias.trim() : null;
    const nameEnc = dek ? encryptName(dek, name) : { ct: null, lookup: null };
    const aliasEnc = dek ? encryptName(dek, aliasValue) : { ct: null, lookup: null };
    // Issue #233 — liability accounts default to `"Liability"` when group
    // is omitted/blank, matching the REST seam in `resolveDefaultGroup`.
    // Asset accounts keep the historical empty-string behavior.
    const resolvedGroup = (() => {
      const trimmed = (group ?? "").trim();
      if (trimmed) return trimmed;
      return type === "L" ? "Liability" : "";
    })();
    // FINLYNQ-284: an omitted currency resolves to the user's display currency
    // (USD terminal fallback) — never a hardcoded "CAD". explicit param wins.
    const resolvedCurrency = await resolveReportingCurrency(db, userId, currency);
    // Stream D Phase 4 — plaintext name/alias columns dropped.
    let result: Row[];
    try {
      result = await q(db, sql`
        INSERT INTO accounts (
          user_id, type, "group", currency, note,
          name_ct, name_lookup, alias_ct, alias_lookup, credit_limit, payment_due_day
        )
        VALUES (
          ${userId}, ${type}, ${resolvedGroup}, ${resolvedCurrency}, ${encNote(note)},
          ${nameEnc.ct}, ${nameEnc.lookup}, ${aliasEnc.ct}, ${aliasEnc.lookup}, ${credit_limit ?? null}, ${payment_due_day ?? null}
        )
        RETURNING id
      `);
    } catch (e) {
      // Race backstop for the pre-check above (two concurrent adds of one name).
      const duplicate = duplicateAccountNameError(e, name);
      if (duplicate) return err(duplicate);
      throw e;
    }

    return text({ success: true, data: { accountId: result[0]?.id, message: `Account "${name}" created (${type === "A" ? "asset" : "liability"}, ${resolvedCurrency})${aliasValue ? `, alias "${aliasValue}"` : ""}` } });
  }

  // ── op: update — lifted VERBATIM from update_account ───────────────────────
  async function opUpdate(args: {
    accountId?: number;
    account?: string;
    name?: string;
    type?: "A" | "L";
    group?: string;
    currency?: string;
    note?: string;
    alias?: string;
    emergency_fund?: "auto" | "include" | "exclude";
    credit_limit?: number | null;
    payment_due_day?: number | null;
  }): Promise<ToolResult> {
    const { accountId, account, name, type, group, currency, note, alias, emergency_fund, credit_limit, payment_due_day } = args;
    if (accountId == null && (account == null || account === "")) {
      return err("Pass `accountId` (numeric) or `account` (name/alias) to identify the account.");
    }

    // Resolve via id first when supplied — the safe path that never depends
    // on the DEK. SELECT both encrypted columns so we can echo a name on
    // success when a DEK happens to be available.
    let acct: Row | null = null;
    if (accountId != null) {
      const rows = await q(db, sql`
        SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId} AND id = ${accountId}
      `);
      if (!rows.length) return err(`Account #${accountId} not found.`);
      acct = decryptNameish(rows, dek)[0];
    }

    // Resolve via name (fuzzy). Refuses without a DEK — same shape as
    // delete_account (issue #230) and the stdio counterpart's refusal at
    // register-core-tools.ts.
    let resolvedByName: Row | null = null;
    if (account != null && account !== "") {
      if (!dek) {
        return err("Cannot resolve account by name without an unlocked DEK (Stream D Phase 4). Pass `accountId` instead.");
      }
      const rawAccounts = await q(db, sql`
        SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
      `);
      const allAccounts = decryptNameish(rawAccounts, dek);
      const resolved = resolveAccountStrict(account, allAccounts);
      if (!resolved.ok) {
        const suggestions = suggestionList(account, allAccounts);
        if (resolved.reason === "ambiguous") {
          return err(`Ambiguous: "${account}" matches ${resolved.candidates.length} accounts. Did you mean: ${suggestions}? (Pass accountId to disambiguate.)`);
        }
        if (resolved.reason === "low_confidence") {
          return err(`Account "${account}" did not match strongly — closest is "${resolved.suggestion.name}" but no shared whitespace token. Did you mean: ${suggestions}? (Pass accountId to disambiguate.)`);
        }
        return err(`Account "${account}" not found. Did you mean: ${suggestions}?`);
      }
      resolvedByName = resolved.account;
    }

    // BOTH supplied — fail loud on mismatch, never silently prefer one.
    if (acct && resolvedByName) {
      if (Number(acct.id) !== Number(resolvedByName.id)) {
        return err(`Account mismatch: "${account}" resolves to #${Number(resolvedByName.id)}, but accountId=${Number(acct.id)} was supplied.`);
      }
    } else if (!acct && resolvedByName) {
      acct = resolvedByName;
    }
    if (!acct) {
      return err("Pass `accountId` (numeric) or `account` (name/alias) to identify the account.");
    }

    // Stream D Phase 4 — plaintext name/alias dropped; only encrypted columns.
    const updates: ReturnType<typeof sql>[] = [];
    if (name !== undefined) {
      if (!dek) return err("Cannot rename account without an unlocked DEK (Stream D Phase 4).");
      // Unique-name clash check via the name_lookup HMAC (mirrors opAdd and
      // manage_categories op:rename). Without it a rename onto an existing name
      // escaped as a raw 23505 from the UPDATE below.
      const clash = await q(db, sql`
        SELECT id FROM accounts WHERE user_id = ${userId} AND name_lookup = ${nameLookup(dek, name)} AND id <> ${acct.id}
      `);
      if (clash.length) return err(`Account "${name}" already exists (id: ${Number(clash[0].id)}). Pick a different name.`);
      const n = encryptName(dek, name);
      updates.push(sql`name_ct = ${n.ct}`, sql`name_lookup = ${n.lookup}`);
    }
    if (type !== undefined) updates.push(sql`type = ${type}`);
    if (group !== undefined) updates.push(sql`"group" = ${group}`);
    if (currency !== undefined) updates.push(sql`currency = ${currency}`);
    if (note !== undefined) updates.push(sql`note = ${encNote(note)}`);
    if (alias !== undefined) {
      const trimmed = alias.trim();
      const aliasValue = trimmed ? trimmed : null;
      if (!dek) return err("Cannot update alias without an unlocked DEK (Stream D Phase 4).");
      const a = encryptName(dek, aliasValue);
      updates.push(sql`alias_ct = ${a.ct}`, sql`alias_lookup = ${a.lookup}`);
    }
    // GH #477: counts toward the Financial Health emergency fund.
    if (emergency_fund !== undefined) {
      updates.push(sql`emergency_fund = ${emergency_fund === "include" ? true : emergency_fund === "exclude" ? false : null}`);
    }
    // GH #493: in the account's currency; null clears it.
    if (credit_limit !== undefined) {
      if (credit_limit != null) {
        const current = type ?? (await q(db, sql`SELECT type FROM accounts WHERE id = ${acct.id} AND user_id = ${userId}`))[0]?.type;
        if (current !== "L") return err(CREDIT_LIMIT_LIABILITY_ONLY);
      }
      updates.push(sql`credit_limit = ${credit_limit}`);
    }
    // GH #510: day of the month the payment is due; null clears it.
    if (payment_due_day !== undefined) {
      if (payment_due_day != null) {
        const current = type ?? (await q(db, sql`SELECT type FROM accounts WHERE id = ${acct.id} AND user_id = ${userId}`))[0]?.type;
        if (current !== "L") return err(PAYMENT_DUE_DAY_LIABILITY_ONLY);
      }
      updates.push(sql`payment_due_day = ${payment_due_day}`);
    }
    if (!updates.length) return err("No fields to update");

    let result: unknown;
    try {
      result = await db.execute(
        sql`UPDATE accounts SET ${sql.join(updates, sql`, `)} WHERE id = ${acct.id} AND user_id = ${userId}`
      );
    } catch (e) {
      // Race backstop for the clash check above.
      const duplicate = name !== undefined ? duplicateAccountNameError(e, name) : null;
      if (duplicate) return err(duplicate);
      throw e;
    }
    // pg returns { rowCount }; some drivers expose it differently. If the update
    // touched 0 rows the ownership check in WHERE failed (e.g. race with delete).
    const affected =
      (result && typeof result === "object" && "rowCount" in result && typeof (result as { rowCount: unknown }).rowCount === "number")
        ? (result as { rowCount: number }).rowCount
        : null;
    const acctNameLabel = (acct.name as string | undefined) ?? "<encrypted>";
    const acctIdLabel = Number(acct.id);
    if (affected === 0) return err(`Account #${acctIdLabel} ("${acctNameLabel}") not found or not owned by this user`);
    return text({ success: true, data: { accountId: acctIdLabel, message: `Account #${acctIdLabel} ("${acctNameLabel}") updated` } });
  }

  // ── op: delete — lifted VERBATIM from delete_account (withConfirmation) ─────
  // Issue #230 / FINLYNQ-264 tier-1: the delete requires the preview→token
  // two-step once anything references the account; a CLEAN empty account
  // deletes directly. The full resolution + confirmation wiring is preserved.
  //
  // 2026-07-24: this op used to claim an FK CASCADE over `transactions`. There
  // is none — `transactions.account_id` is ON DELETE NO ACTION, as are nine
  // other referents including `portfolio_holdings`. Every delete of an account
  // holding any of them died on a raw Postgres 23503 that surfaced verbatim to
  // the caller (four hits on prod inside five minutes). The preview now refuses
  // up front via getAccountDeleteBlockers() instead of minting a token for an
  // operation that cannot succeed. `force` never had the power to override a
  // foreign key.
  type DeleteAccountArgs = {
    accountId?: number;
    account?: string;
    force?: boolean;
    confirmation_token?: string;
    // memo slots (populated by resolve(), reused across required/preview/commit)
    __acct?: Row;
    __count?: number;
  };

  /**
   * Resolve the target account + its transaction count ONCE per tool call,
   * memoized on the args object so `required`/`tokenPayload`/`preview`/`commit`
   * share the same result. Aborts (PreviewAbortError) on any resolution failure
   * so the middleware surfaces a clean tool error and mints no token.
   */
  async function resolveDeleteAccount(a: DeleteAccountArgs): Promise<{ acct: Row; count: number }> {
    if (a.__acct) return { acct: a.__acct, count: a.__count ?? 0 };
    const { accountId, account } = a;
    if (accountId == null && (account == null || account === "")) {
      throw new PreviewAbortError("Pass `accountId` (numeric) or `account` (name/alias) to identify the account.");
    }
    // Resolve via id first when supplied — the safe path that never depends on
    // the DEK. SELECT both encrypted columns so we can echo a name.
    let acct: Row | null = null;
    if (accountId != null) {
      const rows = await q(db, sql`
        SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId} AND id = ${accountId}
      `);
      if (!rows.length) throw new PreviewAbortError(`Account #${accountId} not found.`);
      acct = decryptNameish(rows, dek)[0];
    }
    // Resolve via name. Refuses without a DEK. FINLYNQ-267: via the shared
    // envelope — a mistyped/unmatched name is REFUSED and a 2+ match ABORTS
    // with an ambiguous list (was `fuzzyFind` silent-first — the #230 class).
    let resolvedByName: Row | null = null;
    if (account != null && account !== "") {
      if (!dek) {
        throw new PreviewAbortError("Cannot resolve account by name without an unlocked DEK (Stream D Phase 4). Pass `accountId` instead.");
      }
      const rawAccounts = await q(db, sql`
        SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
      `);
      const allAccounts = decryptNameish(rawAccounts, dek);
      const env = resolveEntity({ entity: "account", name: account, options: allAccounts });
      if (env.status === "ambiguous") {
        const list = env.candidates.map((c) => `"${c.name}" (id=${c.id})`).join(", ");
        throw new PreviewAbortError(`Account is ambiguous — ${env.candidates.length} matches: ${list}. Pass accountId to disambiguate.`);
      }
      if (env.status === "not_found") {
        throw new PreviewAbortError(`Account "${account}" not found. Did you mean: ${suggestionList(account, allAccounts)}?`);
      }
      resolvedByName = allAccounts.find((a) => Number(a.id) === env.id) ?? null;
    }
    // Both supplied — fail loud on mismatch.
    if (acct && resolvedByName) {
      if (Number(acct.id) !== Number(resolvedByName.id)) {
        throw new PreviewAbortError(`Account mismatch: "${account}" resolves to #${Number(resolvedByName.id)}, but accountId=${Number(acct.id)} was supplied.`);
      }
    } else if (!acct && resolvedByName) {
      acct = resolvedByName;
    }
    if (!acct) {
      throw new PreviewAbortError("Pass `accountId` (numeric) or `account` (name/alias) to identify the account.");
    }
    const acctId = Number(acct.id);
    const txnCount = await q(db, sql`SELECT COUNT(*) as cnt FROM transactions WHERE user_id = ${userId} AND account_id = ${acctId}`);
    const count = Number(txnCount[0]?.cnt ?? 0);
    a.__acct = acct;
    a.__count = count;
    return { acct, count };
  }

  // Build the delete handler ONCE (withConfirmation preview↔commit). Reused by
  // both the manage_accounts op=delete dispatcher and the delete_account alias.
  const deleteAccountHandler = withConfirmation<DeleteAccountArgs>(userId, {
    operation: "delete_account",
    tokenPayload: (a) => ({ accountId: a.__acct ? Number(a.__acct.id) : null, force: a.force === true }),
    // Gate ON when force OR the account has transactions; skip (direct delete)
    // for a clean empty account. resolve() runs here first, so the memo is
    // primed for tokenPayload/preview/commit.
    required: async (a) => {
      const { count } = await resolveDeleteAccount(a);
      return a.force === true || count > 0;
    },
    preview: async (a) => {
      const { acct, count } = await resolveDeleteAccount(a);
      const acctId = Number(acct.id);
      // Ten of the foreign keys pointing at `accounts` are ON DELETE NO ACTION,
      // so a single row in any of them makes this delete impossible. Refuse
      // HERE rather than minting a confirmation token for an operation whose
      // only possible outcome is a 23503 at commit time.
      const blockers = await getAccountDeleteBlockers(db, userId, acctId);
      if (blockers.length > 0) {
        throw new PreviewAbortError(
          `${accountDeleteBlockedMessage(blockers)} Archiving is available in the ` +
            `Finlynq web app; this tool cannot archive.`,
        );
      }
      const holdingCount = Number(
        (await q(db, sql`SELECT COUNT(*) AS cnt FROM holding_accounts WHERE user_id = ${userId} AND account_id = ${acctId}`))[0]?.cnt ?? 0,
      );
      const goalCount = Number(
        (await q(db, sql`SELECT COUNT(*) AS cnt FROM goal_accounts WHERE user_id = ${userId} AND account_id = ${acctId}`))[0]?.cnt ?? 0,
      );
      // Bank-ledger rows DO cascade and are NOT a blocker, so an otherwise
      // clean account can still silently drop its imported statement history.
      // That is the one destructive consequence left worth previewing.
      const bankRowCount = Number(
        (await q(db, sql`SELECT COUNT(*) AS cnt FROM bank_transactions WHERE user_id = ${userId} AND account_id = ${acctId}`))[0]?.cnt ?? 0,
      );
      return {
        accountId: acctId,
        name: (acct.name as string | undefined) ?? "<encrypted>",
        transactionCount: count,
        holdingLinkCount: holdingCount,
        goalLinkCount: goalCount,
        bankLedgerRowCount: bankRowCount,
        cascades:
          "holding_accounts, goal_accounts, bank_transactions, bank_daily_balances, " +
          "bank_upload_batches, holding_lots, portfolio_snapshots, email_import_rules, " +
          "simplefin_pending_transactions",
      };
    },
    commit: async (a) => {
      const { acct } = await resolveDeleteAccount(a);
      const acctId = Number(acct.id);
      const acctName = (acct.name as string | undefined) ?? "<encrypted>";
      // Load-bearing, not just a TOCTOU guard: a clean account takes the direct
      // (no-token) path, so `required` returns false and the preview — with its
      // blocker check — never runs. `required` also keys off the TRANSACTION
      // count alone, so an account with holdings but no transactions reaches
      // this line untouched. This is the only gate it passes through.
      const blockers = await getAccountDeleteBlockers(db, userId, acctId);
      if (blockers.length > 0) {
        return err(
          `${accountDeleteBlockedMessage(blockers)} Archiving is available in the ` +
            `Finlynq web app; this tool cannot archive.`,
        );
      }
      // The cascading referents (holding_accounts, goal_accounts,
      // bank_transactions, holding_lots, portfolio_snapshots, …) are dropped in
      // the same DB transaction. The NO ACTION referents are guaranteed empty
      // by the check above.
      await db.execute(sql`DELETE FROM accounts WHERE id = ${acctId} AND user_id = ${userId}`);
      // CLAUDE.md invariant: every MCP tx-mutating write must invalidate the
      // per-user tx cache. Mirrors `delete_budget` precedent.
      invalidateUserTxCache(userId);
      return text({
        success: true,
        data: {
          accountId: acctId,
          // No "N transactions also removed" suffix: a non-zero transaction
          // count now refuses the delete outright, so that branch was dead.
          message: `Account #${acctId} ("${acctName}") deleted`,
        },
      });
    },
  });

  // ── op: set_mode — lifted VERBATIM from set_account_mode ────────────────────
  // Owner-scoped UPDATE of the per-account pipeline policy. NOT a transactions
  // write → no invalidateUser. 0 rows (cross-tenant / missing) → "Not found".
  async function opSetMode(args: { accountId: number; mode: "auto" | "approve" | "manual" }): Promise<ToolResult> {
    const { accountId, mode } = args;
    const rows = await q(
      db,
      sql`
        UPDATE accounts SET mode = ${mode}
        WHERE id = ${accountId} AND user_id = ${userId}
        RETURNING id, mode
      `,
    );
    if (!rows.length) return err("Not found");
    return dataResponse({ id: Number(rows[0].id), mode: String(rows[0].mode) });
  }

  // ── consolidated tool ───────────────────────────────────────────────────────
  registerManageTool(
    server,
    "manage_accounts",
    "Manage financial accounts: `op` selects add / update / delete / set_mode. add: create an account (name/type A|L, optional currency/group/alias). update: change name/type/group/currency/note/alias (exact `accountId` or fuzzy `account`). delete: only possible while nothing references the account — transactions, holdings, loans, goals, subscriptions, recurring transactions, splits, snapshots and staged imports each block it, and the call is refused naming the counts (archive the account in the web app instead). TWO-STEP when a token is required (preview cascade counts, then commit); a clean empty account deletes directly. set_mode: set the import pipeline mode (auto|approve|manual).",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("add"),
        name: z.string().describe("Account name (must be unique)"),
        type: z.enum(["A", "L"]).describe("Account type: 'A' for asset, 'L' for liability"),
        group: z.string().optional().describe("Account group (e.g. 'Banks', 'Credit Cards', 'Investment')"),
        currency: supportedCurrencyEnum.optional().describe("ISO 4217 currency code (defaults to your display currency). Any currency you can report in is accepted."),
        note: z.string().optional().describe("Optional note"),
        alias: z.string().max(64).optional().describe("Optional short alias used to match the account when receipts or imports reference it by a non-canonical name (e.g. last 4 digits of a card, or a receipt label)."),
        credit_limit: z.number().positive().max(MAX_REASONABLE_AMOUNT).optional().describe("Credit limit of a card or credit line, in the account's currency. Liability accounts only."),
        payment_due_day: z.number().int().min(1).max(31).optional().describe("Day of the month (1-31) the card's payment is due. Liability accounts only."),
      }),
      z.object({
        op: z.literal("update"),
        accountId: z.number().int().positive().optional().describe("Account FK (accounts.id). Exact match — preferred. The only path that works without an unlocked DEK."),
        account: z.string().optional().describe("Current account name or alias (fuzzy matched against name; exact match on alias). Requires an unlocked DEK. Pass `accountId` instead when no DEK is available."),
        name: z.string().optional().describe("New name"),
        type: z.enum(["A", "L"]).optional().describe("New account type: 'A' for asset, 'L' for liability. Does not change `group` — pass that separately if the new type should also move it (e.g. to \"Liability\")."),
        group: z.string().optional().describe("New group"),
        currency: supportedCurrencyEnum.optional().describe("New ISO 4217 currency code."),
        note: z.string().optional().describe("New note"),
        alias: z.string().max(64).optional().describe("New alias — short shorthand used to match receipts/imports. Pass an empty string to clear."),
        emergency_fund: z.enum(["auto", "include", "exclude"]).optional().describe("Whether the account counts toward the emergency fund in the financial health score: 'include' (also an investment account, at market value), 'exclude', or 'auto' (bank, cash and savings accounts that are not investment accounts)."),
        credit_limit: z.number().positive().max(MAX_REASONABLE_AMOUNT).nullable().optional().describe("Credit limit of a card or credit line, in the account's currency; null removes it. Liability accounts only. get_account_balances then returns available credit and % used."),
        payment_due_day: z.number().int().min(1).max(31).nullable().optional().describe("Day of the month (1-31) the card's payment is due; null removes it. Liability accounts only. get_account_balances then returns the next due date."),
      }),
      z.object({
        op: z.literal("delete"),
        accountId: z.number().int().positive().optional().describe("Account FK (accounts.id). Exact match — preferred and the only way to delete when the DEK is not unlocked."),
        account: z.string().optional().describe("Account name or alias (fuzzy). Requires an unlocked DEK. Pass `accountId` instead when no DEK is available."),
        force: z.boolean().optional().describe("Retained for compatibility; it cannot override a foreign key. An account is deletable only while nothing references it, so this flag only forces the confirmation-token two-step on an already-clean account."),
        confirmation_token: z.string().optional().describe("Omit to preview; pass the preview's token to commit a non-empty/force delete. Single-use, 5-min TTL. Not needed to delete a clean empty account."),
      }),
      z.object({
        op: z.literal("set_mode"),
        accountId: z.number().int().positive().describe("accounts.id."),
        mode: z.enum(["auto", "approve", "manual"]).describe("New import pipeline mode for this account."),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "add":
          return opAdd(input);
        case "update":
          return opUpdate(input);
        case "delete":
          return deleteAccountHandler(input);
        case "set_mode":
          return opSetMode(input);
      }
    },
  );

}
