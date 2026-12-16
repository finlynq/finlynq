/**
 * MCP HTTP tool group: subscriptions (FINLYNQ-109 extraction).
 *
 * Handler bodies moved VERBATIM out of register-tools-pg.ts. The only edits
 * are the enclosing function wrapper + the shared-state destructure from ctx.
 * Do not reformat or re-logic the handlers.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  q,
  text,
  err,
  dataResponse,
  decryptNameish,
  resolveEntity,
  resolveOrReport,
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
  decryptField,
} from "../../src/lib/crypto/envelope";
import {
  encryptName,
  nameLookup,
} from "../../src/lib/crypto/encrypted-columns";
import {
  getUserTransactions,
} from "../../src/lib/mcp/user-tx-cache";
import {
  signPreviewToken,
  verifyPreviewToken,
} from "./_confirm";
import {
  ymdDate,
} from "../lib/date-validators";
import { resolveReportingCurrency } from "../reporting-currency";
import { getRate } from "../../src/lib/fx-service";
import { tagAmount } from "../currency-tagging";
import { registerManageTool } from "./_consolidate";
import { monthlyEquivalent, normalizeFrequency } from "../../src/lib/subscriptions/schedule";
import { advanceStaleSubscriptionDatesSafe } from "../../src/lib/subscriptions/advance-next-dates";
import {
  DismissalError,
  MAX_DISMISSALS_PER_CALL,
  dismissPayees,
  dismissedLookups,
  listDismissals,
  undismiss,
  withoutDismissed,
} from "../../src/lib/subscriptions/dismissals";

type ToolResult = { content: Array<{ type: "text"; text: string }> };

// Billing cadences. "biweekly" + "semiannual" added with the merged
// Subscriptions page (2026-10); "yearly" stays accepted for older callers and is
// stored as its canonical "annual" (lib/subscriptions/schedule.ts).
const cadenceEnum = z.enum(["weekly", "biweekly", "monthly", "quarterly", "semiannual", "annual", "yearly"]);
type SubscriptionCadence = z.infer<typeof cadenceEnum>;

export function registerSubscriptionsTools(server: McpServer, ctx: PgToolContext) {
  const { db, userId, dek, encNote, decNote } = ctx;


  // Currency resolution for subscription writes (feedback #7). Both create
  // paths used to hardcode "CAD", which stamped every subscription created
  // without an explicit currency — including every auto-detected one — with a
  // currency the user may not even hold. Order: explicit > owning account's
  // currency > the user's reporting/display currency.
  async function resolveSubscriptionCurrency(
    explicit: string | null | undefined,
    accountId: number | null,
  ): Promise<string> {
    const given = explicit?.trim().toUpperCase();
    if (given) return given;
    if (accountId != null) {
      const acct = await q(db, sql`
        SELECT currency FROM accounts WHERE id = ${accountId} AND user_id = ${userId}
      `);
      const fromAccount = acct[0]?.currency ? String(acct[0].currency).trim().toUpperCase() : "";
      if (fromAccount) return fromAccount;
    }
    return resolveReportingCurrency(db, userId, null);
  }

  // FINLYNQ-263 phase 2 — list/add/bulk_add/update/delete_subscription folded
  // into manage_subscriptions (op discriminator; add accepts single or items[];
  // list accepts include_summary, absorbing get_subscription_summary from
  // reads.ts). Bodies lifted VERBATIM; old names stay hidden aliases.
  // detect_subscriptions stays 1:1.

  // ── op: list — lifted VERBATIM from list_subscriptions ─────────────────────
  async function opList(args: { status?: "active" | "paused" | "cancelled" | "all" }): Promise<ToolResult> {
      const { status } = args;
      // Roll passed next-payment dates forward (lib/subscriptions/advance-next-dates.ts).
      await advanceStaleSubscriptionDatesSafe(db, userId);
      // Stream D Phase 4: s.name + c.name + a.name dropped — read *_ct only.
      const raw = await q(db, sql`
        SELECT s.id, s.name_ct, s.amount, s.currency, s.frequency, s.next_date, s.status, s.type,
               s.cancel_reminder_date, s.notes,
               s.category_id, c.name_ct AS category_name_ct,
               s.account_id, a.name_ct AS account_name_ct
        FROM subscriptions s
        LEFT JOIN categories c ON c.id = s.category_id
        LEFT JOIN accounts a ON a.id = s.account_id
        WHERE s.user_id = ${userId}
          ${status && status !== "all" ? sql`AND s.status = ${status}` : sql``}
        ORDER BY s.status
      `);
      // Issue #207 — explicit field whitelist so *_ct ciphertexts never escape
      // the encryption boundary. Spreading `r` (`...r`) would carry name_ct,
      // category_name_ct, and account_name_ct through to the client.
      const rows = raw.map((r) => ({
        id: r.id,
        amount: r.amount,
        currency: r.currency,
        frequency: r.frequency,
        next_date: r.next_date,
        status: r.status,
        type: r.type,
        cancel_reminder_date: r.cancel_reminder_date,
        // Free-text notes is user-DEK encrypted at rest (2026-06-01).
        notes: decNote(r.notes as string | null),
        category_id: r.category_id,
        account_id: r.account_id,
        name: r.name_ct && dek ? decryptField(dek, r.name_ct) : null,
        category_name: r.category_name_ct && dek ? decryptField(dek, r.category_name_ct) : null,
        account_name: r.account_name_ct && dek ? decryptField(dek, r.account_name_ct) : null,
      }));
      return text({ success: true, data: rows });
  }

  // ── op: add (single) — lifted VERBATIM from add_subscription ───────────────
  async function opAddSingle(args: {
    name: string;
    amount: number;
    cadence: SubscriptionCadence;
    next_billing_date: string;
    currency?: string;
    category?: string;
    category_id?: number;
    account?: string;
    account_id?: number;
    notes?: string;
    type?: "bill" | "income";
  }): Promise<ToolResult> {
      const { name, amount, cadence, next_billing_date, currency, category, category_id, account, account_id, notes, type } = args;
      // Stream D Phase 4: subscriptions.name plaintext column dropped — uniqueness
      // gate now relies on name_lookup HMAC. No DEK ⇒ no lookup ⇒ refuse cleanly.
      if (!dek) return err("Cannot create subscription without an unlocked DEK (Stream D Phase 4).");
      const lookup = nameLookup(dek, name);
      const existing = await q(db, sql`
        SELECT id FROM subscriptions
        WHERE user_id = ${userId} AND name_lookup = ${lookup}
      `);
      if (existing.length) return err(`Subscription "${name}" already exists (id: ${existing[0].id})`);

      // FINLYNQ-267: resolve category/account via the shared envelope — a
      // mistyped name is REFUSED and a 2+ match returns an ambiguous list;
      // `category_id`/`account_id` are FK fast-paths.
      let categoryId: number | null = null;
      if (category_id != null || category) {
        const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
        const allCats = decryptNameish(rawCats, dek);
        const out = resolveOrReport("category", resolveEntity({ entity: "category", id: category_id, name: category, options: allCats }));
        if ("report" in out) return out.report;
        categoryId = out.id;
      }
      let accountId: number | null = null;
      if (account_id != null || account) {
        const rawAccounts = await q(db, sql`
          SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
        `);
        const allAccounts = decryptNameish(rawAccounts, dek);
        const out = resolveOrReport("account", resolveEntity({ entity: "account", id: account_id, name: account, options: allAccounts }));
        if ("report" in out) return out.report;
        accountId = out.id;
      }
      // Currency resolution (feedback #7): explicit > resolved account's
      // currency > the user's reporting currency. A hardcoded "CAD" default
      // stamped subscriptions with a currency the user may not even hold.
      const resolvedCurrency = await resolveSubscriptionCurrency(currency, accountId);
      const n = dek ? encryptName(dek, name) : { ct: null, lookup: null };
      // Stream D Phase 4 — plaintext name dropped.
      const result = await q(db, sql`
        INSERT INTO subscriptions (user_id, amount, currency, frequency, category_id, account_id, next_date, status, type, notes, name_ct, name_lookup)
        VALUES (${userId}, ${amount}, ${resolvedCurrency}, ${normalizeFrequency(cadence) ?? "monthly"}, ${categoryId}, ${accountId}, ${next_billing_date}, 'active', ${type ?? "bill"}, ${notes != null ? encNote(notes) : null}, ${n.ct}, ${n.lookup})
        RETURNING id
      `);
      return text({ success: true, data: { id: Number(result[0]?.id), message: `Subscription "${name}" created — ${resolvedCurrency} ${amount} ${cadence}, next ${next_billing_date}` } });
  }

  // ── op: update — lifted VERBATIM from update_subscription ──────────────────
  async function opUpdate(args: {
    id: number;
    name?: string;
    amount?: number;
    cadence?: SubscriptionCadence;
    next_billing_date?: string;
    currency?: string;
    category?: string;
    category_id?: number;
    account?: string;
    account_id?: number;
    status?: "active" | "paused" | "cancelled";
    type?: "bill" | "income";
    cancel_reminder_date?: string;
    notes?: string;
  }): Promise<ToolResult> {
      const { id, name, amount, cadence, next_billing_date, currency, category, category_id, account, account_id, status, type, cancel_reminder_date, notes } = args;
      const existing = await q(db, sql`SELECT id FROM subscriptions WHERE id = ${id} AND user_id = ${userId}`);
      if (!existing.length) return err(`Subscription #${id} not found`);

      // FINLYNQ-267: `*_id` FK fast-path wins; a name resolves via the shared
      // envelope (mistyped → refuse, 2+ → ambiguous). Empty string on the NAME
      // param still CLEARS the link (unchanged legacy behavior).
      let categoryIdUpdate: number | null | undefined;
      if (category_id != null) {
        const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
        const allCats = decryptNameish(rawCats, dek);
        const out = resolveOrReport("category", resolveEntity({ entity: "category", id: category_id, options: allCats }));
        if ("report" in out) return out.report;
        categoryIdUpdate = out.id;
      } else if (category !== undefined) {
        if (category === "") categoryIdUpdate = null;
        else {
          const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
          const allCats = decryptNameish(rawCats, dek);
          const out = resolveOrReport("category", resolveEntity({ entity: "category", name: category, options: allCats }));
          if ("report" in out) return out.report;
          categoryIdUpdate = out.id;
        }
      }
      let accountIdUpdate: number | null | undefined;
      if (account_id != null) {
        const rawAccounts = await q(db, sql`
          SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
        `);
        const allAccounts = decryptNameish(rawAccounts, dek);
        const out = resolveOrReport("account", resolveEntity({ entity: "account", id: account_id, options: allAccounts }));
        if ("report" in out) return out.report;
        accountIdUpdate = out.id;
      } else if (account !== undefined) {
        if (account === "") accountIdUpdate = null;
        else {
          const rawAccounts = await q(db, sql`
            SELECT id, name_ct, alias_ct FROM accounts WHERE user_id = ${userId}
          `);
          const allAccounts = decryptNameish(rawAccounts, dek);
          const out = resolveOrReport("account", resolveEntity({ entity: "account", name: account, options: allAccounts }));
          if ("report" in out) return out.report;
          accountIdUpdate = out.id;
        }
      }

      // Stream D Phase 4 — plaintext name dropped.
      const updates: ReturnType<typeof sql>[] = [];
      if (name !== undefined) {
        if (!dek) return err("Cannot rename subscription without an unlocked DEK (Stream D Phase 4).");
        const n = encryptName(dek, name);
        updates.push(sql`name_ct = ${n.ct}`, sql`name_lookup = ${n.lookup}`);
      }
      if (amount !== undefined) updates.push(sql`amount = ${amount}`);
      if (cadence !== undefined) updates.push(sql`frequency = ${normalizeFrequency(cadence) ?? "monthly"}`);
      if (next_billing_date !== undefined) updates.push(sql`next_date = ${next_billing_date}`);
      if (currency !== undefined) updates.push(sql`currency = ${currency}`);
      if (categoryIdUpdate !== undefined) updates.push(sql`category_id = ${categoryIdUpdate}`);
      if (accountIdUpdate !== undefined) updates.push(sql`account_id = ${accountIdUpdate}`);
      if (status !== undefined) updates.push(sql`status = ${status}`);
      if (type !== undefined) updates.push(sql`type = ${type}`);
      if (cancel_reminder_date !== undefined) updates.push(sql`cancel_reminder_date = ${cancel_reminder_date}`);
      if (notes !== undefined) updates.push(sql`notes = ${notes != null ? encNote(notes) : null}`);
      if (!updates.length) return err("No fields to update");

      await db.execute(sql`UPDATE subscriptions SET ${sql.join(updates, sql`, `)} WHERE id = ${id} AND user_id = ${userId}`);
      return text({ success: true, data: { id, message: `Subscription #${id} updated (${updates.length} field(s))` } });
  }

  // ── op: delete — id OR resolver name (FINLYNQ-273) ─────────────────────────
  // Was id-only. Subscription names live in `name_ct` (decryptable), so a name
  // path resolves through the shared envelope (id fast-path wins; mistyped →
  // refuse with a `Did you mean` list; 2+ → ambiguous) — the SAME refusal shape
  // as goals/holdings/categories.
  async function opDelete(args: { id?: number; name?: string }): Promise<ToolResult> {
      const { id, name } = args;
      if (id == null && (name == null || name === "")) {
        return err("Pass `id` (numeric) or `name` (fuzzy) to identify the subscription.");
      }
      let subId = id;
      if (subId == null) {
        if (!dek) return err("Cannot resolve subscription by name without an unlocked DEK (Stream D Phase 4). Pass `id` instead.");
        const rawSubs = await q(db, sql`SELECT id, name_ct FROM subscriptions WHERE user_id = ${userId}`);
        const allSubs = decryptNameish(rawSubs, dek);
        const out = resolveOrReport("subscription", resolveEntity({ entity: "subscription", name, options: allSubs }));
        if ("report" in out) return out.report;
        subId = out.id;
      }
      const existing = await q(db, sql`SELECT id, name_ct FROM subscriptions WHERE id = ${subId} AND user_id = ${userId}`);
      if (!existing.length) return err(`Subscription #${subId} not found`);
      // Stream D Phase 4: name plaintext dropped — decrypt name_ct via DEK.
      const decryptedName = existing[0].name_ct && dek ? decryptField(dek, String(existing[0].name_ct)) : null;
      await db.execute(sql`DELETE FROM subscriptions WHERE id = ${subId} AND user_id = ${userId}`);
      return text({ success: true, data: { id: subId, message: `Subscription "${decryptedName ?? `#${subId}`}" deleted` } });
  }

  // ── opSummary — lifted VERBATIM from get_subscription_summary (was reads.ts) ─
  async function opSummary(args: { reportingCurrency?: string }): Promise<ToolResult> {
      const { reportingCurrency } = args;
      await advanceStaleSubscriptionDatesSafe(db, userId);
      const rawSubs = await q(db, sql`
        SELECT s.id, s.name_ct, s.amount, s.currency, s.frequency, s.next_date, s.status, s.type,
               c.name_ct AS category_name_ct
        FROM subscriptions s
        LEFT JOIN categories c ON s.category_id = c.id
        WHERE s.user_id = ${userId}
        ORDER BY s.status
      `);
      // Issue #207 — explicit whitelist so *_ct ciphertexts never escape via
      // the downstream `taggedSubs` spread. Building a clean shape here means
      // `taggedSubs.map(s => ({ ...s, ... }))` below carries no ciphertext.
      const subs: Row[] = rawSubs.map((r) => ({
        id: r.id,
        amount: r.amount,
        currency: r.currency,
        frequency: r.frequency,
        next_date: r.next_date,
        status: r.status,
        type: r.type === "income" ? "income" : "bill",
        category_id: r.category_id,
        name: r.name_ct && dek ? decryptField(dek, r.name_ct) : null,
        category_name: r.category_name_ct && dek ? decryptField(dek, r.category_name_ct) : null,
      }));

      const active = subs.filter(s => s.status === "active");

      const reporting = await resolveReportingCurrency(db, userId, reportingCurrency);
      const today = new Date().toISOString().split("T")[0];
      const fxByCcy = new Map<string, number>();
      for (const ccy of new Set(active.map(s => String(s.currency ?? reporting)))) {
        fxByCcy.set(ccy, await getRate(ccy, reporting, today, userId));
      }

      // Feedback #36: income rows are money in, never a cost.
      let totalMonthlyCostReporting = 0;
      let totalMonthlyIncomeReporting = 0;
      const taggedSubs = subs.map(s => {
        const ccy = String(s.currency ?? reporting);
        const fx = fxByCcy.get(ccy) ?? 1;
        return {
          ...s,
          amountTagged: tagAmount(Number(s.amount), ccy, "account"),
          amountReporting: tagAmount(Number(s.amount) * fx, reporting, "reporting"),
        };
      });
      for (const s of active) {
        const ccy = String(s.currency ?? reporting);
        const fx = fxByCcy.get(ccy) ?? 1;
        const monthly = monthlyEquivalent(Number(s.amount) * fx, String(s.frequency ?? ""));
        if (s.type === "income") totalMonthlyIncomeReporting += monthly;
        else totalMonthlyCostReporting += monthly;
      }

      const thirtyDays = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];
      const upcoming = active
        .filter(s => s.next_date && s.next_date >= today && s.next_date <= thirtyDays)
        .map(s => {
          const ccy = String(s.currency ?? reporting);
          const fx = fxByCcy.get(ccy) ?? 1;
          return {
            name: s.name,
            type: s.type,
            amount: s.amount,
            date: s.next_date,
            currency: s.currency,
            amountTagged: tagAmount(Number(s.amount), ccy, "account"),
            amountReporting: tagAmount(Number(s.amount) * fx, reporting, "reporting"),
          };
        })
        .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));

      return dataResponse({
        reportingCurrency: reporting,
        totalMonthlyCost: tagAmount(totalMonthlyCostReporting, reporting, "reporting"),
        totalAnnualCost: tagAmount(totalMonthlyCostReporting * 12, reporting, "reporting"),
        totalMonthlyIncome: tagAmount(totalMonthlyIncomeReporting, reporting, "reporting"),
        activeCount: active.length,
        totalCount: subs.length,
        upcomingRenewals: upcoming,
        subscriptions: taggedSubs,
        // FINLYNQ-268 (phase 4, flow axis): subscription costs are recurring
        // cash-flow figures (monthly/annual spend), not portfolio valuation.
        basis: "cash_flow",
      });
  }

  // ── op: list with optional summary ─────────────────────────────────────────
  // list_subscriptions alias → opList (byte-identical). manage_subscriptions
  // op:list with include_summary:true also runs opSummary and merges it under a
  // `summary` key; without it, returns the plain list unchanged.
  async function opListWithOptionalSummary(args: {
    status?: "active" | "paused" | "cancelled" | "all";
    include_summary?: boolean;
    reportingCurrency?: string;
  }): Promise<ToolResult> {
    const listRes = await opList({ status: args.status });
    if (args.include_summary !== true) return listRes;
    const summaryRes = await opSummary({ reportingCurrency: args.reportingCurrency });
    const listPayload = JSON.parse(listRes.content[0].text);
    const summaryPayload = JSON.parse(summaryRes.content[0].text);
    return text({ ...listPayload, summary: summaryPayload.data });
  }

  // ─── Part 2 tail — detect_subscriptions + bulk_add_subscriptions ───────────

  // ── detect_subscriptions ───────────────────────────────────────────────────
  server.tool(
    "detect_subscriptions",
    "Scan recent transactions and return candidate subscriptions. Candidates are payees with 3+ regular-cadence occurrences and stable amounts (read from the decrypted tx cache). Returns a confirmationToken for bulk_add_subscriptions. `avgAmount` on each candidate is always positive (matches the `subscriptions.amount` storage convention).",
    {
      lookback_months: z.number().optional().describe("Months of history to scan (default 6)"),
    },
    async ({ lookback_months }) => {
      const months = lookback_months ?? 6;
      const since = new Date();
      since.setMonth(since.getMonth() - months);
      const sinceStr = since.toISOString().split("T")[0];

      const all = await getUserTransactions(userId, dek);
      // Skip rows where payee looks like ciphertext (missing DEK) — we can't
      // meaningfully group on those.
      const recent = all.filter(
        (t) => t.date >= sinceStr && t.payee && !t.payee.startsWith("v1:")
      );

      // Group by normalized payee. Normalization: lowercase + collapse runs
      // of whitespace. Fancy merchant-name cleanup is out of scope here.
      const groups = new Map<string, typeof recent>();
      for (const t of recent) {
        const key = t.payee.toLowerCase().replace(/\s+/g, " ").trim();
        if (!key) continue;
        const list = groups.get(key) ?? [];
        list.push(t);
        groups.set(key, list);
      }

      type Candidate = {
        payee: string;
        avgAmount: number;
        cadence: "weekly" | "monthly" | "quarterly" | "annual";
        confidence: number;
        sampleTransactionIds: number[];
        occurrences: number;
      };
      const candidates: Candidate[] = [];

      for (const [, txs] of groups) {
        if (txs.length < 3) continue;
        // Order ascending by date for interval math.
        txs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

        const amounts = txs.map((t) => t.amount);
        const avg = amounts.reduce((s, n) => s + n, 0) / amounts.length;
        if (Math.abs(avg) < 0.01) continue; // zero-amount noise

        // Amount stability: stddev within 5% of |avg|.
        const stddev = Math.sqrt(
          amounts.reduce((s, n) => s + (n - avg) ** 2, 0) / amounts.length
        );
        const stableAmount = stddev <= Math.abs(avg) * 0.05;
        if (!stableAmount) continue;

        // Interval in days between consecutive txs.
        const intervals: number[] = [];
        for (let i = 1; i < txs.length; i++) {
          const d1 = new Date(txs[i - 1].date + "T00:00:00Z").getTime();
          const d2 = new Date(txs[i].date + "T00:00:00Z").getTime();
          intervals.push(Math.round((d2 - d1) / 86400000));
        }
        const avgInt = intervals.reduce((s, n) => s + n, 0) / intervals.length;

        let cadence: Candidate["cadence"] | null = null;
        let tol = 0;
        if (Math.abs(avgInt - 7) <= 1) { cadence = "weekly"; tol = 1; }
        else if (Math.abs(avgInt - 30) <= 3) { cadence = "monthly"; tol = 3; }
        else if (Math.abs(avgInt - 91) <= 7) { cadence = "quarterly"; tol = 7; }
        else if (Math.abs(avgInt - 365) <= 15) { cadence = "annual"; tol = 15; }
        if (!cadence) continue;

        const regular = intervals.every((n) => Math.abs(n - avgInt) <= tol);
        if (!regular) continue;

        // Confidence: count + regularity + amount tightness.
        const countScore = Math.min(1, txs.length / 6); // 6+ = 1.0
        const amtTightness = Math.abs(avg) > 0 ? 1 - Math.min(1, stddev / Math.abs(avg)) : 1;
        const intTightness = 1 - Math.min(1, (stddev === 0 ? 0 : 0) + 0);
        const _ = intTightness;
        const confidence = Math.round(((countScore * 0.4) + (amtTightness * 0.6)) * 100) / 100;

        candidates.push({
          payee: txs[0].payee, // keep the casing from the first row
          avgAmount: Math.round(Math.abs(avg) * 100) / 100,
          cadence,
          confidence,
          occurrences: txs.length,
          sampleTransactionIds: txs.slice(-5).map((t) => t.id),
        });
      }

      // GH #428 — payees the user marked "Not a subscription" are never offered.
      const dismissedSet = await dismissedLookups(userId);
      const kept = withoutDismissed(candidates, (c) => c.payee, dismissedSet, dek);
      const dismissedCount = candidates.length - kept.length;
      candidates.length = 0;
      candidates.push(...kept);
      candidates.sort((a, b) => b.confidence - a.confidence || b.occurrences - a.occurrences);

      // Payload for the token: just the list Claude is authorised to commit.
      // We don't encode the lookback window — Claude could re-run detect with
      // a different window and the candidates would differ, so we sign the
      // actual shortlist shape it saw.
      const approvable = candidates.map((c) => ({
        payee: c.payee,
        amount: c.avgAmount,
        cadence: c.cadence,
      }));
      const token = candidates.length
        ? signPreviewToken(userId, "bulk_add_subscriptions", { candidates: approvable })
        : "";

      return text({
        success: true,
        data: {
          scanned: recent.length,
          cacheDegraded: all.length > 0 && all.every((t) => t.payee.startsWith("v1:")),
          candidates,
          confirmationToken: token,
          dismissedCount,
        },
      });
    }
  );


  // ── op: add (bulk) — lifted VERBATIM from bulk_add_subscriptions ───────────
  async function opBulkAdd(args: {
    candidates: Array<{
      payee: string;
      amount: number;
      cadence: "weekly" | "monthly" | "quarterly" | "annual";
      next_billing_date?: string;
      category_id?: number;
    }>;
    confirmation_token: string;
  }): Promise<ToolResult> {
      const { candidates, confirmation_token } = args;
      // The token is signed over {payee, amount, cadence} only — additional
      // fields (next_billing_date, category_id) don't change the approval.
      const approvable = candidates.map((c) => ({
        payee: c.payee,
        amount: c.amount,
        cadence: c.cadence,
      }));
      const check = verifyPreviewToken(confirmation_token, userId, "bulk_add_subscriptions", { candidates: approvable });
      if (!check.valid) return err(`Confirmation token invalid: ${check.reason}. Re-run detect_subscriptions.`);

      const today = new Date();
      const addInterval = (base: Date, cadence: string): string => {
        const d = new Date(base);
        if (cadence === "weekly") d.setDate(d.getDate() + 7);
        else if (cadence === "monthly") d.setMonth(d.getMonth() + 1);
        else if (cadence === "quarterly") d.setMonth(d.getMonth() + 3);
        else d.setFullYear(d.getFullYear() + 1);
        return d.toISOString().split("T")[0];
      };

      let created = 0;
      const skipped: string[] = [];
      // Bulk-add carries no account, so every row lands in the user's own
      // reporting currency rather than a hardcoded 'CAD' (feedback #7).
      const bulkCurrency = await resolveSubscriptionCurrency(null, null);
      for (const c of candidates) {
        // Stream D Phase 4 — plaintext name dropped; lookup-only dedup +
        // encrypted insert. DEK is required.
        if (!dek) return err("Cannot create subscriptions without an unlocked DEK (Stream D Phase 4).");
        const lookupHash = nameLookup(dek, c.payee);
        const existing = await q(db, sql`
          SELECT id FROM subscriptions WHERE user_id = ${userId} AND name_lookup = ${lookupHash}
        `);
        if (existing.length) { skipped.push(c.payee); continue; }
        const next = c.next_billing_date ?? addInterval(today, c.cadence);
        const enc = encryptName(dek, c.payee);
        await db.execute(sql`
          INSERT INTO subscriptions (user_id, amount, currency, frequency, category_id, account_id, next_date, status, notes, name_ct, name_lookup)
          VALUES (${userId}, ${c.amount}, ${bulkCurrency}, ${c.cadence}, ${c.category_id ?? null}, NULL, ${next}, 'active', 'Auto-detected by MCP', ${enc.ct}, ${enc.lookup})
        `);
        created++;
      }
      return text({ success: true, data: { created, skipped, message: `Created ${created} subscription(s); skipped ${skipped.length} existing` } });
  }

  // ── consolidated tool: manage_subscriptions ────
  registerManageTool(
    server,
    "manage_subscriptions",
    "Manage subscriptions and dismissed suggestions: `op` picks the action. Ops: add / update / delete / list / dismiss_suggestion / undismiss_suggestion / list_dismissed. add: one (name/amount/cadence/next_billing_date) or many (pass `items[]` + the `confirmation_token` from detect_subscriptions). update: change any field by id. delete: remove by id. list: raw editable rows (filter by `status`); `include_summary:true` also adds cost/renewal totals under a `summary` key. A row's `type` is bill (money out) or income (money in, kept out of the cost totals). dismiss_suggestion: mark detected payees as not subscriptions so detect_subscriptions and the app stop suggesting them (kept even if a subscription with that name is later deleted). undismiss_suggestion: undo by `ids` or `payees`. list_dismissed: the dismissed payees.",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("add"),
        // Single-add fields (used when `items` is omitted):
        name: z.string().optional().describe("Subscription name (unique per user). For a single add."),
        amount: z.number().positive().optional().describe("Amount per billing cycle (must be > 0). For a single add."),
        cadence: cadenceEnum.optional().describe("Billing frequency. For a single add."),
        next_billing_date: ymdDate.optional().describe("Next billing date (YYYY-MM-DD). For a single add."),
        currency: supportedCurrencyEnum.optional().describe("ISO 4217 currency code (defaults to your display currency)."),
        category: z.string().optional().describe("Category name (fuzzy matched — mistyped/unmatched is REFUSED, never silently unlinked). Single add."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name. Single add."),
        account: z.string().optional().describe("Account name or alias (fuzzy matched against name; exact match on alias — mistyped/unmatched is REFUSED). Single add."),
        account_id: z.number().int().positive().optional().describe("Account FK fast-path — wins over the fuzzy `account` name. Single add."),
        notes: z.string().optional(),
        type: z.enum(["bill", "income"]).optional().describe("bill (money out, default) or income (money in, e.g. a salary). The amount stays positive either way. Single add."),
        // Bulk-add fields (used when `items` is present):
        items: z.array(z.object({
          payee: z.string(),
          amount: z.number(),
          cadence: z.enum(["weekly", "monthly", "quarterly", "annual"]),
          next_billing_date: ymdDate.optional().describe("YYYY-MM-DD. Defaults to today + cadence interval"),
          category_id: z.number().optional(),
        })).min(1).optional().describe("Bulk add — the candidates returned by detect_subscriptions. Requires `confirmation_token`."),
        confirmation_token: z.string().optional().describe("Token from detect_subscriptions — required when `items` is passed."),
      }),
      z.object({
        op: z.literal("update"),
        id: z.number().describe("Subscription id"),
        name: z.string().optional(),
        amount: z.number().positive().optional().describe("Amount per billing cycle (must be > 0)"),
        cadence: cadenceEnum.optional(),
        next_billing_date: ymdDate.optional().describe("YYYY-MM-DD"),
        currency: supportedCurrencyEnum.optional().describe("ISO 4217 currency code."),
        category: z.string().optional().describe("Category name (fuzzy — mistyped/unmatched is REFUSED). Empty string clears."),
        category_id: z.number().int().positive().optional().describe("Category FK fast-path — wins over the fuzzy `category` name."),
        account: z.string().optional().describe("Account name or alias (fuzzy matched against name; exact match on alias — mistyped/unmatched is REFUSED). Empty string clears."),
        account_id: z.number().int().positive().optional().describe("Account FK fast-path — wins over the fuzzy `account` name."),
        status: z.enum(["active", "paused", "cancelled"]).optional(),
        type: z.enum(["bill", "income"]).optional().describe("bill (money out) or income (money in)."),
        cancel_reminder_date: ymdDate.optional().describe("YYYY-MM-DD"),
        notes: z.string().optional(),
      }),
      z.object({
        op: z.literal("delete"),
        id: z.number().int().positive().optional().describe("Subscription FK fast-path — wins over the fuzzy `name`. Pass this OR `name`."),
        name: z.string().optional().describe("Subscription name (fuzzy matched — mistyped/unmatched is REFUSED with a `Did you mean` list; 2+ → ambiguous). Requires an unlocked DEK. Pass `id` instead when no DEK is available."),
      }),
      z.object({
        op: z.literal("list"),
        status: z.enum(["active", "paused", "cancelled", "all"]).optional().describe("Filter by status (default: all)"),
        include_summary: z.boolean().optional().describe("When true, ALSO return aggregate monthly/annual cost + upcoming renewals under a `summary` key."),
        reportingCurrency: z.string().optional().describe("ISO code for the summary totals; defaults to user's display currency. Only used with include_summary."),
      }),
      z.object({
        op: z.literal("dismiss_suggestion"),
        payees: z.array(z.string().min(1)).min(1).max(MAX_DISMISSALS_PER_CALL).describe("Payee names exactly as detect_subscriptions returned them (case and spacing don't matter)."),
      }),
      z.object({
        op: z.literal("undismiss_suggestion"),
        ids: z.array(z.number().int().positive()).optional().describe("Dismissal ids from list_dismissed."),
        payees: z.array(z.string().min(1)).optional().describe("Payee names to suggest again."),
      }),
      z.object({
        op: z.literal("list_dismissed"),
      }),
    ]),
    async (input) => {
      switch (input.op) {
        case "add":
          if (input.items !== undefined) {
            return opBulkAdd({ candidates: input.items, confirmation_token: input.confirmation_token ?? "" });
          }
          return opAddSingle({
            name: input.name ?? "",
            amount: input.amount ?? 0,
            cadence: input.cadence ?? "monthly",
            next_billing_date: input.next_billing_date ?? new Date().toISOString().split("T")[0],
            currency: input.currency,
            category: input.category,
            // FK fast-paths — MUST be forwarded so `*_id` wins over the fuzzy
            // name (CLAUDE.md invariant). The removed `add_subscription` alias
            // forwarded these; dropping them here silently lost the fast-path.
            category_id: input.category_id,
            account: input.account,
            account_id: input.account_id,
            notes: input.notes,
            type: input.type,
          });
        case "update":
          return opUpdate(input);
        case "delete":
          return opDelete(input);
        case "list":
          return opListWithOptionalSummary(input);
        case "dismiss_suggestion": {
          if (!dek) return err("Dismissing a suggestion needs your data unlocked (sign in again).");
          try {
            const r = await dismissPayees(userId, dek, input.payees);
            return text({ success: true, data: { ...r, payees: input.payees.length } });
          } catch (e) {
            if (e instanceof DismissalError) return err(e.message);
            throw e;
          }
        }
        case "undismiss_suggestion": {
          try {
            const r = await undismiss(userId, dek, { ids: input.ids, payees: input.payees });
            return text({ success: true, data: r });
          } catch (e) {
            if (e instanceof DismissalError) return err(e.message);
            throw e;
          }
        }
        case "list_dismissed": {
          const dismissals = await listDismissals(userId, dek);
          return text({ success: true, data: { dismissals, locked: !dek } });
        }
      }
    },
  );

}
