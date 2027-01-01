import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Era Context review: Era vs Finlynq, the open-source alternative",
  description: `An honest Era app review from a competitor: what Era Context does well, where it's closed, and how the open-source Finlynq (${MCP_TOOL_COUNTS.http} MCP tools, per-user encryption) compares.`,
  alternates: {
    canonical: "/vs/era",
  },
  openGraph: {
    title: "Era Context review: Era vs Finlynq, the open-source alternative",
    description: `Two MCP-first personal finance apps, compared. Era: closed SaaS, hosted-only, 27 MCP tools, operator-held keys. Finlynq: AGPL v3, self-hostable, ${MCP_TOOL_COUNTS.http} MCP tools, per-user envelope encryption.`,
    url: "/vs/era",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Era Context review: Era vs Finlynq, the open-source alternative",
    description: `Open-source self-hostable PFM with ${MCP_TOOL_COUNTS.http} MCP tools and per-user envelope encryption, compared with Era.`,
  },
};

const content: VsPageContent = {
  competitorName: "Era",
  slug: "era",
  tagline: (
    <>
      Era is a hosted, AI-first personal finance SaaS with a closed-source MCP
      server. Finlynq is the open-source, self-hostable alternative. You get the
      same MCP-driven feel, but on your own infrastructure if you want it, with encryption
      keys derived from your password.
    </>
  ),
  whenCompetitor: [
    <>
      You want the broadest bank coverage out of the box. Era
      connects to thousands of institutions in the US, UK, Canada, France,
      Germany, Spain, and more than 40 countries in all, on its paid plans.
      Finlynq now connects directly to your bank too, but
      Era&apos;s institution coverage is wider today.
    </>,
    <>
      You want an assistant that has your documents as well as your accounts.
      Era stores statements, receipts, and bills in a document library that
      your assistant can read.
    </>,
    <>
      You want regulated investment advisory or brokerage. Thesis, in
      private beta for US residents, comes from Era&apos;s SEC-registered
      investment adviser, with brokerage through Alpaca. Finlynq isn&apos;t, and it never will be.
    </>,
    <>
      You&apos;d rather not think about Postgres, Docker, encryption keys, or
      password recovery. Era is hosted, and honestly that&apos;s the whole
      pitch.
    </>,
    <>
      You want shared workspaces and don&apos;t mind waiting. Era has them in
      early access, with a waitlist. Finlynq is single-user today.
    </>,
  ],
  whenFinlynq: [
    <>
      <strong className="text-foreground">You want the source code.</strong>{" "}
      Finlynq is AGPL v3 and it&apos;s all on GitHub. Era is closed-source, so
      you can&apos;t audit the MCP tool implementations, the encryption story, or
      what actually gets sent to your AI assistant.
    </>,
    <>
      <strong className="text-foreground">You want to self-host.</strong>{" "}
      Finlynq runs on your own hardware with Docker and PostgreSQL. Era
      can&apos;t be self-hosted at any price.
    </>,
    <>
      <strong className="text-foreground">
        You want per-user encryption with keys derived from your password.
      </strong>{" "}
      Finlynq&apos;s envelope encryption (AES-256-GCM with a scrypt-derived KEK)
      means even the operator can&apos;t read your transaction notes, payees,
      tags, or display names from the database. Amounts and dates are not
      encrypted. Era&apos;s {`"`}AES-256 at rest{`"`} is a blanket
      claim about Era&apos;s infra, and the operator still holds the keys.
    </>,
    <>
      <strong className="text-foreground">You want the bigger MCP surface.</strong>{" "}
      Finlynq exposes {MCP_TOOL_COUNTS.http} HTTP tools and {MCP_TOOL_COUNTS.stdio} stdio tools across budgets,
      transactions, portfolios, goals, loans, subscriptions, and rules.
      Era&apos;s public Context surface is 27 tools spanning accounts,
      connections, insights, billing, and a handful of other domains.
    </>,
    <>
      <strong className="text-foreground">
        You want plaintext-accounting workflows.
      </strong>{" "}
      Finlynq is built for users who already think in ledger files; Era is not.
    </>,
    <>
      <strong className="text-foreground">
        You want to own your data on the day Era pivots, gets acquired, or
        shuts down.
      </strong>{" "}
      With Finlynq, you do.
    </>,
    <>
      <strong className="text-foreground">
        You want a phone app today.
      </strong>{" "}
      Finlynq has native iOS and Android apps on the App Store and Google Play.
      Era&apos;s mobile app, Agency, is in private waitlist.
    </>,
    <>
      <strong className="text-foreground">
        You want cheaper bank connections.
      </strong>{" "}
      Era&apos;s free plan covers accounts you add by hand; live connections
      start at $12.99/month, or $9.09/month billed yearly. Finlynq has no paid
      tiers; its bank connections run through SimpleFIN, which charges you
      $1.50/month or $15/year directly.
    </>,
  ],
  comparisonRows: [
    {
      label: "License",
      finlynq: "AGPL v3",
      competitor: "Closed source",
    },
    {
      label: "Hosting",
      finlynq: "Self-host (Docker + PostgreSQL) or managed cloud",
      competitor: "Hosted SaaS only",
    },
    {
      label: "First-party MCP",
      finlynq: (
        <>
          Yes, <strong className="text-foreground">{MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio</strong>{" "}
          tools
        </>
      ),
      competitor: (
        <>
          Yes, Era Context,{" "}
          <strong className="text-foreground">27 tools</strong> (per the
          Anthropic directory listing, 2026-05-11)
        </>
      ),
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "OAuth 2.1 with scoped permissions",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, the full surface is mirrored from MCP",
      competitor: "Yes, a REST API in beta",
    },
    {
      label: "Bank sync",
      finlynq:
        "Direct bank connections (auto-sync), plus file / email import and a connector framework. Narrower institution coverage than Plaid-based sync.",
      competitor:
        "Auto-sync through several regulated aggregators, on paid plans; 40+ countries. Era says it never stores bank credentials",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption: AES-256-GCM with scrypt-derived KEK. Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor: `"AES-256 at rest", but Era holds the keys`,
    },
    {
      label: "Multi-currency",
      finlynq: "Native, with per-currency cost-basis bucketing",
      competitor:
        "Connects accounts in 40+ countries; we found no statement on how it converts currencies",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Cost basis, dividends, FX-aware aggregation across accounts; not advisory",
      competitor:
        "Tracks connected investment accounts and holdings. Thesis (private beta, US residents): portfolio analysis and brokerage via Alpaca",
    },
    {
      label: "Native mobile app",
      finlynq: "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "Not yet: Agency is in private waitlist",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor: "Shared workspaces in early access (waitlist)",
    },
    {
      label: "Pricing",
      finlynq: "Donation-based; same features on self-host and managed cloud",
      competitor:
        "Free plan with manual accounts. Paid: $12.99, $24.99, or $99.99/mo; $9.09, $17.49, or $69.99/mo billed yearly",
    },
    {
      label: "Funding",
      finlynq: "Bootstrapped, donations",
      competitor: "Venture-backed; $3.1M seed in 2023 (Northzone), then a reported $6.2M in 2024",
    },
    {
      label: "Revenue model",
      finlynq: "Donations",
      competitor: "Subscriptions",
    },
    {
      label: "Anthropic Connectors Directory",
      finlynq: "Listed since 2026-12-17",
      competitor:
        "Press-announced 2026-05-06; visible in directory's Financial services category from 2026-05-11",
    },
  ],
  migrationSteps: [
    <>
      <strong className="text-foreground">
        Export the raw transactions you can.
      </strong>{" "}
      Use Era&apos;s UI export if available, or screenshot category and
      recurring rules. (Verify Era&apos;s current export options on era.app
      before relying on them.)
    </>,
    <>
      <strong className="text-foreground">Import into Finlynq.</strong> Use the
      staging-review pipeline at <code>/import/reconcile</code>: upload a CSV,
      review and edit each row, then approve. Multi-currency, transfer-pair
      detection, and dedup are all built into the staging flow.
    </>,
    <>
      <strong className="text-foreground">Hook up your AI client.</strong> Open
      Claude → Customize → Connectors and pick Finlynq from the list. OAuth
      handles the rest. Other MCP clients take the URL{" "}
      <code>https://finlynq.com/mcp</code>. For self-host, add your own
      deployment&apos;s <code>/mcp</code> URL as a custom connector.
    </>,
  ],
  faq: [
    {
      q: "Why are you comparing yourself to a paid product when you're free?",
      a: (
        <>
          Because the comparison isn&apos;t really about price. It&apos;s about
          where your data lives, who can read it, and what happens if the
          operator pivots. Finlynq&apos;s argument is structural, not a discount.
        </>
      ),
    },
    {
      q: "Doesn't Era's bank sync just make this a non-comparison for most users?",
      a: (
        <>
          Less so now. Finlynq added direct bank connections, so you can get
          one-click auto-sync too. Era&apos;s institution coverage is still
          broader, but Finlynq gives you the choice: connect a bank, or stay
          fully manual with CSV / OFX / email import, and either way your bank
          login stays with the aggregator, never Finlynq&apos;s servers.
        </>
      ),
    },
    {
      q: "Why does this read like a hit piece?",
      a: (
        <>
          It isn&apos;t. Era ships real things: first-party MCP, OAuth-scoped
          tools, bank connections in 40+ countries, and an investment-advisory
          product Finlynq legally can&apos;t offer. The honest difference is that Era is hosted
          convenience for people who trust an operator with their financial
          life, and Finlynq is the substrate for people who&apos;d rather not.
        </>
      ),
    },
    {
      q: "Does Finlynq have a mobile app?",
      a: (
        <>
          Yes. Finlynq has native iOS and Android apps on the App Store and
          Google Play, covering Dashboard, Transactions, Import, Budgets, and
          Settings for everyday tracking on the go. They sign in to the same
          encrypted account as the web app.
        </>
      ),
    },
    {
      q: "Is Era Context safe?",
      a: (
        <>
          By conventional SaaS standards, yes: Era Context uses OAuth 2.1 with
          scoped permissions, and Era says bank credentials stay
          with its regulated aggregators and are never stored by Era. The honest caveat is
          that it is closed source, so you cannot audit what the MCP tools
          actually send to your AI assistant, and Era&apos;s operators hold the
          encryption keys to your data. Whether that counts as safe depends on
          how much you trust the operator. Finlynq&apos;s answer to the same
          question is structural: the code is public, and per-user envelope
          encryption means the names, payees, and notes in the database
          can&apos;t be read without your password. Amounts and dates are not
          encrypted.
        </>
      ),
    },
    {
      q: "Will Finlynq ever offer regulated investment advisory like Era's Thesis?",
      a: (
        <>
          No. Becoming an SEC-registered investment adviser just doesn&apos;t
          fit the AGPL self-hostable design. The regulator wants a single
          accountable entity, and the design wants none. Finlynq is the
          database, and you can hire whatever advisor you want to work against
          the data.
        </>
      ),
    },
  ],
  sources: [
    {
      label: "Era homepage",
      href: "https://era.app/",
      note: "fetched 2026-12-31",
    },
    {
      label: "Era pricing",
      href: "https://era.app/pricing/",
      note: "US dollar prices, fetched 2026-12-31",
    },
    {
      label: "Era FAQ",
      href: "https://era.app/faq/",
      note: "countries, Agency, Thesis, shared workspaces, encryption, fetched 2026-12-31",
    },
    {
      label: "Era seed round (Business Wire)",
      href: "https://www.businesswire.com/news/home/20231109554269/en",
      note: "$3.1M led by Northzone, 2023-11-09",
    },
    {
      label: "Era raises $6 million (Coverager)",
      href: "https://coverager.com/era-raises-6-million/",
      note: "press report, not confirmed by Era",
    },
    {
      label: "Era Context explainer",
      href: "https://era.app/en-US/articles/what-is-era-context/",
      note: "fetched 2026-05-07",
    },
    {
      label: "Anthropic Connectors Directory (Era listing)",
      href: "https://context.era.app",
      note: "27 tools, visible from 2026-05-11",
    },
    {
      label: "Las Vegas Sun (Era launch coverage)",
      href: "https://lasvegassun.com/news/2026/may/06/era-becomes-the-first-personal-finance-connector-i/",
      note: "2026-05-06",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
    {
      label: "Finlynq MCP guide",
      href: "/mcp-guide",
      note: "connect Claude, Cursor, Windsurf and more",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsEraPage() {
  return <VsPage content={content} />;
}
