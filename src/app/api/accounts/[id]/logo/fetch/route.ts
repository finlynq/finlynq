/**
 * POST /api/accounts/[id]/logo/fetch — fetch a bank's icon from its website
 * (GH #420). Body { domain }. Returns the icon as a data URL for the browser
 * to draw onto a canvas and save through PUT /api/accounts/[id]/logo; nothing
 * is stored here.
 *
 * The domain is user input, so the fetch is SSRF-guarded (public addresses
 * only, checked in the socket's own lookup; https; capped size and time; real
 * image formats only) in lib/accounts/logo-fetch.ts. Limited to 10 a minute
 * per user. Owner check on the account so the endpoint isn't a free proxy.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";

import { db, schema } from "@/db";
import { apiHandler } from "@/lib/api-handler";
import { fetchLogoForUser } from "@/lib/accounts/logo-response";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ domain: z.string().min(1).max(300) });

export const POST = apiHandler(
  { auth: "auth", body: bodySchema, fallbackMessage: "Couldn't fetch that logo" },
  async ({ request, userId, body }) => {
    const m = /\/api\/accounts\/(\d+)\/logo\/fetch/.exec(request.nextUrl.pathname);
    const accountId = m ? Number(m[1]) : null;
    if (accountId == null) return NextResponse.json({ error: "Account not found" }, { status: 404 });
    const owned = await db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.userId, userId)))
      .get();
    if (!owned) return NextResponse.json({ error: "Account not found" }, { status: 404 });

    const r = await fetchLogoForUser(userId, body.domain);
    if (r.ok) return r.logo;
    const error = r.reason === "domain" ? "Enter the bank's website, like examplebank.com." : r.message;
    return NextResponse.json({ error }, { status: r.status });
  },
);
