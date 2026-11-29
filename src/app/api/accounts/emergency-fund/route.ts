/**
 * PUT /api/accounts/emergency-fund — set which accounts count toward the
 * Financial Health emergency fund, several at once (GH #477). Used by the
 * dashboard's Emergency Fund picker; the account dialog saves the same column
 * through PUT /api/accounts (`emergencyFund`).
 *
 *   body { settings: [{ accountId, value: true | false | null }] }
 *   → { updated }
 *
 * `null` = automatic (rule in src/lib/accounts/emergency-fund.ts). Only the
 * caller's own accounts are touched; an id that isn't theirs is skipped.
 * The column is plain (no DEK needed).
 */
import { z } from "zod";
import { sql } from "drizzle-orm";
import { apiHandler } from "@/lib/api-handler";
import { db } from "@/db";
import { normalizeDbRows } from "@/lib/db-utils";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  settings: z
    .array(z.object({ accountId: z.number().int().positive(), value: z.boolean().nullable() }))
    .min(1)
    .max(500),
});

export const PUT = apiHandler({ auth: "auth", body: bodySchema }, async ({ userId, body }) => {
  let updated = 0;
  for (const { accountId, value } of body.settings) {
    const rows = normalizeDbRows<{ id: number }>(
      await db.execute(
        sql`UPDATE accounts SET emergency_fund = ${value} WHERE id = ${accountId} AND user_id = ${userId} RETURNING id`,
      ),
    );
    updated += rows.length;
  }
  return { updated };
});
