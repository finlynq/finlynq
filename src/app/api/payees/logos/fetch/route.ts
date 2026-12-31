/**
 * POST /api/payees/logos/fetch — fetch a shop's icon from the website the
 * user typed (GH #539). Body { domain }. Same guarded fetch and the same
 * 10-a-minute allowance as account logos; nothing is stored here, and the
 * payee's name is not part of the request.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiHandler } from "@/lib/api-handler";
import { fetchLogoForUser } from "@/lib/accounts/logo-response";

export const dynamic = "force-dynamic";

export const POST = apiHandler(
  { auth: "auth", body: z.object({ domain: z.string().min(1).max(300) }), fallbackMessage: "Couldn't fetch that icon" },
  async ({ userId, body }) => {
    const r = await fetchLogoForUser(userId, body.domain);
    if (r.ok) return r.logo;
    return NextResponse.json({ error: r.reason === "domain" ? "Enter the shop's website, like example.com." : r.message }, { status: r.status });
  },
);
