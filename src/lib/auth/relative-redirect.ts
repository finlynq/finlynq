/**
 * A redirect whose Location is a same-site PATH, not an absolute URL.
 *
 * GH #498: behind a reverse proxy `request.url` is the address the app is
 * bound to (0.0.0.0:3000), and not every proxy forwards X-Forwarded-Host
 * (nginx does not by default), so any absolute Location built on the server
 * can point the browser at the internal address. A relative Location
 * (RFC 7231 §7.1.2) is resolved by the browser against the page it asked for,
 * which is always the public one.
 *
 * SERVER ONLY (next/server). The path must already be trusted or validated:
 * callers pass a literal or a value that passed `isSafeNext`.
 */
import { NextResponse } from "next/server";
import { isSafeNext } from "@/lib/auth/safe-redirect";

export function relativeRedirect(path: string, status: 307 | 303 = 307): NextResponse {
  if (!isSafeNext(path)) {
    throw new Error("relativeRedirect needs a same-site path");
  }
  return new NextResponse(null, { status, headers: { Location: path } });
}
