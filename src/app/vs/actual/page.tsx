import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Actual Budget MCP & investments: Finlynq vs Actual",
  description:
    "Does Actual Budget have an MCP server or investment tracking? Not built in. Finlynq is the open-source PFM with a first-party MCP server, investments, and multi-currency.",
  alternates: { canonical: "/vs/actual" },
  openGraph: {
    title: "Actual Budget MCP & investments: Finlynq vs Actual",
    description:
      "Two open-source self-hostable PFMs. Actual: local-first envelope budgeting (MIT). Finlynq: investments + multi-currency + direct bank connections + per-user encryption + a first-party MCP server.",
    url: "/vs/actual",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Finlynq vs Actual Budget",
    description:
      "Open-source PFMs compared. Actual's local-first budgeting vs Finlynq's investments, multi-currency, direct bank connections, and first-party MCP.",
  },
};

const content: VsPageContent = {
  competitorName: "Actual Budget",
  slug: "actual",
  tagline:
    "Actual Budget is the leading open-source, local-first envelope-budgeting app, and a popular YNAB replacement. Finlynq is also open-source and self-hostable, but it adds native investment tracking, correct multi-currency, per-user envelope encryption, and a first-party MCP server that Actual's maintainers have declined to ship.",
  whenCompetitor: [
    "You want best-in-class envelope and zero-based budgeting UX: a keyboard-driven register, payee autocomplete, splits, and schedules. Actual nails budgeting in a way Finlynq doesn't aim to.",
    "You want true local-first with opt-in end-to-end encryption, where your data lives on-device and the sync server only holds opaque encrypted blobs. That's architecturally very private for a single user's data.",
    "You want a permissive MIT license (proprietary forks allowed) rather than Finlynq's copyleft AGPL v3.",
    "You want bank sync in more regions: Enable Banking (Europe), SimpleFIN Bridge (North America), Akahu (New Zealand), or Pluggy.ai (Brazil). GoCardless works only for people who already have an account there. Finlynq now offers direct bank connections too, but its institution coverage is narrower.",
    "You want a desktop app and offline-first multi-device via Actual's sync engine.",
  ],
  whenFinlynq: [
    "You want native investment and portfolio tracking: holdings, lot-tracked cost basis, dividends. Actual can hold an investment account's balance, but not its holdings. This is the single largest feature gap.",
    "You want first-party multi-currency. Actual's docs say it's currency-agnostic and doesn't support multi-currency, and suggests a workaround with rules. Finlynq locks FX at trade date.",
    "You want a first-party MCP server. Actual has shipped none and closed AI feature requests without merging. A capable community server exists (s-stefanov/actual-mcp), but it isn't blessed or in-app.",
    "You want an official managed cloud from the project. Actual offers none, so you self-host or trust a third-party host. Finlynq offers finlynq.com/cloud directly.",
    "You want per-user encryption that's on by default. Actual's E2EE is opt-in, and default installs store plaintext on the sync server.",
    "You want loans and amortization, goals, and subscription detection in the same app. Actual concentrates on budgeting.",
  ],
  comparisonRows: [
    { label: "License", finlynq: "AGPL v3", competitor: "MIT (more permissive)" },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Self-host Docker or local-first; no official managed cloud",
    },
    {
      label: "First-party MCP",
      finlynq: `Yes, ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools`,
      competitor:
        "No: AI requests closed unmerged; community s-stefanov/actual-mcp exists",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "Community MCP supports optional bearer auth against the server",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, full surface mirrored from MCP",
      competitor: "No REST API; a Node library (@actual-app/api), with revocable API keys per budget",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX import and a connector framework. Narrower institution coverage than aggregator-based sync.",
      competitor:
        "Enable Banking (Europe), SimpleFIN (North America), Akahu (New Zealand), Pluggy.ai (Brazil), GoCardless (existing accounts only); file import",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption (AES-256-GCM, scrypt-derived KEK), on by default. Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor: "Opt-in end-to-end; default is plaintext on the sync server",
    },
    {
      label: "Multi-currency",
      finlynq: "Native, per-currency cost basis, FX locked at trade date",
      competitor: "No: currency-agnostic; single-currency budget per docs",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Lot-tracked cost basis, dividends, FX-aware aggregation",
      competitor: "No holdings or cost basis; balances only",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "iOS app on the App Store since November 2026; Android app in testing. Also desktop apps and an installable web app",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Multi-user shipped (requires an OpenID provider for login)",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor: "Free, donation-based; paid hosting from third parties such as PikaPods",
    },
    {
      label: "Funding / revenue model",
      finlynq: "Bootstrapped, donations",
      competitor: "Community-governed (actualbudget org); donations",
    },
  ],
  migrationSteps: [
    "Export from Actual. Use the file export, or pull data via the @actual-app/api Node library.",
    "Import into Finlynq at /import/reconcile. Review and edit each row; transfer pairs, multi-currency, and dedup are all handled in staging.",
    "Connect your AI client. In Claude, open Customize, then Connectors, and pick Finlynq from the list; other MCP clients take the URL https://finlynq.com/mcp (or your self-host /mcp URL). OAuth handles auth.",
  ],
  faq: [
    {
      q: "Is Actual's budgeting better than Finlynq's?",
      a: "For pure envelope and zero-based budgeting UX, generally yes. Actual's register and shortcuts are excellent. Finlynq covers a wider surface (investments, loans, goals, multi-currency) and adds MCP.",
    },
    {
      q: "Actual is local-first and end-to-end encrypted. Isn't that more private?",
      a: "For a single device, Actual's opt-in E2EE is architecturally strong. But it's opt-in (the default stores plaintext on the sync server), whereas Finlynq's per-user envelope encryption is always on server-side, which is also what makes the MCP story work.",
    },
    {
      q: "Does Actual Budget have an MCP server?",
      a: "Not a first-party one. AI requests were closed unmerged and the roadmap is silent on AI. Capable community MCP servers exist (s-stefanov/actual-mcp among several), but they're third-party projects, not integrated into the app. Finlynq ships its MCP server first-party, in the same repo as the app.",
    },
    {
      q: "Does Actual Budget track investments?",
      a: "Not as a portfolio. You can keep an investment account's balance up to date, but there are no holdings, prices, or cost basis. If you want budgets and a portfolio in one app, that's a Finlynq advantage.",
    },
    {
      q: "Can Actual do multi-currency?",
      a: "Not natively; its docs say it's currency-agnostic and that currency support is being worked on. Finlynq handles per-account and per-holding currency with FX locked at trade date.",
    },
  ],
  sources: [
    {
      label: "actualbudget/actual on GitHub",
      href: "https://github.com/actualbudget/actual",
      note: "MIT, checked 2026-12-31",
    },
    {
      label: "Actual docs: Connecting Your Bank",
      href: "https://actualbudget.org/docs/advanced/bank-sync/",
      note: "supported providers, fetched 2026-12-31",
    },
    {
      label: "Actual docs: Multi-Currency",
      href: "https://actualbudget.org/docs/budgeting/multi-currency/",
      note: "not supported, fetched 2026-12-31",
    },
    {
      label: "Actual release notes",
      href: "https://actualbudget.org/docs/releases/",
      note: "26.12.0: bank sync, API keys, mobile app testing, fetched 2026-12-31",
    },
    {
      label: "Actual Budget on the App Store",
      href: "https://apps.apple.com/us/app/actual-budget/id6475314811",
      note: "published by an Actual maintainer, first released 2026-11-03, fetched 2026-12-31",
    },
    {
      label: "s-stefanov/actual-mcp",
      href: "https://github.com/s-stefanov/actual-mcp",
      note: "community (not official) MCP",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsActualPage() {
  return <VsPage content={content} />;
}
