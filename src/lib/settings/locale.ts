/**
 * Read / write a user's language (SERVER ONLY). Stored as
 * settings[locale] = a code from src/lib/i18n/locales.ts; absent = never
 * chosen (the cookie or the browser's Accept-Language decides).
 *
 * The `pf-locale` cookie mirrors it for server rendering: PUT
 * /api/settings/locale writes both, every sign-in sets the cookie
 * (applyUserLocaleCookie), and GET /api/auth/session re-sets it when it
 * differs.
 */

import type { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { isDemoAccount } from "@/lib/auth/demo-accounts";
import {
  LOCALE_COOKIE,
  LOCALE_SETTING_KEY,
  isLocaleCode,
  type LocaleCode,
} from "@/lib/i18n/locales";

/**
 * The demo accounts are shared by every visitor, so a language saved there is
 * someone else's choice: it reads as never chosen and each browser keeps its own.
 */
export async function getUserLocale(userId: string): Promise<LocaleCode | null> {
  const row = await db
    .select({ value: schema.settings.value, email: schema.users.email })
    .from(schema.settings)
    .innerJoin(schema.users, eq(schema.users.id, schema.settings.userId))
    .where(and(eq(schema.settings.key, LOCALE_SETTING_KEY), eq(schema.settings.userId, userId)))
    .limit(1);
  if (isDemoAccount(row[0])) return null;
  const value = row[0]?.value;
  return isLocaleCode(value) ? value : null;
}

export async function setUserLocale(userId: string, locale: LocaleCode): Promise<LocaleCode> {
  await db
    .insert(schema.settings)
    .values({ key: LOCALE_SETTING_KEY, userId, value: locale })
    .onConflictDoUpdate({
      target: [schema.settings.key, schema.settings.userId],
      set: { value: locale },
    });
  return locale;
}

/** Cookie attributes for the locale mirror: a year, whole site, JS-readable. */
export const LOCALE_COOKIE_OPTIONS = {
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
  sameSite: "lax" as const,
  httpOnly: false,
  secure: process.env.NODE_ENV === "production",
};

/**
 * At sign-in: put the user's saved language in the cookie, so the first page
 * after signing in on a new device already renders in it. A failed read or a
 * never-chosen language leaves the cookie as it is.
 */
export async function applyUserLocaleCookie(response: NextResponse, userId: string): Promise<void> {
  const locale = await getUserLocale(userId).catch(() => null);
  if (locale) response.cookies.set(LOCALE_COOKIE, locale, LOCALE_COOKIE_OPTIONS);
}

export { LOCALE_COOKIE };
