/**
 * The translated public pages, one component each, rendered by the English
 * route (`/cloud`) and by `src/app/[locale]/...` (`/es/cloud`). Server
 * components: the language comes in as a prop, from the address.
 */
import type { ReactNode } from "react";
import type { LocaleCode } from "@/lib/i18n/locales";
import type { SitePage } from "@/lib/i18n/site";
import { LandingClient } from "@/components/landing/landing-client";
import { McpGuide } from "@/components/mcp-guide/mcp-guide";
import { JsonLd, softwareApplicationSchema } from "@/components/seo/json-ld";
import { CloudAuth } from "./cloud-auth";
import { LanguageSuggestion } from "./language-suggestion";
import { SelfHosted } from "./self-hosted";
import { SiteMessages } from "./site-messages";

function LandingPage({ locale }: { locale: LocaleCode }) {
  return (
    <SiteMessages locale={locale} part="landing">
      <JsonLd data={softwareApplicationSchema()} />
      <LandingClient suggestion={<LanguageSuggestion locale={locale} page="landing" />} />
    </SiteMessages>
  );
}

function CloudPage({ locale }: { locale: LocaleCode }) {
  return (
    <SiteMessages locale={locale} part="signIn">
      <LanguageSuggestion locale={locale} page="cloud" />
      <CloudAuth />
    </SiteMessages>
  );
}

function SelfHostedPage({ locale }: { locale: LocaleCode }) {
  return (
    <SiteMessages locale={locale} part="selfHosted">
      <LanguageSuggestion locale={locale} page="selfHosted" />
      <SelfHosted />
    </SiteMessages>
  );
}

function GuidePage({ locale }: { locale: LocaleCode }) {
  return (
    <SiteMessages locale={locale} part="guide">
      <LanguageSuggestion locale={locale} page="guide" />
      <McpGuide />
    </SiteMessages>
  );
}

export const SITE_PAGE_COMPONENTS: Record<SitePage, (props: { locale: LocaleCode }) => ReactNode> = {
  landing: LandingPage,
  cloud: CloudPage,
  selfHosted: SelfHostedPage,
  guide: GuidePage,
};
