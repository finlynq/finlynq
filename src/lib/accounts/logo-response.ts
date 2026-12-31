/**
 * What the account-logo and payee-icon routes share: serving a stored PNG and
 * the guarded, rate-limited website lookup. SERVER ONLY.
 */
import { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { fetchInstitutionIcon, LogoFetchError, normalizeInstitutionDomain } from "./logo-fetch";

export function logoPngResponse(png: Buffer): NextResponse {
  return new NextResponse(new Uint8Array(png), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      // Private: it says where someone banks or shops. The ?v= the UI adds
      // changes whenever the image does, so a day of caching is safe.
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

export type LogoLookup =
  | { ok: true; logo: { domain: string; mime: string; dataUrl: string } }
  | { ok: false; reason: "domain" | "rate" | "fetch"; status: number; message: string };

/** Ten lookups a minute per user, across accounts and payees. */
export async function fetchLogoForUser(userId: string, rawDomain: string): Promise<LogoLookup> {
  const domain = normalizeInstitutionDomain(rawDomain);
  if (!domain) return { ok: false, reason: "domain", status: 400, message: "Enter a website, like example.com." };
  if (!checkRateLimit(`logo-fetch:${userId}`, 10, 60_000).allowed) {
    return { ok: false, reason: "rate", status: 429, message: "Too many logo lookups. Try again in a minute." };
  }
  try {
    const icon = await fetchInstitutionIcon(domain);
    return { ok: true, logo: { domain, mime: icon.mime, dataUrl: `data:${icon.mime};base64,${icon.bytes.toString("base64")}` } };
  } catch (e) {
    if (e instanceof LogoFetchError) return { ok: false, reason: "fetch", status: 422, message: e.message };
    throw e;
  }
}
