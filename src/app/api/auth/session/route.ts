/**
 * GET /api/auth/session — Return the current session status.
 *
 * Works across both editions:
 * - Self-hosted: returns passphrase unlock status
 * - Managed: returns JWT session info
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db, getDialect, schema } from "@/db";
import { getUserById } from "@/lib/auth/queries";
import { and, eq } from "drizzle-orm";
import { getFxRatesInverted } from "@/lib/settings/fx-rate-view";
import { getUserLocale, LOCALE_COOKIE, LOCALE_COOKIE_OPTIONS } from "@/lib/settings/locale";
import type { LocaleCode } from "@/lib/i18n/locales";
import { enqueueAutoSyncOnAppOpen } from "@/lib/external-import/simplefin-orchestrator";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);

  if (!auth.authenticated) {
    return NextResponse.json({
      authenticated: false,
      method: null,
      userId: null,
    });
  }

  // In managed mode, include onboarding state + admin flag + identity fields
  let onboardingComplete = true; // default true so self-hosted never shows wizard
  let isAdmin = false;
  let username: string | null = null;
  let email: string | null = null;
  let displayName: string | null = null;
  let displayCurrency = "USD";
  let fxRatesInverted = false;
  let locale: LocaleCode | null = null;
  if (getDialect() === "postgres" && auth.context.userId) {
    // Opening the app (web page load, phone resume) offers the 12h SimpleFIN
    // auto-sync, not only signing in. Signed-in sessions only, never API keys;
    // fire-and-forget, throttled per user (in-app feedback #29).
    if (auth.context.method === "account") {
      enqueueAutoSyncOnAppOpen(auth.context.userId, auth.context.dek);
    }
    const user = await getUserById(auth.context.userId).catch(() => null);
    onboardingComplete = Boolean(user?.onboardingComplete);
    isAdmin = user?.role === "admin";
    username = user?.username ?? null;
    email = user?.email ?? null;
    displayName = user?.displayName ?? null;

    // Display currency from settings — single round-trip on first paint.
    const row = await db
      .select({ value: schema.settings.value })
      .from(schema.settings)
      .where(
        and(
          eq(schema.settings.key, "display_currency"),
          eq(schema.settings.userId, auth.context.userId)
        )
      )
      .limit(1)
      .catch(() => []);
    if (row[0]?.value) displayCurrency = row[0].value;

    // View preference: show FX rates inverted. Read here so the first paint
    // already uses it; a failed read keeps the default (not inverted).
    fxRatesInverted = await getFxRatesInverted(auth.context.userId).catch(() => false);

    // The user's language (null = never chosen). The cookie below mirrors it
    // so the next server render on this device uses it (docs/localization.md).
    locale = await getUserLocale(auth.context.userId).catch(() => null);
  }

  const response = NextResponse.json({
    authenticated: true,
    method: auth.context.method,
    authMethod: auth.context.method,
    userId: auth.context.userId,
    mfaVerified: auth.context.mfaVerified,
    // FINLYNQ-152 follow-up — true when authenticated but this session has no DEK
    // (the server restarted since login, so encrypted fields can't be decrypted
    // and writes return 423 session_locked). Lets the mobile app proactively
    // re-authenticate on open/resume instead of silently showing ciphertext.
    // Additive + advisory: the web app ignores it; reads still degrade to
    // ciphertext-with-fallback regardless.
    encryptionLocked: !auth.context.dek,
    onboardingComplete,
    isAdmin,
    username,
    email,
    displayName,
    displayCurrency,
    fxRatesInverted,
    locale,
  });
  if (locale && request.cookies.get(LOCALE_COOKIE)?.value !== locale) {
    response.cookies.set(LOCALE_COOKIE, locale, LOCALE_COOKIE_OPTIONS);
  }
  return response;
}
