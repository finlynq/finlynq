/**
 * Gives a translated public page its own message provider, in the language of
 * its address. The root layout's provider can hold another language (it isn't
 * re-rendered on client navigation, e.g. from the app to `/`), and it leaves
 * out the `site` namespace so the app doesn't carry the public pages' text.
 * Server component.
 */
import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { loadMessages, type Messages } from "@/i18n/messages";
import type { LocaleCode } from "@/lib/i18n/locales";

type SitePart = Exclude<keyof Messages["site"], "chrome" | "meta">;

export async function SiteMessages({
  locale,
  part,
  children,
}: {
  locale: LocaleCode;
  part: SitePart;
  children: ReactNode;
}) {
  const { site, siteShared } = await loadMessages(locale);
  const messages = { siteShared, site: { chrome: site.chrome, [part]: site[part] } };
  return (
    <NextIntlClientProvider locale={locale} messages={messages as unknown as Messages}>
      {children}
    </NextIntlClientProvider>
  );
}
