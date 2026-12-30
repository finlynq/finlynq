"use client";

/** Top row of the smaller public pages: back to the home page, and the language menu. */
import { useTranslations } from "next-intl";
import type { SitePage } from "@/lib/i18n/site";
import { LanguageMenu } from "./language-menu";
import { SiteLink } from "./site-link";

export function SiteTopBar({ page }: { page: SitePage }) {
  const t = useTranslations("site.chrome");
  return (
    <div className="relative mb-8 flex items-center justify-between gap-4">
      <SiteLink
        href="/"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <span aria-hidden="true" className="inline-block rtl:-scale-x-100">←</span> {t("back")}
      </SiteLink>
      <LanguageMenu page={page} />
    </div>
  );
}
