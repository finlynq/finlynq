import type { Metadata } from "next";
import { VsPage, type VsPageContent } from "../_components/VsPage";
import { MCP_TOOL_COUNTS, MCP_SERVER_VERSION } from "@/lib/mcp/tool-counts";

export const metadata: Metadata = {
  title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
  description: `Does Monarch Money have an MCP server? Yes, an official one for the US and Canada. Finlynq is the open-source, self-hostable alternative with ${MCP_TOOL_COUNTS.http} MCP tools.`,
  alternates: {
    canonical: "/vs/monarch",
  },
  openGraph: {
    title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
    description: `Two AI-native PFMs, compared. Monarch: closed-source SaaS, from $99.99/yr, broad US bank sync, household sharing. Finlynq: AGPL v3, self-hostable, ${MCP_TOOL_COUNTS.http} MCP tools, per-user envelope encryption, direct bank connections (auto-sync) plus file/CSV/OFX import, multi-currency investments.`,
    url: "/vs/monarch",
    siteName: "Finlynq",
    type: "article",
  },
  twitter: {
    card: "summary_large_image",
    title: "Monarch Money MCP & open-source alternative: Finlynq vs Monarch",
    description: `Open-source self-hostable PFM with ${MCP_TOOL_COUNTS.http} MCP tools and per-user envelope encryption, compared with Monarch Money's closed SaaS.`,
  },
};

