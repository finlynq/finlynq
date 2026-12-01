/**
 * GET /.well-known/openai-apps-challenge
 *
 * Domain verification for OpenAI's ChatGPT app (plugin) directory: the
 * submission portal issues a token and checks that this URL, on the MCP
 * server's host, returns exactly that token as plain text.
 *
 * The token lives in the OPENAI_APPS_CHALLENGE environment variable (set in
 * the server's .env and restart). Unset = 404, so self-hosted servers and
 * dev answer nothing.
 */

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const token = (process.env.OPENAI_APPS_CHALLENGE ?? "").trim();
  if (!token) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(token, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
