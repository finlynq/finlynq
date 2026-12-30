/**
 * MCP HTTP tool group: categories (FINLYNQ-109 extraction).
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
  resolveEntity,
  formatResolveFailure,
  decryptNameish,
  type Row,
  type DbLike,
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
import {
  signPreviewToken,
  verifyPreviewToken,
  withConfirmation,
  PreviewAbortError,
} from "./_confirm";
import { registerManageTool } from "./_consolidate";
import {
  getCategoryDeleteBlockers,
  categoryDeleteBlockedMessage,
  type CategoryDeleteBlocker,
} from "../../src/lib/categories/delete-blockers";
import {
  categoryGroupBudgetImpact,
  categoryTypeChangeRefusal,
  describeCategoryTypeImpact,
  loadCategoryTypeImpact,
} from "../../src/lib/categories/category-change";

/**
 * Why a category can't be deleted yet: the shared foreign-key refusal (same
 * wording as the web route) plus rules, which reference a category inside
 * JSONB and so are not among the foreign-key blockers.
 */
function categoryInUseMessage(blockers: CategoryDeleteBlocker[], ruleCount: number): string {
  const parts: string[] = [];
  if (blockers.length > 0) parts.push(categoryDeleteBlockedMessage(blockers));
  if (ruleCount > 0) {
    parts.push(
      `${ruleCount} rule${ruleCount === 1 ? "" : "s"} still set this category; change or delete ${ruleCount === 1 ? "it" : "them"} with manage_rules first.`,
    );
  }
  parts.push(
    "Move transactions with preview_bulk_categorize + execute_bulk_categorize; budgets with manage_budgets; subscriptions with manage_subscriptions.",
  );
  return parts.join(" ");
}

type ToolResult = { content: Array<{ type: "text"; text: string }> };

