/**
 * /api/settings/locale — the user's language (docs/localization.md).
 *
 *   GET → { locale }            (null when never chosen)
 *   PUT { locale } → { locale } and sets the `pf-locale` cookie
 *
 * The Settings language picker is the writer; it reloads the page after a
 * successful PUT so the server renders in the new language and direction.
 */

import { z } from "zod";
import { cookies } from "next/headers";
import { apiHandler } from "@/lib/api-handler";
import { LOCALE_CODES, type LocaleCode } from "@/lib/i18n/locales";
import {
  LOCALE_COOKIE,
  LOCALE_COOKIE_OPTIONS,
  getUserLocale,
  setUserLocale,
} from "@/lib/settings/locale";

export const dynamic = "force-dynamic";

export const GET = apiHandler({ auth: "auth" }, async ({ userId }) => ({
  locale: await getUserLocale(userId),
}));

const putSchema = z.object({
  locale: z.string().refine((v): v is LocaleCode => LOCALE_CODES.includes(v as LocaleCode), {
    message: "Unsupported language",
  }),
});

export const PUT = apiHandler({ auth: "auth", body: putSchema }, async ({ userId, body }) => {
  const locale = await setUserLocale(userId, body.locale as LocaleCode);
  (await cookies()).set(LOCALE_COOKIE, locale, LOCALE_COOKIE_OPTIONS);
  return { locale };
});
