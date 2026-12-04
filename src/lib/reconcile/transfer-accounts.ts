/**
 * The account on the other side of each transfer in a reconcile snapshot, so
 * the Transactions pane can say where the money went. SERVER ONLY.
 *
 * Read by GET /api/reconcile/suggestions after the match engine has run, not
 * by the engine itself: the summary, rules and MCP callers of the engine have
 * no use for it.
 */

import { and, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { decryptName } from "@/lib/crypto/encrypted-columns";

/** Link ids per query; keeps an all-history window under the bind limit. */
const CHUNK = 1000;

/**
 * Name of the one other account each `link_id` reaches from `accountId`. A
 * link touching no other account (a same-account conversion) or several (a
 * multi-leg import) has no single answer and is left out.
 */
export async function loadTransferAccountNames(
  userId: string,
  dek: Buffer | null,
  accountId: number,
  linkIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(linkIds)];
  const byLink = new Map<string, Map<number, string | null>>();
  for (let i = 0; i < unique.length; i += CHUNK) {
    const rows = await db
      .selectDistinct({
        linkId: schema.transactions.linkId,
        accountId: schema.accounts.id,
        nameCt: schema.accounts.nameCt,
      })
      .from(schema.transactions)
      .innerJoin(schema.accounts, eq(schema.accounts.id, schema.transactions.accountId))
      .where(
        and(
          eq(schema.transactions.userId, userId),
          eq(schema.accounts.userId, userId),
          inArray(schema.transactions.linkId, unique.slice(i, i + CHUNK)),
          ne(schema.transactions.accountId, accountId),
        ),
      );
    for (const r of rows) {
      if (!r.linkId) continue;
      const accounts = byLink.get(r.linkId) ?? new Map<number, string | null>();
      accounts.set(r.accountId, decryptName(r.nameCt, dek, null));
      byLink.set(r.linkId, accounts);
    }
  }
  const names = new Map<string, string>();
  for (const [linkId, accounts] of byLink) {
    const [name] = accounts.values();
    if (accounts.size === 1 && name) names.set(linkId, name);
  }
  return names;
}