export function registerCategoriesTools(server: McpServer, ctx: PgToolContext) {
  const { db, userId, dek, encNote } = ctx;


  // ── op: delete (preview) — lifted VERBATIM from preview_delete_category ─────
  async function opDeletePreview(args: { id?: number; name?: string }): Promise<ToolResult> {
    const { id, name } = args;
    if (id == null && (name == null || name === "")) {
      return err("Pass exactly one of `id` (numeric) or `name` (fuzzy).");
    }
    // Resolve the category id. Same Stream-D-Phase-4 pattern as `delete_budget`.
    let cat: Row | null = null;
    if (id != null) {
      const rows = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId} AND id = ${id}`);
      if (!rows.length) return err(`Category #${id} not found.`);
      cat = decryptNameish(rows, dek)[0];
    } else {
      if (!dek) return err("Cannot resolve category by name without an unlocked DEK (Stream D Phase 4). Pass `id` instead.");
      const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
      const allCats = decryptNameish(rawCats, dek);
      // FINLYNQ-267: resolve via the shared envelope — a mistyped/unmatched name
      // is REFUSED and a 2+ match returns an ambiguous list (was `fuzzyFind`
      // silent-first). `id` above is the FK fast-path.
      // FINLYNQ-273: render the refusal via the shared formatter so category
      // not_found/ambiguous read IDENTICALLY to goals/holdings (candidates WITH
      // ids in both cases — was `suggestionList` names-only, no ids).
      const env = resolveEntity({ entity: "category", name, options: allCats });
      if (env.status !== "resolved") return err(formatResolveFailure("category", env)!);
      cat = allCats.find((c) => Number(c.id) === env.id) ?? null;
    }
    if (!cat) return err(`Category "${name}" not found.`);
    const catId = Number(cat.id);
    const catName = String(cat.name ?? `#${catId}`);

    // Every ON DELETE NO ACTION referent, through the SAME helper the web
    // DELETE route uses (budgets, budget templates, recurring transactions and
    // splits were missing here, so a category with a budget reached Postgres
    // and came back as a raw 23503; prod 2026-11-13). Rules point at a category
    // inside JSONB, not by foreign key, so they are counted separately.
    const blockers = await getCategoryDeleteBlockers(db, userId, catId);
    const countOf = (table: string) => blockers.find((b) => b.table === table)?.count ?? 0;
    // FINLYNQ-84: actions are JSONB. Count rules whose actions array includes
    // a set_category action with this category id.
    const ruleCountRow = await q(db, sql`
      SELECT COUNT(*) AS cnt FROM transaction_rules
      WHERE user_id = ${userId}
        AND actions @> ${JSON.stringify([{ kind: "set_category", categoryId: catId }])}::jsonb
    `) as { cnt: string | number }[];
    const txCount = countOf("transactions");
    const ruleCount = Number(ruleCountRow[0]?.cnt ?? 0);
    const subscriptionCount = countOf("subscriptions");
    const inUse = blockers.length > 0 || ruleCount > 0;

    // Sign the confirmation token even when FKs are non-zero — execute will
    // re-check and refuse atomically. This way the preview shape is stable
    // and Claude can decide whether to reassign first or pick a new target.
    const confirmationToken = signPreviewToken(userId, "delete_category", { id: catId });

    return text({
      success: true,
      data: {
        id: catId,
        name: catName,
        txCount,
        ruleCount,
        subscriptionCount,
        blockers,
        inUse,
        confirmationToken,
        ...(inUse
          ? { hint: categoryInUseMessage(blockers, ruleCount) }
          : {}),
      },
    });
  }

  // ── op: delete (commit) — lifted VERBATIM from delete_category ──────────────
  async function opDeleteCommit(args: { id: number; confirmation_token: string }): Promise<ToolResult> {
    const { id, confirmation_token } = args;
    const check = verifyPreviewToken(confirmation_token, userId, "delete_category", { id });
    if (!check.valid) return err(`Confirmation token invalid: ${check.reason}. Re-run manage_categories op=delete (no token) to preview.`);

    const existing = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId} AND id = ${id}`);
    if (!existing.length) return err(`Category #${id} not found.`);
    const catRow = decryptNameish(existing, dek)[0];
    const catName = String(catRow.name ?? `#${id}`);

    // Re-check atomically: the token is bound to id only, and a row could have
    // been attached between preview and execute. Same helper as the web route.
    const blockers = await getCategoryDeleteBlockers(db, userId, id);
    // FINLYNQ-84: rules reference the category inside JSONB (not a foreign key).
    const ruleCountRow = await q(db, sql`
      SELECT COUNT(*) AS cnt FROM transaction_rules
      WHERE user_id = ${userId}
        AND actions @> ${JSON.stringify([{ kind: "set_category", categoryId: id }])}::jsonb
    `) as { cnt: string | number }[];
    const ruleCount = Number(ruleCountRow[0]?.cnt ?? 0);
    if (blockers.length > 0 || ruleCount > 0) {
      return err(`Category "${catName}": ${categoryInUseMessage(blockers, ruleCount)}`);
    }

    await db.execute(sql`DELETE FROM categories WHERE id = ${id} AND user_id = ${userId}`);
    // Load-bearing per CLAUDE.md: every MCP tx-mutating write invalidates
    // the per-user tx cache. Mirrors `delete_budget` precedent.
    invalidateUserTxCache(userId);
    return text({ success: true, data: { id, message: `Category "${catName}" deleted` } });
  }

  // ── op: create — lifted VERBATIM from create_category ──────────────────────
  async function opCreate(args: {
    name: string;
    type: "E" | "I" | "R";
    group?: string;
    note?: string;
  }): Promise<ToolResult> {
    const { name, type, group, note } = args;
    // Stream D Phase 4 — plaintext name dropped; lookup-only collision check.
    const lookup = dek ? nameLookup(dek, name) : null;
    if (!lookup) return err("Cannot create category without an unlocked DEK (Stream D Phase 4).");
    const existing = await q(db, sql`
      SELECT id FROM categories WHERE user_id = ${userId} AND name_lookup = ${lookup}
    `);
    if (existing.length) return err(`Category "${name}" already exists`);

    const n = dek ? encryptName(dek, name) : { ct: null, lookup: null };
    const result = await q(db, sql`
      INSERT INTO categories (user_id, type, "group", note, name_ct, name_lookup)
      VALUES (${userId}, ${type}, ${group ?? ""}, ${encNote(note)}, ${n.ct}, ${n.lookup})
      RETURNING id
    `);
    return text({ success: true, data: { categoryId: result[0]?.id, message: `Category "${name}" created (${type === "E" ? "expense" : type === "I" ? "income" : "transfer"})` } });
  }

  // ── shared: resolve a category id (id fast-path over fuzzy name) ────────────
  // FINLYNQ-275. Mirrors opDeletePreview's resolution but throws
  // PreviewAbortError so it can front both the direct rename write AND the
  // merge two-step (withConfirmation catches the abort → clean err, no token).
  // Returns the decrypted category Row (carries `id` + `name`).
  async function resolveCategoryStrictOrAbort(a: { id?: number; name?: string }): Promise<Row> {
    const { id, name } = a;
    if (id == null && (name == null || name === "")) {
      throw new PreviewAbortError("Pass `id` (numeric) or `name` (fuzzy) to identify the category.");
    }
    if (id != null) {
      const rows = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId} AND id = ${id}`);
      if (!rows.length) throw new PreviewAbortError(`Category #${id} not found.`);
      return decryptNameish(rows, dek)[0];
    }
    if (!dek) throw new PreviewAbortError("Cannot resolve category by name without an unlocked DEK (Stream D Phase 4). Pass `id` instead.");
    const rawCats = await q(db, sql`SELECT id, name_ct FROM categories WHERE user_id = ${userId}`);
    const allCats = decryptNameish(rawCats, dek);
    // FINLYNQ-267 shared envelope — id fast-path handled above; a mistyped name
    // is REFUSED and a 2+ match ABORTS with the ambiguous candidate list.
    // FINLYNQ-273: unify the refusal message with goals/holdings via the shared
    // formatter (candidates WITH ids for both ambiguous + not_found).
    const env = resolveEntity({ entity: "category", name, options: allCats });
    if (env.status !== "resolved") throw new PreviewAbortError(formatResolveFailure("category", env)!);
    const cat = allCats.find((c) => Number(c.id) === env.id);
    if (!cat) throw new PreviewAbortError(`Category "${name}" not found.`);
    return cat;
  }

  // ── shared: count every dependent of a category, per type ───────────────────
  // FINLYNQ-275 (+ the 2026-10-31 Budget v2 follow-up). The `delete` guard
  // counts transactions/rules/subscriptions; merge must repoint EVERY table
  // with a category FK, so this enumerates the full set (grep'd from
  // src/db/schema-pg.ts): transactions, transaction_splits (owned via
  // transaction_id → transactions; NO user_id column), subscriptions, budgets,
  // budget_templates, recurring_transactions, email_import_rules, the
  // FINLYNQ-84 transaction_rules JSONB `set_category` action — PLUS the four
  // columns the first version left to the DB on the source DELETE, each of
  // which then lost data silently:
  //   loans.interest_category_id            ON DELETE SET NULL → the loan forgot
  //                                         where its interest is booked;
  //   budget_line_settings.category_id      ON DELETE CASCADE → the source's
  //                                         excluded / rollover setting vanished;
  //   budget_carryover_sets.category_id     ON DELETE CASCADE → a hand-set
  //                                         carried-in amount vanished;
  //   backfill_proposals.chosen_category_id ON DELETE SET NULL → a pending
  //                                         proposal forgot the user's pick.
  type DependentCounts = {
    transactions: number;
    splits: number;
    subscriptions: number;
    budgets: number;
    budgetTemplates: number;
    recurringTransactions: number;
    emailRules: number;
    rules: number;
    loans: number;
    budgetLineSettings: number;
    budgetCarryoverSets: number;
    backfillProposals: number;
  };
  async function countCategoryDependents(catId: number): Promise<DependentCounts> {
    const one = async (query: ReturnType<typeof sql>) =>
      Number(((await q(db, query)) as { cnt: string | number }[])[0]?.cnt ?? 0);
    const [
      transactions, splits, subscriptions, budgets, budgetTemplates, recurringTransactions, emailRules, rules,
      loans, budgetLineSettings, budgetCarryoverSets, backfillProposals,
    ] = await Promise.all([
      one(sql`SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`
        SELECT COUNT(*) AS cnt FROM transaction_splits ts
        JOIN transactions t ON t.id = ts.transaction_id
        WHERE t.user_id = ${userId} AND ts.category_id = ${catId}
      `),
      one(sql`SELECT COUNT(*) AS cnt FROM subscriptions WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM budgets WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM budget_templates WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM recurring_transactions WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM email_import_rules WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`
        SELECT COUNT(*) AS cnt FROM transaction_rules
        WHERE user_id = ${userId}
          AND actions @> ${JSON.stringify([{ kind: "set_category", categoryId: catId }])}::jsonb
      `),
      one(sql`SELECT COUNT(*) AS cnt FROM loans WHERE user_id = ${userId} AND interest_category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM budget_line_settings WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM budget_carryover_sets WHERE user_id = ${userId} AND category_id = ${catId}`),
      one(sql`SELECT COUNT(*) AS cnt FROM backfill_proposals WHERE user_id = ${userId} AND chosen_category_id = ${catId}`),
    ]);
    return {
      transactions, splits, subscriptions, budgets, budgetTemplates, recurringTransactions, emailRules, rules,
      loans, budgetLineSettings, budgetCarryoverSets, backfillProposals,
    };
  }
  function sumDependents(d: DependentCounts): number {
    return Object.values(d).reduce((acc, n) => acc + n, 0);
  }

  // ── shared: the keys the TARGET already holds — what a merge must FOLD ──────
  // Three budget tables carry a per-category unique index, so a blind
  // `UPDATE … SET category_id = target WHERE category_id = source` trips 23505
  // the moment the target already has a row for the same key — the WHOLE merge
  // transaction rolled back and the assistant got the raw
  // "budgets_user_category_month_unique" message. With Budget v2 ("Fill
  // budgets" writes a row for EVERY income and expense category) that is the
  // common case, not an edge case. The rule: the TARGET's row is the surviving
  // plan and WINS; the source's row for that key is dropped ("folded") and
  // reported; every other key is repointed as before. This is deliberately the
  // ONLY place budget rows are written outside src/lib/budgets/write.ts — it
  // never creates or edits a plan, it only decides which of two existing rows
  // survives a merge.
  //   budgets               (user_id, category_id, month)
  //   budget_line_settings  (user_id, category_id)         WHERE category_id IS NOT NULL
  //   budget_carryover_sets (user_id, category_id, month)  WHERE category_id IS NOT NULL
  type MergeFold = {
    budgets: { count: number; months: string[] };
    budgetLineSettings: boolean;
    budgetCarryoverSets: { count: number; months: string[] };
  };
  const monthsOf = (rows: Row[]) => rows.map((r) => String(r.month)).sort();
  async function previewMergeFold(srcId: number, tgtId: number): Promise<MergeFold> {
    const [budgetRows, lineRows, carryRows] = await Promise.all([
      q(db, sql`
        SELECT s.month FROM budgets s
        JOIN budgets t ON t.user_id = s.user_id AND t.month = s.month AND t.category_id = ${tgtId}
        WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
      `),
      q(db, sql`
        SELECT s.id FROM budget_line_settings s
        JOIN budget_line_settings t ON t.user_id = s.user_id AND t.category_id = ${tgtId}
        WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
      `),
      q(db, sql`
        SELECT s.month FROM budget_carryover_sets s
        JOIN budget_carryover_sets t ON t.user_id = s.user_id AND t.month = s.month AND t.category_id = ${tgtId}
        WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
      `),
    ]);
    const budgetMonths = monthsOf(budgetRows);
    const carryMonths = monthsOf(carryRows);
    return {
      budgets: { count: budgetMonths.length, months: budgetMonths },
      budgetLineSettings: lineRows.length > 0,
      budgetCarryoverSets: { count: carryMonths.length, months: carryMonths },
    };
  }
  // Human-readable fold notes for the preview `action` and the commit message,
  // so the confirmation names exactly what the target keeps and the source loses.
  function describeFold(fold: MergeFold, srcName: string, tgtName: string): string[] {
    const notes: string[] = [];
    if (fold.budgets.count > 0) {
      notes.push(`Both have a budget for ${fold.budgets.count} month(s) (${fold.budgets.months.join(", ")}): "${tgtName}"'s amount is kept and "${srcName}"'s is dropped.`);
    }
    if (fold.budgetLineSettings) {
      notes.push(`Both have budget line settings (excluded / rollover): "${tgtName}"'s are kept.`);
    }
    if (fold.budgetCarryoverSets.count > 0) {
      notes.push(`Both have a carried-in amount set for ${fold.budgetCarryoverSets.count} month(s) (${fold.budgetCarryoverSets.months.join(", ")}): "${tgtName}"'s is kept.`);
    }
    return notes;
  }

  // ── op: rename — pure metadata write (FINLYNQ-275) ──────────────────────────
  // Resolves the target (id fast-path over fuzzy name), refuses a unique-name
  // conflict with a CLEAR error (not a raw DB constraint 500), then re-writes
  // name_ct + name_lookup. NOT a re-cluster (categories aren't securities) — the
  // FK from every dependent stays put; only the label changes.
  async function opRename(args: { id?: number; name?: string; new_name: string }): Promise<ToolResult> {
    const newName = args.new_name?.trim();
    if (!newName) return err("`new_name` is required and cannot be empty.");
    if (!dek) return err("Cannot rename a category without an unlocked DEK (Stream D Phase 4).");
    let cat: Row;
    try {
      cat = await resolveCategoryStrictOrAbort({ id: args.id, name: args.name });
    } catch (e) {
      if (e instanceof PreviewAbortError) return err(e.message);
      throw e;
    }
    const catId = Number(cat.id);
    const oldName = String(cat.name ?? `#${catId}`);
    // Unique-name conflict check via the name_lookup HMAC (mirrors opCreate).
    const newLookup = nameLookup(dek, newName);
    const clash = await q(db, sql`
      SELECT id FROM categories WHERE user_id = ${userId} AND name_lookup = ${newLookup} AND id <> ${catId}
    `);
    if (clash.length) return err(`Category "${newName}" already exists (id=${Number(clash[0].id)}). Pick a different name or merge into it.`);
    const n = encryptName(dek, newName);
    await db.execute(sql`
      UPDATE categories SET name_ct = ${n.ct}, name_lookup = ${n.lookup}
      WHERE id = ${catId} AND user_id = ${userId}
    `);
    // A rename changes the DISPLAYED category name on decrypted tx reads
    // (getTransactions LEFT JOINs categories), so drop the per-user tx cache.
    invalidateUserTxCache(userId);
    return text({ success: true, data: { id: catId, oldName, newName, message: `Category "${oldName}" renamed to "${newName}"` } });
  }

  // ── op: update — change the type and/or the group (GH #544) ─────────────────
  // Reports and budgets read both live, so a change reaches past months: the
  // user confirms first (same pattern as manage_category_attributes).
  async function opUpdate(args: {
    id?: number;
    name?: string;
    type?: "E" | "I" | "R";
    group?: string | null;
    confirm_impact?: boolean;
  }): Promise<ToolResult> {
    if (args.type === undefined && args.group === undefined) {
      return err("Nothing to update. Pass `type` and/or `group` (use op:'rename' for the name).");
    }
    let cat: Row;
    try {
      cat = await resolveCategoryStrictOrAbort({ id: args.id, name: args.name });
    } catch (e) {
      if (e instanceof PreviewAbortError) return err(e.message);
      throw e;
    }
    const catId = Number(cat.id);
    const label = String(cat.name ?? `#${catId}`);
    const [row] = await q(db, sql`SELECT type, "group", name_lookup FROM categories WHERE user_id = ${userId} AND id = ${catId}`);
    if (!row) return err(`Category #${catId} not found.`);
    const before = { type: String(row.type), group: String(row.group ?? "") };
    const after = { type: args.type ?? before.type, group: args.group === undefined ? before.group : (args.group ?? "").trim() };
    const typeChanged = args.type !== undefined && args.type !== before.type;
    if (typeChanged) {
      const refusal = categoryTypeChangeRefusal(
        { type: before.type, nameLookup: (row.name_lookup as string | null) ?? null },
        args.type!,
        dek,
      );
      if (refusal) return err(refusal);
    }
    if (args.confirm_impact !== true) {
      const notes = [
        typeChanged ? describeCategoryTypeImpact(await loadCategoryTypeImpact(userId, catId), args.type!) : null,
        await categoryGroupBudgetImpact(userId, before.group, after.group),
      ].filter(Boolean);
      if (notes.length) return err(`Category "${label}" was not changed yet. ${notes.join(" ")} Ask the user, then call again with confirm_impact: true.`);
    }
    await db.execute(sql`
      UPDATE categories SET type = ${after.type}, "group" = ${after.group}
      WHERE id = ${catId} AND user_id = ${userId}
    `);
    // Cached transaction reads carry the category's type and group.
    invalidateUserTxCache(userId);
    return text({ success: true, data: { id: catId, name: cat.name ?? null, before, after, message: `Category "${label}" updated` } });
  }

  // ── op: merge — token-gated atomic repoint of ALL dependents (FINLYNQ-275) ──
  // TWO-STEP via the shared withConfirmation middleware: a bare call previews
  // per-type dependent counts + what will be folded + a token (writes NOTHING);
  // a valid token commits — one db.transaction repoints every dependent
  // source→target (folding the budget keys the target already holds), then
  // DELETEs the source. The token payload BINDS the resolved {source,target} ids.
  type MergeArgs = {
    source?: number | string;
    target?: number | string;
    confirmation_token?: string;
    // memo slots — resolved once, shared across required/preview/tokenPayload/commit.
    __src?: Row;
    __tgt?: Row;
  };
  // A `source|target` may be a numeric id (fast-path) or a fuzzy name string.
  function splitIdName(v: number | string | undefined): { id?: number; name?: string } {
    if (v == null) return {};
    if (typeof v === "number") return { id: v };
    const asNum = Number(v.trim());
    if (v.trim() !== "" && Number.isInteger(asNum) && asNum > 0 && String(asNum) === v.trim()) return { id: asNum };
    return { name: v };
  }
  async function resolveMerge(a: MergeArgs): Promise<{ src: Row; tgt: Row }> {
    if (a.__src && a.__tgt) return { src: a.__src, tgt: a.__tgt };
    const src = await resolveCategoryStrictOrAbort(splitIdName(a.source));
    const tgt = await resolveCategoryStrictOrAbort(splitIdName(a.target));
    if (Number(src.id) === Number(tgt.id)) {
      throw new PreviewAbortError("Source and target are the same category — nothing to merge.");
    }
    a.__src = src;
    a.__tgt = tgt;
    return { src, tgt };
  }

  const mergeHandler = withConfirmation<MergeArgs>(userId, {
    operation: "merge_category",
    tokenPayload: (a) => ({ source: a.__src ? Number(a.__src.id) : null, target: a.__tgt ? Number(a.__tgt.id) : null }),
    preview: async (a) => {
      const { src, tgt } = await resolveMerge(a);
      const srcId = Number(src.id);
      const tgtId = Number(tgt.id);
      const srcName = String(src.name ?? `#${srcId}`);
      const tgtName = String(tgt.name ?? `#${tgtId}`);
      const [deps, willFold] = await Promise.all([countCategoryDependents(srcId), previewMergeFold(srcId, tgtId)]);
      const total = sumDependents(deps);
      const action = [
        `Repoint ${total} dependent row(s) to "${tgtName}" then delete "${srcName}".`,
        ...describeFold(willFold, srcName, tgtName),
      ].join(" ");
      return {
        source: { id: srcId, name: srcName },
        target: { id: tgtId, name: tgtName },
        dependents: deps,
        totalDependents: total,
        // The keys BOTH categories hold: the target's row survives, the source's
        // is dropped on commit. Empty when nothing collides.
        willFold,
        action,
      };
    },
    commit: async (a) => {
      const { src, tgt } = await resolveMerge(a);
      const srcId = Number(src.id);
      const tgtId = Number(tgt.id);
      const srcName = String(src.name ?? `#${srcId}`);
      const tgtName = String(tgt.name ?? `#${tgtId}`);
      // Re-count under the atomic transaction so the response reflects what was
      // actually moved (a row could have changed between preview and commit).
      const before = await countCategoryDependents(srcId);
      // ctx.db is the real Drizzle instance at runtime (the route passes `db`
      // from @/db); `DbLike` only advertises `execute`, so narrow-cast to reach
      // `.transaction` for the atomic multi-table repoint + source delete.
      const txdb = db as unknown as {
        transaction: <T>(fn: (tx: DbLike) => Promise<T>) => Promise<T>;
      };
      const outcome = await txdb.transaction(async (tx) => {
        // audit-trio: the transactions repoint bumps updated_at (every UPDATE
        // site appends it). The other tables have no audit-trio contract.
        await tx.execute(sql`UPDATE transactions SET category_id = ${tgtId}, updated_at = NOW() WHERE user_id = ${userId} AND category_id = ${srcId}`);
        await tx.execute(sql`
          UPDATE transaction_splits SET category_id = ${tgtId}
          WHERE category_id = ${srcId}
            AND transaction_id IN (SELECT id FROM transactions WHERE user_id = ${userId})
        `);
        await tx.execute(sql`UPDATE subscriptions SET category_id = ${tgtId} WHERE user_id = ${userId} AND category_id = ${srcId}`);
        // Budgets — unique per (user, category, month). FOLD first: drop the
        // source's row for every month the target already plans (the target's
        // amount is the surviving plan), THEN repoint the remaining months. In
        // the other order the UPDATE trips `budgets_user_category_month_unique`
        // and rolls the whole merge back. RETURNING so the response reports
        // what actually happened, not the pre-transaction count.
        const budgetsFolded = await q(tx, sql`
          DELETE FROM budgets s USING budgets t
          WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
            AND t.user_id = s.user_id AND t.category_id = ${tgtId} AND t.month = s.month
          RETURNING s.month
        `);
        // A moved month keeps its whole amount as typed: the source's budget
        // rules go with the source category (ON DELETE CASCADE), so nothing
        // would recompute their part on the target.
        const budgetsMoved = await q(tx, sql`
          UPDATE budgets SET category_id = ${tgtId}, rules_amount = NULL
          WHERE user_id = ${userId} AND category_id = ${srcId}
          RETURNING id
        `);
        await tx.execute(sql`UPDATE budget_templates SET category_id = ${tgtId} WHERE user_id = ${userId} AND category_id = ${srcId}`);
        await tx.execute(sql`UPDATE recurring_transactions SET category_id = ${tgtId} WHERE user_id = ${userId} AND category_id = ${srcId}`);
        await tx.execute(sql`UPDATE email_import_rules SET category_id = ${tgtId} WHERE user_id = ${userId} AND category_id = ${srcId}`);
        // FINLYNQ-84 JSONB — rewrite every `set_category` action pointing at
        // src. Element-wise via jsonb_agg + jsonb_set (NOT a text REPLACE —
        // jsonb::text reformats keys/whitespace, so a stringified needle
        // wouldn't match); each matching element's `categoryId` is set to tgt,
        // every other action passed through untouched.
        await tx.execute(sql`
          UPDATE transaction_rules
          SET actions = (
            SELECT jsonb_agg(
              CASE
                WHEN elem->>'kind' = 'set_category' AND (elem->>'categoryId')::int = ${srcId}
                THEN jsonb_set(elem, '{categoryId}', to_jsonb(${tgtId}::int))
                ELSE elem
              END
            )
            FROM jsonb_array_elements(actions) AS elem
          )
          WHERE user_id = ${userId}
            AND actions @> ${JSON.stringify([{ kind: "set_category", categoryId: srcId }])}::jsonb
        `);
        // loans.interest_category_id is ON DELETE SET NULL — repoint it BEFORE
        // the source delete or the loan silently forgets where its interest is
        // booked (and the Interest entries tab reads "nothing booked").
        const loansMoved = await q(tx, sql`
          UPDATE loans SET interest_category_id = ${tgtId}
          WHERE user_id = ${userId} AND interest_category_id = ${srcId}
          RETURNING id
        `);
        // budget_line_settings — ON DELETE CASCADE + unique per (user, category).
        // Target has a row → its settings win, the source's row is dropped;
        // otherwise the source's row is carried over to the target.
        const lineFolded = await q(tx, sql`
          DELETE FROM budget_line_settings s USING budget_line_settings t
          WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
            AND t.user_id = s.user_id AND t.category_id = ${tgtId}
          RETURNING s.id
        `);
        const lineMoved = await q(tx, sql`
          UPDATE budget_line_settings SET category_id = ${tgtId}
          WHERE user_id = ${userId} AND category_id = ${srcId}
          RETURNING id
        `);
        // budget_carryover_sets — ON DELETE CASCADE + unique per (user,
        // category, month). Same fold-then-repoint as budgets.
        const carryFolded = await q(tx, sql`
          DELETE FROM budget_carryover_sets s USING budget_carryover_sets t
          WHERE s.user_id = ${userId} AND s.category_id = ${srcId}
            AND t.user_id = s.user_id AND t.category_id = ${tgtId} AND t.month = s.month
          RETURNING s.month
        `);
        const carryMoved = await q(tx, sql`
          UPDATE budget_carryover_sets SET category_id = ${tgtId}
          WHERE user_id = ${userId} AND category_id = ${srcId}
          RETURNING id
        `);
        // backfill_proposals.chosen_category_id is ON DELETE SET NULL — a
        // pending proposal would forget the user's pick; keep it on the target.
        const proposalsMoved = await q(tx, sql`
          UPDATE backfill_proposals SET chosen_category_id = ${tgtId}
          WHERE user_id = ${userId} AND chosen_category_id = ${srcId}
          RETURNING id
        `);
        // Source now has no dependents → delete it.
        await tx.execute(sql`DELETE FROM categories WHERE id = ${srcId} AND user_id = ${userId}`);
        const folded: MergeFold = {
          budgets: { count: budgetsFolded.length, months: monthsOf(budgetsFolded) },
          budgetLineSettings: lineFolded.length > 0,
          budgetCarryoverSets: { count: carryFolded.length, months: monthsOf(carryFolded) },
        };
        return {
          folded,
          moved: {
            budgets: budgetsMoved.length,
            loans: loansMoved.length,
            budgetLineSettings: lineMoved.length,
            budgetCarryoverSets: carryMoved.length,
            backfillProposals: proposalsMoved.length,
          },
        };
      });
      // Transactions moved category → drop the per-user tx cache.
      invalidateUserTxCache(userId);
      const message = [
        `Merged category #${srcId} into #${tgtId} and deleted the source.`,
        ...describeFold(outcome.folded, srcName, tgtName),
      ].join(" ");
      return text({
        success: true,
        data: {
          merged: true,
          source: srcId,
          target: tgtId,
          repointed: {
            transactions: before.transactions,
            splits: before.splits,
            subscriptions: before.subscriptions,
            budgets: outcome.moved.budgets,
            budgetTemplates: before.budgetTemplates,
            recurringTransactions: before.recurringTransactions,
            emailRules: before.emailRules,
            rules: before.rules,
            loans: outcome.moved.loans,
            budgetLineSettings: outcome.moved.budgetLineSettings,
            budgetCarryoverSets: outcome.moved.budgetCarryoverSets,
            backfillProposals: outcome.moved.backfillProposals,
          },
          // Rows the TARGET already had for the same key: the target's were
          // kept, the source's dropped (not counted under `repointed`).
          folded: outcome.folded,
          message,
        },
      });
    },
  });

  // ── consolidated tool ───────────────────────────────────────────────────────
  // `op: create | rename | update | merge | delete`. update asks for
  // confirm_impact when existing transactions or budgets are affected. delete + merge are preview→token
  // two-steps: WITHOUT `confirmation_token` they return a summary + a token
  // (read-only preview); WITH the token they commit. rename + create write
  // directly.
  registerManageTool(
    server,
    "manage_categories",
    "Manage transaction categories: `op` selects create / rename / update / merge / delete. create: a new category (name + type E/I/R). rename: change a category's name (`id`/`name` + `new_name`); a duplicate name is refused. update: change an existing category's `type` and/or `group` (null clears the group); a type change applies to every existing transaction in reports and budgets, so when any exist the call answers with what it affects and changes nothing until you repeat it with `confirm_impact: true`. merge: TWO-STEP — call with `source`+`target` and NO `confirmation_token` to preview per-type dependent counts + get a token, then call again with the same source/target + that `confirmation_token` to atomically repoint EVERY dependent (transactions/splits/rules/subscriptions/budgets/loan interest/…) into the target and delete the source; a budget month, line setting or carried-in amount BOTH categories have keeps the target's (the preview lists them under `willFold`). delete: TWO-STEP — preview FK counts + token, then commit; delete refuses while any dependent still references the category (use merge to fold it into another).",
    z.discriminatedUnion("op", [
      z.object({
        op: z.literal("create"),
        name: z.string().describe("Category name (must be unique)"),
        type: z.enum(["E", "I", "R"]).describe("Type: 'E'=expense, 'I'=income, 'R'=transfer"),
        group: z.string().optional().describe("Group label (e.g. 'Housing', 'Food')"),
        note: z.string().optional(),
      }),
      z.object({
        op: z.literal("rename"),
        id: z.number().int().positive().optional().describe("Category FK (categories.id). Exact match — preferred; wins over `name`."),
        name: z.string().optional().describe("Category name (fuzzy matched). Requires an unlocked DEK. Pass `id` instead when no DEK is available."),
        new_name: z.string().describe("The new category name. Must be unique — a clash is refused with a clear error."),
      }),
      z.object({
        op: z.literal("update"),
        id: z.number().int().positive().optional().describe("Category FK (categories.id). Exact match — preferred; wins over `name`."),
        name: z.string().optional().describe("Category name (fuzzy matched) to identify the category, not a new name. Requires an unlocked DEK."),
        type: z.enum(["E", "I", "R"]).optional().describe("New type: 'E'=expense, 'I'=income, 'R'=transfer (left out of income/expense reports and budgets). The built-in Transfer and Opening Balance categories must stay 'R'."),
        group: z.string().max(200).nullable().optional().describe("New group label (e.g. 'Housing'); null clears it"),
        confirm_impact: z.boolean().optional().describe("true once the user agreed to the effect on existing transactions and budgets"),
      }),
      z.object({
        op: z.literal("merge"),
        source: z.union([z.number().int().positive(), z.string()]).optional().describe("Source category to fold into the target: a numeric id (fast-path) or a fuzzy name. Its dependents are repointed to the target, then it is deleted."),
        target: z.union([z.number().int().positive(), z.string()]).optional().describe("Target category that will own all of the source's dependents: a numeric id (fast-path) or a fuzzy name."),
        confirmation_token: z.string().optional().describe("Token from the preview call for this exact source→target pair. Omit to preview per-type dependent counts; pass verbatim to commit. Single-use; 5-minute TTL."),
      }),
      z.object({
        op: z.literal("delete"),
        id: z.number().int().positive().optional().describe("Category FK (categories.id). Exact match — preferred. Required on the COMMIT call unless `name` is passed."),
        name: z.string().optional().describe("Category name (fuzzy matched — mistyped/unmatched is REFUSED with a `Did you mean` list; 2+ → ambiguous). Accepted on BOTH preview and commit (FINLYNQ-273 — the token binds the resolved id, so a name on commit is just routing). Requires an unlocked DEK. Pass `id` instead when no DEK is available."),
        confirmation_token: z.string().optional().describe("Token from the preview call for this exact id. Omit to preview; pass verbatim to commit. Single-use; 5-minute TTL."),
      }),
    ]),
    async (input) => {
      if (input.op === "create") return opCreate(input);
      if (input.op === "rename") return opRename({ id: input.id, name: input.name, new_name: input.new_name });
      if (input.op === "update") {
        return opUpdate({ id: input.id, name: input.name, type: input.type, group: input.group, confirm_impact: input.confirm_impact });
      }
      if (input.op === "merge") return mergeHandler({ source: input.source, target: input.target, confirmation_token: input.confirmation_token });
      // delete: token present → commit; absent → preview.
      if (input.confirmation_token) {
        // FINLYNQ-273 — the COMMIT accepts a resolver `name` (the token binds the
        // resolved id, so name-on-commit is pure routing). id fast-path wins;
        // else resolve the name → id via the SAME path the preview used.
        let commitId = input.id;
        if (commitId == null) {
          if (input.name == null || input.name === "") {
            return err("Pass `id` (numeric) or `name` with `confirmation_token` to commit the delete.");
          }
          let cat: Row;
          try {
            cat = await resolveCategoryStrictOrAbort({ name: input.name });
          } catch (e) {
            if (e instanceof PreviewAbortError) return err(e.message);
            throw e;
          }
          commitId = Number(cat.id);
        }
        return opDeleteCommit({ id: commitId, confirmation_token: input.confirmation_token });
      }
      return opDeletePreview({ id: input.id, name: input.name });
    },
  );

}
