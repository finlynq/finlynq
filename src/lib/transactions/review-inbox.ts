/**
 * GH #474 — the "New" review list on the Transactions page. Pure and
 * client-safe; the database side is review-store.ts (SERVER ONLY).
 *
 * A row is NEW while all of these hold:
 *   - it arrived without the user typing or clicking it: source in
 *     {@link REVIEW_SOURCES} (statement import, bank feed, Auto-pilot rule);
 *   - it was created after the user's reviewed-through time (settings key
 *     {@link REVIEWED_THROUGH_KEY}); missing = {@link REVIEW_INBOX_START}, so
 *     the list starts empty for everyone and needs no backfill;
 *   - it hasn't been marked reviewed on its own (`reviewed_at IS NULL`).
 *
 * "Mark all reviewed" moves the reviewed-through time; the per-row button and
 * editing a row set `reviewed_at`.
 *
 * GH #519: rows an AI assistant recorded through MCP ({@link MCP_REVIEW_SOURCES})
 * count too, unless the user turns that off (settings key
 * {@link REVIEW_INCLUDE_MCP_KEY}, default on). Only MCP rows created after
 * {@link MCP_REVIEW_START} count, so turning this on never floods the list
 * with an assistant's older history.
 */

export const REVIEW_SOURCES = ["import", "connector", "auto_rule"] as const;

/** GH #519: rows written by an AI assistant over MCP (HTTP or stdio). */
export const MCP_REVIEW_SOURCES = ["mcp_http", "mcp_stdio"] as const;

export const REVIEWED_THROUGH_KEY = "transactions_reviewed_through";

/** GH #519: "false" keeps MCP rows out of the New list; anything else includes them. */
export const REVIEW_INCLUDE_MCP_KEY = "transactions_review_include_mcp";

/** When the list was introduced: rows created before it are never "new". */
export const REVIEW_INBOX_START = "2026-12-01T00:00:00.000Z";

/** GH #519: when MCP rows joined the list: MCP rows created before it are never "new". */
export const MCP_REVIEW_START = "2026-12-16T00:00:00.000Z";

/** GH #519: MCP rows are in the list unless the stored setting is exactly "false". */
export function parseIncludeMcp(value: string | null | undefined): boolean {
  return value !== "false";
}

/** A row dated more than this many days before it arrived is "Backdated". */
export const BACKDATED_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * True when the transaction's own date is more than {@link BACKDATED_DAYS}
 * days before the day it arrived. Compares calendar days in UTC (the stored
 * date is a plain YYYY-MM-DD).
 */
export function isBackdated(date: string | null | undefined, createdAt: string | null | undefined): boolean {
  if (!date || !createdAt) return false;
  const d = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  const c = Date.parse(createdAt);
  if (!Number.isFinite(d) || !Number.isFinite(c)) return false;
  const arrivedDay = Date.parse(`${new Date(c).toISOString().slice(0, 10)}T00:00:00Z`);
  return (arrivedDay - d) / DAY_MS > BACKDATED_DAYS;
}

/**
 * Read a stored reviewed-through value; anything unreadable or earlier than
 * {@link REVIEW_INBOX_START} falls back to the start.
 */
export function parseReviewedThrough(value: string | null | undefined): string {
  const t = value ? Date.parse(value) : NaN;
  const start = Date.parse(REVIEW_INBOX_START);
  if (!Number.isFinite(t) || t < start) return REVIEW_INBOX_START;
  return new Date(t).toISOString();
}

/**
 * The reviewed-through time "Mark all reviewed" should store: the newest
 * arrival the user was shown, never later than now, never earlier than the
 * current value (a stale tab must not bring reviewed rows back).
 */
export function nextReviewedThrough(current: string, shownUpTo: string | null | undefined, now = new Date()): string {
  const cur = Date.parse(parseReviewedThrough(current));
  const shown = shownUpTo ? Date.parse(shownUpTo) : NaN;
  const cap = now.getTime();
  const target = Number.isFinite(shown) ? Math.min(shown, cap) : cap;
  return new Date(Math.max(cur, target)).toISOString();
}
