/**
 * GET /api/auth/verify-email?token=... — Verify email address.
 *
 * Managed edition only. Marks the user's email as verified and redirects to
 * the dashboard.
 *
 * Finding M-19 (2026-05-07) — open-redirect hardening. Previously the
 * redirect target was built directly from `process.env.APP_URL`. A
 * misconfigured or environment-injected `APP_URL` would turn this into an
 * open redirect by way of an emailed verification link. We now anchor the
 * redirect on the request's actual origin and don't trust `APP_URL` at all.
 *
 * GH #498: the redirect is a relative path, so the browser resolves it
 * against the public address it used. An absolute Location built here pointed
 * at the internal bind address behind proxies that do not forward the host.
 */

import { NextRequest, NextResponse } from "next/server";
import { getDialect } from "@/db";
import { verifyUserEmail } from "@/lib/auth/queries";
import { relativeRedirect } from "@/lib/auth/relative-redirect";

export async function GET(request: NextRequest) {
  if (getDialect() !== "postgres") {
    return NextResponse.json(
      { error: "Email verification is only available in managed mode." },
      { status: 403 }
    );
  }

  const token = new URL(request.url).searchParams.get("token");
  if (!token) {
    return NextResponse.json(
      { error: "Missing verification token." },
      { status: 400 }
    );
  }

  const user = await verifyUserEmail(token);
  if (!user) {
    return NextResponse.json(
      { error: "Invalid or expired verification token." },
      { status: 400 }
    );
  }

  return relativeRedirect("/dashboard?emailVerified=1");
}
