/**
 * GET /api/payees/logos/[id] — a payee icon's PNG (GH #539), same-origin so
 * no third party is contacted on page load. 404 when it is not the caller's
 * or the session has no key to decrypt it.
 */
import { NextResponse } from "next/server";

import { apiHandler } from "@/lib/api-handler";
import { logoPngResponse } from "@/lib/accounts/logo-response";
import { readPayeeLogo } from "@/lib/payees/logo-store";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth", fallbackMessage: "Failed to load the icon" }, async ({ request, userId, dek }) => {
  const m = /\/api\/payees\/logos\/(\d{1,9})$/.exec(request.nextUrl.pathname);
  const png = m && dek ? await readPayeeLogo(userId, dek, Number(m[1])) : null;
  return png ? logoPngResponse(png) : new NextResponse(null, { status: 404 });
});
