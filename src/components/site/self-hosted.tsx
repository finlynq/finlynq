/** The public self-hosting page, in every language (src/lib/i18n/site.ts). */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { SiteTopBar } from "./site-top-bar";

const QUICK_START = `curl -O https://raw.githubusercontent.com/finlynq/finlynq/main/docker-compose.yml
docker compose up -d`;

const tags = {
  c: (chunks: ReactNode) => (
    <code dir="ltr" className="rounded bg-muted px-1 py-0.5 text-xs">{chunks}</code>
  ),
  b: (chunks: ReactNode) => <strong className="text-foreground">{chunks}</strong>,
};

export function SelfHosted() {
  const t = useTranslations("site.selfHosted");
  return (
    <div className="flex min-h-screen items-center justify-center bg-dot-pattern ambient-glow">
      <AnalyticsConsent />
      <div className="mx-auto w-full max-w-lg px-6 py-12">
        <SiteTopBar page="selfHosted" />

        {/* Logo */}
        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary">
          <span className="text-2xl font-extrabold tracking-wide text-primary-foreground">
            FL
          </span>
        </div>

        <h1 className="mb-2 text-3xl font-bold tracking-tight text-foreground">{t("title")}</h1>
        <p className="mb-10 text-muted-foreground">{t("intro")}</p>

        {/* Quick Start */}
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-semibold text-foreground">{t("quickStart")}</h2>
          <pre dir="ltr" className="overflow-x-auto rounded-xl bg-muted p-4 text-sm">
            <code>{QUICK_START}</code>
          </pre>
          <p className="mt-3 text-sm text-muted-foreground">{t.rich("thenOpen", tags)}</p>
        </section>

        {/* What you get */}
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-semibold text-foreground">{t("whatYouGet")}</h2>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {(["get1", "get2", "get3", "get4"] as const).map((key) => (
              <li key={key}>✓ {t(key)}</li>
            ))}
          </ul>
        </section>

        {/* Environment Variables */}
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-semibold text-foreground">{t("envVars")}</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {(["envDatabase", "envJwt", "envPepper", "envStaging", "envPort"] as const).map((key) => (
              <li key={key}>{t.rich(key, tags)}</li>
            ))}
          </ul>
        </section>

        <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          {t.rich("security", tags)}
        </div>
      </div>
    </div>
  );
}
