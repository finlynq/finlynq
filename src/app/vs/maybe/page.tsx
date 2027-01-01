import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Finlynq vs Maybe and Sure: open-source finance apps",
  description:
    "Finlynq vs Maybe Finance and its Sure fork: a modern open-source PFM with per-user envelope encryption. Sure and Finlynq each have an MCP server.",
  alternates: { canonical: "/vs/maybe" },
  openGraph: {
    title: "Finlynq vs Maybe (and the Sure fork)",
    description:
      "Maybe open-sourced after shutting down; Sure is the active community fork. Finlynq: modern stack, per-user encryption, direct bank connections (Plaid-independent). Sure and Finlynq both have an MCP server.",
    url: "/vs/maybe",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Finlynq vs Maybe / Sure",
    description:
      "Finlynq, with per-user encryption and native mobile apps, compared with Maybe Finance and the Sure community fork.",
  },
};

const content: VsPageContent = {
  competitorName: "Maybe / Sure",
  slug: "maybe",
  tagline:
    "Maybe Finance was a full personal-finance app that open-sourced after shutting down; Sure is the active community fork that carries it on, self-hosted or on its own cloud. Finlynq targets the same holistic user, with a different stack and per-user envelope encryption. Both Sure and Finlynq have their own MCP server.",
  whenCompetitor: [
    "You want the inherited brand recognition and net-worth-first dashboard from the well-known open-sourced-after-shutdown project.",
    "You want a long list of bank and broker connections. Sure's code has Plaid, SimpleFIN, Enable Banking, SnapTrade, and more than 20 others. If you self-host, you bring your own provider accounts.",
    "You prefer a conventional Ruby on Rails + Hotwire monolith that senior Ruby contributors can drop right into.",
    "You want full PFM scope (budgets, transactions, holdings, multi-currency) in one open-source app, with its own MCP server, and don't need per-user encryption.",
    "You specifically want the actively-maintained Sure fork's community momentum.",
  ],
  whenFinlynq: [
    "You want an app one team has designed from the start. The original Maybe is archived. Sure is a community fork of it, very active, with its own public roadmap.",
    "You want to give an assistant read-only access, or connect over stdio. Sure has its own MCP server, with one combined read and write scope over HTTP. Finlynq has separate read and write scopes, and runs over HTTP or stdio.",
    "You want account names, payees, notes, and categories encrypted with a key protected by your password. Finlynq does that; amounts and dates are not encrypted. Sure encrypts provider tokens, raw bank data, and user names and emails with keys the server holds. Account names, payees, and categories are not encrypted.",
    "You want a modern React / TypeScript stack the AI-tooling ecosystem speaks natively, rather than a Rails / Hotwire monolith.",
    "You want a full mobile app. Sure's docs describe its iOS and Android app as a companion, focused today on signing in and viewing balances. Finlynq's apps cover transactions, budgets, and imports too.",
    "You want a managed cloud with every feature and no paid tier. Sure's hosted app has a free plan with 90-day data retention and paid plans from $5/mo. Finlynq's cloud is donation-funded.",
  ],
  comparisonRows: [
    { label: "License", finlynq: "AGPL v3", competitor: "AGPL v3 (same as Finlynq)" },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Sure: self-host with Docker, or hosted at app.sure.am. The original Maybe cloud is gone",
    },
    {
      label: "First-party MCP",
      finlynq: `Yes, ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools`,
      competitor:
        "Sure: yes, with read and write tools. The original Maybe: no",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "Sure: OAuth with dynamic client registration, or a static token",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, full surface mirrored from MCP",
      competitor: "Sure: yes, documented, with an OpenAPI spec",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync, Plaid-independent), plus file / CSV / OFX import and a connector framework.",
      competitor:
        "Sure: Plaid, SimpleFIN, Enable Banking, SnapTrade, and more than 20 others; self-hosters bring their own provider accounts",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption (AES-256-GCM, scrypt-derived KEK). Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor:
        "Sure: server-held keys for provider tokens, raw bank data, and user names and emails; not account names, payees, or categories",
    },
    {
      label: "Multi-currency",
      finlynq: "Native, per-currency cost basis, FX locked at trade date",
      competitor: "Yes (native), with exchange rates stored by date",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Lot-tracked cost basis, dividends, FX-aware aggregation",
      competitor: "Yes: securities, holdings, crypto, performance (a Maybe strength)",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor:
        "Sure: a companion app for iOS and Android, focused on sign-in and balances; Android APK on GitHub",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Yes: family members with roles, and sharing per account",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor:
        "Sure: self-host free. Hosted: free with 90-day data retention, or $5/mo and $9/mo plans",
    },
    {
      label: "Funding / revenue model",
      finlynq: "Bootstrapped, donations",
      competitor:
        "Original raised $1.45M by crowdfunding, shut down in 2023, open-sourced, then archived in July 2025. Sure is community-built, with paid hosted plans",
    },
  ],
  migrationSteps: [
    "Export from Maybe or Sure. Use the CSV export of transactions and holdings, or your database export if you're self-hosting.",
    "Import into Finlynq at /import/reconcile. Review and edit each row; multi-currency, transfer pairs, and dedup are handled in staging, and you record holdings via the portfolio flow.",
    "Connect your AI client. In Claude, open Customize, then Connectors, and pick Finlynq from the list; other MCP clients take the URL https://finlynq.com/mcp (or your self-host /mcp URL). OAuth handles auth.",
  ],
  faq: [
    {
      q: "Is Maybe still being developed?",
      a: "The original maybe-finance/maybe repository was archived in 2025. The community fork Sure (we-promise/sure) carries it on. It is very active, publishes a roadmap, and runs a hosted version as well.",
    },
    {
      q: "Does Maybe/Sure have an MCP server?",
      a: "Sure does. It has a built-in MCP server with read and write tools, and you connect with OAuth or a static token. The original Maybe did not: its in-app AI chat used OpenAI function-calling internally and was not exposed to external AI clients. Finlynq has a first-party MCP server too.",
    },
    {
      q: "Maybe has Plaid bank sync. Does Finlynq?",
      a: "Finlynq now offers direct bank connections (auto-sync) that don't depend on Plaid, alongside file / email / CSV / OFX import and a connector framework. Connecting a bank keeps your credentials with a third-party aggregator, never on Finlynq's servers, and manual import is always available. The original Maybe used Plaid. Sure keeps Plaid and adds SimpleFIN, Enable Banking, SnapTrade, and many more, so its list of providers is longer than ours. (SnapTrade brokerage sync is on Finlynq's roadmap.)",
    },
    {
      q: "Both are AGPL v3 and full PFMs. What's the real difference?",
      a: "Encryption (Finlynq encrypts names, payees, and notes per user, with a key derived from your password; Sure encrypts bank tokens and user details with server-held keys), stack (React/TypeScript vs Rails/Hotwire), and mobile (full native apps vs a companion app). Sure has more bank connections. Sure and Finlynq both have an MCP server with write access.",
    },
    {
      q: "Why did Maybe shut down?",
      a: "Per its co-founder, bad timing, 18 months of building before launch, and too much focus on perfecting the product over user feedback. Only about 50 people became paying customers at launch.",
    },
  ],
  sources: [
    {
      label: "maybe-finance/maybe (archived)",
      href: "https://github.com/maybe-finance/maybe",
      note: "archived 2025, AGPL v3",
    },
    {
      label: "we-promise/sure (community fork)",
      href: "https://github.com/we-promise/sure",
      note: "active community fork; README, client list, and code read 2026-12-31",
    },
    {
      label: "Sure docs: MCP server",
      href: "https://github.com/we-promise/sure/blob/main/docs/hosting/mcp.md",
      note: "first-party MCP server, fetched 2026-12-31",
    },
    {
      label: "Sure pricing",
      href: "https://sure.am/pricing",
      note: "hosted plans, fetched 2026-12-31",
    },
    {
      label: "Sure API docs",
      href: "https://github.com/we-promise/sure/tree/main/docs/api",
      note: "OpenAPI spec and endpoint guides, fetched 2026-12-31",
    },
    {
      label: "Failory: why Maybe failed",
      href: "https://newsletter.failory.com/p/3-reasons-maybe-failed",
      note: "post-mortem: funding, timing, build time, fetched 2026-12-31",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsMaybePage() {
  return <VsPage content={content} />;
}