const content: VsPageContent = {
  competitorName: "Monarch Money",
  slug: "monarch",
  tagline: (
    <>
      Monarch is the polished hosted SaaS that picked up most of Mint&apos;s
      audience after the 2024 shutdown. Finlynq is the open-source,
      self-hostable, AI-native alternative. Both have their own MCP server;
      Finlynq adds the option to keep your data on your own hardware, with
      encryption keys derived from your password.
    </>
  ),
  whenCompetitor: [
    <>
      <strong className="text-foreground">
        You want zero-config bank sync across thousands of US institutions.
      </strong>{" "}
      Monarch connects through Plaid, MX, and Finicity, and says it reaches more
      than 13,000 institutions. Finlynq now supports direct bank connections
      (auto-sync) in addition to file / email / CSV / OFX import, but with
      narrower institution coverage, and with SnapTrade brokerage integration
      on the roadmap.
    </>,
    <>
      <strong className="text-foreground">
        You want a polished native iOS and Android app.
      </strong>{" "}
      Monarch&apos;s iOS and Android apps are mature and stay in sync with the
      web app. Finlynq ships native iOS and Android
      apps (App Store and Google Play) for Dashboard, Transactions, Import,
      Budgets, and Settings.
    </>,
    <>
      <strong className="text-foreground">
        You want shared household / couples finances built in.
      </strong>{" "}
      One Monarch subscription covers your household at no extra cost. Each
      member has their own login and sees the shared budgets, goals, and net
      worth. Finlynq is single-user today.
    </>,
    <>
      <strong className="text-foreground">
        You want a paid support team.
      </strong>{" "}
      Monarch answers support tickets from inside the app. Finlynq is
      community-supported via GitHub issues and a Discord.
    </>,
    <>
      <strong className="text-foreground">
        You don&apos;t want to think about Postgres, Docker, encryption keys, or
        password recovery.
      </strong>{" "}
      Monarch is hosted; that&apos;s the whole pitch. Finlynq also has a hosted
      option at <code>finlynq.com/cloud</code>, but the project&apos;s center of
      gravity is self-host.
    </>,
  ],
  whenFinlynq: [
    <>
      <strong className="text-foreground">You want the source code.</strong>{" "}
      Finlynq is AGPL v3 and it&apos;s all on GitHub. Monarch is closed-source,
      so you can&apos;t audit the categorization rules, the AI features, the
      encryption claims, or what data leaves your account.
    </>,
    <>
      <strong className="text-foreground">You want to self-host.</strong>{" "}
      Finlynq runs on your hardware via Docker + PostgreSQL with the same
      feature set as the managed cloud. Monarch cannot be self-hosted at any
      price.
    </>,
    <>
      <strong className="text-foreground">
        You want per-user encryption with keys derived from your password.
      </strong>{" "}
      Finlynq&apos;s envelope encryption (AES-256-GCM with scrypt-derived KEK)
      means even the operator cannot read your transaction notes, payees, tags,
      or display names from the database. Amounts and dates are not encrypted.
      Monarch&apos;s {`"`}AES-256 at
      rest{`"`} is a blanket infrastructure claim; the operator holds the keys.
    </>,
    <>
      <strong className="text-foreground">
        You want an MCP server you can read, run yourself, and use anywhere.
      </strong>{" "}
      Finlynq&apos;s {MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio
      tools are in the public repo, and they work with OAuth 2.1 + DCR, a Bearer
      API key, or stdio. Monarch has its own official connector too, with OAuth
      and optional write access. It is closed source, and Monarch says it is
      available in the US and Canada only.
    </>,
    <>
      <strong className="text-foreground">
        You hold Canadian investments.
      </strong>{" "}
      Finlynq prices securities listed on Canadian exchanges and keeps CAD and
      USD holdings side by side, in an RRSP, a TFSA, or any other account. It
      does not track contribution room. Monarch works in Canada, but it does
      not price securities listed on Canadian exchanges, and we found nothing
      about TFSAs in its help center.
    </>,
    <>
      <strong className="text-foreground">
        You&apos;re paying $100 a year or more and would rather not.
      </strong>{" "}
      Monarch Core is $14.99/month or $99.99/year, and Monarch Plus is
      $199.99/year. Finlynq is donation-based, and
      you get the same features whether you self-host for free or use the hosted
      cloud.
    </>,
    <>
      <strong className="text-foreground">
        You want to own your data on the day Monarch raises a new round, pivots,
        or shuts down.
      </strong>{" "}
      With Finlynq, you do.
    </>,
    <>
      <strong className="text-foreground">
        You hold money in more than one currency.
      </strong>{" "}
      Monarch does no currency conversion. Its help center says 10,000 CAD plus
      10,000 USD shows as $20,000, and that there are no plans to add other
      currencies. Finlynq converts every account at real exchange rates.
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
      label: "Pricing",
      finlynq: "Donation-based; same features either way",
      competitor: "Core: $14.99/mo or $99.99/yr. Plus: $199.99/yr. 7-day trial",
    },
    {
      label: "First-party MCP",
      finlynq: (
        <>
          Yes,{" "}
          <strong className="text-foreground">{MCP_TOOL_COUNTS.http} HTTP / {MCP_TOOL_COUNTS.stdio} stdio</strong> tools,
          v{MCP_SERVER_VERSION}
        </>
      ),
      competitor:
        "Yes, the official Monarch MCP Connector. Read-only by default, write access if you approve it. US and Canada only.",
    },
    {
      label: "MCP auth",
      finlynq: "OAuth 2.1 + DCR, Bearer API key, or stdio",
      competitor: "OAuth, with separate read and write scopes",
    },
    {
      label: "REST / HTTP API",
      finlynq: "Yes, the full surface is mirrored from MCP",
      competitor: "No public API in its help center",
    },
    {
      label: "Bank sync (US)",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX import. Narrower institution coverage.",
      competitor: "Plaid, MX, and Finicity; 13,000+ institutions by its own count",
    },
    {
      label: "Bank sync (Canada)",
      finlynq:
        "Direct bank connections (auto-sync), plus file / CSV / OFX import. SnapTrade brokerage on roadmap.",
      competitor:
        "Yes. Monarch suggests using the trial to confirm your institutions connect",
    },
    {
      label: "Native mobile app",
      finlynq:
        "Yes, native iOS and Android apps (App Store, Google Play)",
      competitor: "iOS + Android (mature)",
    },
    {
      label: "Multi-user / household",
      finlynq: "No (single-user)",
      competitor:
        "Yes, household members share one subscription, each with their own login",
    },
    {
      label: "In-app AI chat",
      finlynq:
        "Not yet. An early version that answers set questions, without an AI model, is behind Dev Mode in Settings. For real AI, connect your own assistant over MCP",
      competitor: "Yes, an assistant called Goldi. It can make changes after you approve them",
    },
    {
      label: "Encryption at rest",
      finlynq:
        "Per-user envelope encryption: AES-256-GCM with scrypt-derived KEK. Names, payees, notes, and tags are encrypted; amounts and dates are not.",
      competitor: `"AES-256 at rest", but Monarch holds the keys`,
    },
    {
      label: "Cash-flow forecasting",
      finlynq: "Yes, month by month for up to 50 years, with scenarios you can compare",
      competitor: "Yes, in the Plus plan (web only)",
    },
    {
      label: "Spending anomaly detection",
      finlynq: "Yes, flags categories 30%+ above the 3-month average",
      competitor:
        "Yes, Goldi points out categories that are up a lot on last month",
    },
    {
      label: "Net-worth tracking",
      finlynq: "Yes",
      competitor: "Yes",
    },
    {
      label: "Investment / portfolio",
      finlynq:
        "Cost basis (lot-tracked), dividends, FX-aware aggregation; prices Canadian-listed securities",
      competitor:
        "Holdings, allocation, and performance; cost basis and gains need Plus. US-listed securities only",
    },
    {
      label: "Canadian tax accounts",
      finlynq:
        "Track them like any other account; no contribution-room tracking",
      competitor:
        "None found in its help center for TFSA or contribution room",
    },
    {
      label: "Multi-currency",
      finlynq:
        "Native, with per-currency cost-basis bucketing and historical FX lookups",
      competitor: "No. Amounts are not converted, and Monarch advises against mixing currencies",
    },
    {
      label: "Funding",
      finlynq: "Bootstrapped, donations",
      competitor: "Venture-backed; $75M Series B in 2025 (FPV Ventures and Forerunner)",
    },
    {
      label: "Revenue model",
      finlynq: "Donations",
      competitor: "Subscriptions",
    },
  ],
  migrationSteps: [
    <>
      <strong className="text-foreground">
        Export your Monarch transactions.
      </strong>{" "}
      On the web, go to Settings → Data and choose Download transactions. You get
      one CSV for all accounts, or you can download a single account from its
      own page.
    </>,
    <>
      <strong className="text-foreground">Import into Finlynq.</strong> Upload the
      CSV at <code>/import/reconcile</code>. The staging-review pipeline
      handles multi-currency, transfer-pair detection, and dedup. Approve once
      you&apos;ve reviewed.
    </>,
    <>
      <strong className="text-foreground">Re-create your budgets.</strong>{" "}
      Monarch&apos;s budget categories don&apos;t auto-import. Use
      Finlynq&apos;s budget UI (or the <code>manage_budgets</code> MCP tool) to
      re-author your most-used categories.
    </>,
    <>
      <strong className="text-foreground">
        Re-create your auto-categorize rules.
      </strong>{" "}
      Same story here: re-author them via the rules UI at{" "}
      <code>/settings/rules</code> or via the <code>manage_rules</code> MCP tool.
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
      q: "Isn't Monarch obviously better? It has broader bank sync and household features Finlynq doesn't.",
      a: (
        <>
          Finlynq now has direct bank connections with auto-sync (plus native
          mobile apps), but Monarch&apos;s coverage is still broader across US
          institutions, and its household sharing has no Finlynq equivalent
          yet. If those are your top priorities, Monarch is
          the better default. Finlynq&apos;s audience is the people who
          specifically want open source, self-hosting, per-user encryption of
          names, payees, and notes, and a deeper MCP surface. Either way, when you
          connect a bank the login and credentials stay with a third-party
          aggregator, never Finlynq&apos;s servers, and manual import is always
          available.
        </>
      ),
    },
    {
      q: "Does Monarch Money have an MCP server?",
      a: (
        <>
          Yes. Monarch runs an official MCP connector for Claude, ChatGPT,
          and other clients. You sign in with OAuth, access is read-only by
          default, and you can approve write access when you connect. Monarch
          says it is available in the US and Canada only, and that accounts
          connected through Finicity are not available over MCP yet. Avoid the
          older community servers that ask for your Monarch email, password,
          and MFA secret: you no longer need them. Finlynq&apos;s MCP server is
          first-party too, with {MCP_TOOL_COUNTS.http} HTTP /{" "}
          {MCP_TOOL_COUNTS.stdio} stdio tools at v{MCP_SERVER_VERSION}, and it
          is open source and self-hostable.
        </>
      ),
    },
    {
      q: "Does Monarch Money have a public API?",
      a: (
        <>
          We found none in its help center. The official way to reach your
          data from another tool is Monarch&apos;s MCP connector. The community
          libraries that exist reverse-engineer the private API, so they want
          your real credentials and can break when Monarch changes something.
          Finlynq&apos;s full surface is
          available over REST with a Bearer API key, and mirrored over MCP.
        </>
      ),
    },
    {
      q: "Why would I trust an open-source PFM over a funded SaaS?",
      a: (
        <>
          That&apos;s the right question. Finlynq&apos;s answer: structural
          (AGPL means you can leave with all your code and data; encryption
          means the names, payees, and notes in the database can&apos;t be read
          without your password, though amounts and dates can;
          donation model means we can&apos;t be acquired and pivoted) rather
          than reputational. Monarch&apos;s answer is brand and capital. Pick
          the one whose argument you trust more.
        </>
      ),
    },
    {
      q: "Does Finlynq have couples / household support?",
      a: (
        <>
          Not yet. It&apos;s a tracked design item. The envelope-encryption
          model assumed a single user, so adding shared accounts is a real
          cryptographic design problem, not a quick toggle. If household is a
          hard requirement, Monarch is ahead until Finlynq ships it.
        </>
      ),
    },
    {
      q: "How does the AI experience compare?",
      a: (
        <>
          Monarch has the better in-app assistant: Goldi is ready to use, while
          Finlynq&apos;s own chat is an early version behind Dev Mode, and it
          doesn&apos;t use an AI model yet. Both have an MCP server for outside
          assistants such as Claude and ChatGPT. The differences there:
          Finlynq&apos;s server is open source, runs on your own hardware if you
          want it to, and accepts an API key or stdio as well as OAuth.
          Monarch&apos;s is hosted by Monarch and signs in with OAuth.
        </>
      ),
    },
    {
      q: "Can I run both?",
      a: (
        <>
          Yes. Keep Monarch for its broader bank sync and
          household features, and run Finlynq alongside it for per-user
          encryption. Export from Monarch to CSV, then import into Finlynq for the data
          you want under your own control.
        </>
      ),
    },
  ],
  sources: [
    {
      label: "Monarch Money homepage",
      href: "https://www.monarch.com/",
      note: "fetched 2026-12-31",
    },
    {
      label: "Monarch pricing",
      href: "https://www.monarch.com/pricing",
      note: "Core $14.99/mo or $99.99/yr, Plus $199.99/yr, fetched 2026-12-31",
    },
    {
      label: "Monarch help: International Accounts and Currency",
      href: "https://help.monarch.com/hc/en-us/articles/360048393552-International-Accounts-and-Currency",
      note: "no currency conversion, fetched 2026-12-31",
    },
    {
      label: "Monarch help: Investments in Monarch",
      href: "https://help.monarch.com/hc/en-us/articles/41855507661076-Investments-in-Monarch",
      note: "supported securities, Plus features, fetched 2026-12-31",
    },
    {
      label: "Monarch help: About Goldi, Monarch's AI Assistant",
      href: "https://help.monarch.com/hc/en-us/articles/16116906962452-About-Goldi-Monarch-s-AI-Assistant",
      note: "in-app assistant, fetched 2026-12-31",
    },
    {
      label: "Monarch: Series B announcement",
      href: "https://www.monarch.com/blog/series-b",
      note: "$75M, fetched 2026-12-31",
    },
    {
      label: "Monarch help: Monarch MCP Connector",
      href: "https://help.monarch.com/hc/en-us/articles/50207234679956-Monarch-MCP-Connector",
      note: "official connector, OAuth, US and Canada, fetched 2026-12-31",
    },
    {
      label: "Finlynq on GitHub",
      href: "https://github.com/finlynq/finlynq",
      note: "AGPL v3 source",
    },
    {
      label: "Finlynq MCP guide",
      href: "/mcp-guide",
      note: "current tool counts + connect-to-Claude instructions",
    },
  ],
  lastUpdated: "2026-12-31",
};

export default function VsMonarchPage() {
  return <VsPage content={content} />;
}
