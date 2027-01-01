import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Finlynq vs Ghostfolio: full PFM + MCP vs portfolio tracker",
  description:
    "Finlynq vs Ghostfolio: both open-source AGPL v3. Ghostfolio is investments-only; Finlynq covers budgets, loans, and goals too. Both have an MCP server.",
  alternates: { canonical: "/vs/ghostfolio" },
  openGraph: {
    title: "Finlynq vs Ghostfolio: full PFM + MCP vs portfolio tracker",
    description:
      "Both AGPL v3 and self-hostable. Ghostfolio: best-in-class portfolio analytics, investments-only. Finlynq: full PFM with MCP tools across all of it.",
    url: "/vs/ghostfolio",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Finlynq vs Ghostfolio",
    description:
      "Full personal-finance app vs a dedicated open-source portfolio tracker. Both have their own MCP server.",
  },
};

const content: VsPageContent = {
  competitorName: "Ghostfolio",
  slug: "ghostfolio",
  tagline:
    "Ghostfolio is the leading open-source, AGPL v3 portfolio and wealth tracker, with best-in-class investment analytics, but it's investments-only. Finlynq is also AGPL v3 and self-hostable, and it covers the full personal-finance surface (budgets, transactions, loans, goals). Both have their own MCP server; Finlynq's reaches all of those areas.",
  whenCompetitor: [
    "You want a dedicated, polished investment tracker: return on average investment (ROAI) with and without currency effects, dividends, benchmarks, and allocation breakdowns. Its portfolio analytics are the most mature in this set.",
    "You want a mature dual-host model today: free self-host, a free Basic cloud plan, or Ghostfolio Premium at $48/yr with a professional data provider.",
    "You want a progressive web app, with an Android app on Google Play. Finlynq ships native iOS and Android apps too.",
    "You want broad self-host distribution, with community templates for CasaOS, Home Assistant, Unraid, and Umbrel, plus a very high release cadence.",
    "You only track investments and don't need budgets, transactions, loans, or subscriptions.",
  ],
  whenFinlynq: [
    "You want the whole personal-finance picture in one app: budgets, transactions, loans and amortization, goals, subscriptions, not just a portfolio. Ghostfolio is portfolio-only.",
    "You want an MCP server that covers more than a portfolio. Ghostfolio now has its own, marked experimental and off by default when you self-host. It works on portfolio data; Finlynq's tools also cover budgets, transactions, loans, goals, and subscriptions.",
    "You want broader AI write access. Ghostfolio's server can import activities and update cash balances if you allow it; Finlynq's can write across the app, with a preview-then-confirm step for delete and bulk tools.",
    "You want per-user envelope encryption of names. Ghostfolio stores account, symbol, and comment names without per-user encryption.",
    "You want any bank or transaction import at all. Finlynq supports direct bank connections that auto-sync transactions, plus file/email/CSV/OFX/QFX/PDF import; Ghostfolio has no bank aggregation, just manual entry or CSV/JSON activities import.",
    "You want to work with individual tax lots. Finlynq can track cost basis lot by lot and lets you choose which lots a sale closes.",
  ],
  comparisonRows: [
    { label: "License", finlynq: "AGPL v3", competitor: "AGPL v3 (same as Finlynq)" },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Both: self-host Docker and managed cloud at ghostfol.io",
    },
    {
      label: "First-party MCP",
      finlynq: `Yes, ${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools`,
      competitor:
        "Yes, marked experimental and off by default when self-hosting. Reads the portfolio; can import activities and update cash balances",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "OAuth 2.1 (opt-in setting) or a static access token",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, full surface mirrored from MCP",
      competitor: "Yes: public API; activities import/export",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX / QFX import and a connector framework.",
      competitor: "None: manual + CSV/JSON activities import only",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption (AES-256-GCM, scrypt-derived KEK). Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor: "No per-user / column encryption (names stored in plaintext)",
    },
    {
      label: "Multi-currency",
      finlynq: "Native, per-currency cost basis, FX locked at trade date",
      competitor:
        "Yes: uses the exchange rate on each activity's date, and shows performance with and without currency effects",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Lot-tracked cost basis, dividends, FX-aware aggregation",
      competitor:
        "Its main strength: ROAI, dividends, benchmarks, allocation and risk breakdowns, crypto",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "Progressive web app, plus an Android app on Google Play",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Yes: multiple independent users per instance",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor: "Self-host free. Cloud: Basic free, Premium $48/yr, Max $149/yr",
    },
    {
      label: "Funding / revenue model",
      finlynq: "Bootstrapped, donations",
      competitor: "Paid cloud plans that fund hosting, data, and development, plus donations",
    },
  ],
  migrationSteps: [
    "Export from Ghostfolio. Use the activities JSON/CSV export of your buys, sells, and dividends.",
    "Import into Finlynq at /import/reconcile (or record trades via the portfolio flow). Review and edit, with FX-aware cost basis and per-holding currency handled in staging.",
    "Connect Claude (or any MCP client) at /mcp for natural-language portfolio queries that also reach your budgets, loans, and goals.",
  ],
  faq: [
    {
      q: "Isn't Ghostfolio's portfolio tracking better than Finlynq's?",
      a: "Its analytics (performance, benchmarks, allocation breakdowns) are more polished, no argument there. Finlynq's edge is scope (budgets + portfolio + loans + goals in one app), lot-level cost basis, and MCP tools that reach all of it.",
    },
    {
      q: "Does Ghostfolio have an MCP server?",
      a: "Yes. Ghostfolio has its own MCP server, marked experimental and off by default when you self-host. An assistant can read your portfolio and, if you allow it, import activities and update cash balances. You connect with OAuth 2.1 or a static access token.",
    },
    {
      q: "Can Ghostfolio sync my bank?",
      a: "No, it has no bank aggregation. It's manual entry or CSV/JSON activities import. Finlynq supports direct bank connections that auto-sync transactions (your credentials stay with a third-party aggregator, never Finlynq's servers), and manual CSV/OFX/QFX/PDF/email import is always available.",
    },
    {
      q: "Is Ghostfolio's multi-currency accurate?",
      a: "Yes, as far as we can tell. Its code converts each activity at the exchange rate on that activity's date, and it reports performance both with and without currency effects. An earlier version of this page said its cost basis drifted with the current rate. That was wrong for today's Ghostfolio, and we have corrected it.",
    },
    {
      q: "They're both AGPL v3. Why pick Finlynq?",
      a: "If you only want investments, Ghostfolio is a strong, mature choice. Finlynq is for users who want investments plus budgets, loans, and goals, with MCP tools across all of them and per-user encryption.",
    },
  ],
  sources: [
    {
      label: "ghostfolio/ghostfolio on GitHub",
      href: "https://github.com/ghostfolio/ghostfolio",
      note: "AGPL v3; README, database schema, and portfolio calculator read 2026-12-31",
    },
    {
      label: "Ghostfolio pricing",
      href: "https://ghostfol.io/en/pricing",
      note: "Premium $48/yr, Max $149/yr, fetched 2026-12-31",
    },
    {
      label: "Ghostfolio README: Model Context Protocol (experimental)",
      href: "https://github.com/ghostfolio/ghostfolio#model-context-protocol-experimental",
      note: "first-party MCP server, fetched 2026-12-31",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsGhostfolioPage() {
  return <VsPage content={content} />;
}
