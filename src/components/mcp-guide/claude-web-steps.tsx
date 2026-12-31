"use client";

/**
 * How to connect Claude (web, desktop, phone). On finlynq.com you pick Finlynq
 * from Claude's own connector list; any other server is added by its URL, and
 * that way stays available as the fallback on finlynq.com too. Button names
 * follow claude.com/docs/connectors (checked 2026-12-30) and stay in English
 * in every language.
 */

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CLAUDE_CONNECTORS_URL } from "@/lib/mcp/claude-directory";
import { Field, FieldList, Step, guideTags } from "./guide-parts";

const connectorsLink = (chunks: ReactNode) => (
  <a
    href={CLAUDE_CONNECTORS_URL}
    target="_blank"
    rel="noopener noreferrer"
    className="font-medium text-foreground underline underline-offset-2"
  >
    {chunks}
  </a>
);

function OpenConnectors() {
  const t = useTranslations("site.guide.claude");
  return (
    <Step n={1} title={t("openTitle")}>
      {t.rich("openText", { ...guideTags, a: connectorsLink })}
    </Step>
  );
}

function Details({ mcpUrl }: { mcpUrl: string }) {
  const t = useTranslations("site.guide.fields");
  return (
    <FieldList>
      <Field label={t("name")} code="Finlynq" />
      <Field label={t("serverUrl")} code={mcpUrl} copy />
      <Field label={t("signIn")}>{t("signInHelp")}</Field>
    </FieldList>
  );
}

/** The numbered steps, as `<li>`s for the guide's list. */
export function ClaudeWebSteps({ mcpUrl, inClaudeList }: { mcpUrl: string; inClaudeList: boolean }) {
  const t = useTranslations("site.guide.claude");
  if (!inClaudeList) {
    return (
      <>
        <OpenConnectors />
        <Step n={2} title={t("customTitle")}>{t("customText")}</Step>
        <Step n={3} title={t("detailsTitle")}>
          <Details mcpUrl={mcpUrl} />
        </Step>
        <Step n={4} title={t.rich("addConnect", guideTags)}>{t.rich("approve", guideTags)}</Step>
      </>
    );
  }
  return (
    <>
      <OpenConnectors />
      <Step n={2} title={t("searchTitle")}>
        {t("searchText")}
        <details className="mt-2">
          <summary className="cursor-pointer text-xs underline underline-offset-2 hover:text-foreground">
            {t("cantFind")}
          </summary>
          <p className="mt-2 text-xs">{t.rich("cantFindText", guideTags)}</p>
          <Details mcpUrl={mcpUrl} />
        </details>
      </Step>
      <Step n={3} title={t.rich("connectTitle", guideTags)}>
        {t.rich("approve", guideTags)} {t("teamNote")}
      </Step>
    </>
  );
}
