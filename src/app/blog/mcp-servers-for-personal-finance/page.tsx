import Link from "next/link";
import type { Metadata } from "next";
import { AnalyticsConsent } from "@/components/analytics-consent";
import {
  JsonLd,
  articleSchema,
  breadcrumbSchema,
  faqSchema,
} from "@/components/seo/json-ld";
import { MCP_TOOL_COUNTS } from "@/lib/mcp/tool-counts";

const SLUG = "mcp-servers-for-personal-finance";
const PUBLISHED = "2026-07-29";
/** Bump only after re-reading every maker's page linked in the tables. */
const FACT_CHECKED = "2026-12-31";
const TITLE = "MCP servers for personal finance: which apps have one (2026)";

export const metadata: Metadata = {
  title: TITLE,
  description:
    "Monarch, YNAB, Copilot Money, Tiller, Era, Finlynq and more: which personal finance apps have their own MCP server, what it can change, and how you sign in.",
  alternates: { canonical: `/blog/${SLUG}` },
  openGraph: {
    title: TITLE,
    description:
      "A field guide to MCP in personal finance: first-party servers, community wrappers, read and write access, and the sign-in behind each one.",
    type: "article",
    url: `/blog/${SLUG}`,
    siteName: "Finlynq",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description:
      "Which personal finance apps actually have an MCP server in 2026, and what each one asks you to hand over.",
  },
};

type FirstPartyRow = {
  app: string;
  access: string;
  signIn: string;
  notes: string;
  /** Set only when the maker publishes the source under this licence. */
  license?: string;
  /** The maker's own page every cell in the row was checked against. */
  source: string;
};

/** Apps whose own maker runs or ships an MCP server, in alphabetical order. */
const FIRST_PARTY: FirstPartyRow[] = [
  {
    app: "CentsCheck",
    access: "Read and write",
    signIn: "OAuth, or a manual token for clients without it",
    notes:
      "Included in every plan, with fair-use limits. Signing in from Claude or Grok needs a Google or Apple CentsCheck account.",
    source: "https://centscheck.com/support/ai-link",
  },
  {
    app: "Copilot Money",
    access: "Read-only",
    signIn: "OAuth",
    notes: "Supports Claude, ChatGPT, Cursor, and Codex CLI.",
    source:
      "https://help.copilot.money/en/articles/14758080-connecting-to-ai-tools",
  },
  {
    app: "Era",
    access: "Read and write",
    signIn: "OAuth 2.1 with scopes, or an API key for developer tools",
    notes:
      "27 tools in Claude's directory. Asking to move money between your own accounts is in private beta.",
    source: "https://era.app/context/mcp-server/",
  },
  {
    app: "Finlynq",
    access: "Read and write, or read-only by scope",
    signIn: "OAuth 2.1 with dynamic client registration, API key, or stdio",
    notes: `${MCP_TOOL_COUNTS.http} HTTP / ${MCP_TOOL_COUNTS.stdio} stdio tools. Self-host or use the hosted version.`,
    license: "AGPL v3",
    source: "https://github.com/finlynq/finlynq",
  },
  {
    app: "Ghostfolio",
    access:
      "Read; importing activities and updating cash balances if you allow it",
    signIn: "OAuth 2.1 or an access token",
    notes:
      "A portfolio tracker, not a budgeting app. The server is marked experimental and is off by default when you self-host.",
    license: "AGPL v3",
    source:
      "https://github.com/ghostfolio/ghostfolio#model-context-protocol-experimental",
  },
  {
    app: "Monarch Money",
    access: "Read-only by default; write if you approve it",
    signIn: "OAuth",
    notes:
      "US and Canada only. Accounts connected through Finicity are not available over MCP yet.",
    source:
      "https://help.monarch.com/hc/en-us/articles/50207234679956-Monarch-MCP-Connector",
  },
  {
    app: "MyFinance MCP",
    access: "Read and write",
    signIn: "OAuth with PKCE, using Google or an emailed code",
    notes:
      "Has no app of its own: your AI chat is the interface. Hosted free while in beta, or self-host.",
    license: "MIT",
    source: "https://myfinance-mcp.com/",
  },
  {
    app: "Olbi",
    access: "Read and write",
    signIn: "OAuth",
    notes: "42 tools. No bank link: you log by chat or import a statement.",
    source: "https://olbi.app/connect-any-assistant",
  },
  {
    app: "PocketSmith",
    access: "Read and write, or a separate read-only server",
    signIn: "OAuth",
    notes: "66 tools with full access.",
    source: "https://developers.pocketsmith.com/docs/pocketsmith-mcp-server",
  },
  {
    app: "Smart Money (Budget Tracker)",
    access: "Read and write",
    signIn: "Browser sign-in with Google or email, then you allow access",
    notes: "No bank link. Needs an active subscription or free trial.",
    source: "https://smart-money.ink/claude",
  },
  {
    app: "Sure",
    access: "Read and write, in one combined scope",
    signIn: "OAuth with dynamic client registration, or a static token",
    notes: "The community fork of Maybe Finance. Self-hosted.",
    license: "AGPL v3",
    source:
      "https://github.com/we-promise/sure/blob/main/docs/hosting/mcp.md",
  },
  {
    app: "Tiller",
    access:
      "Edits transactions and categories; reads balances, holdings, and budgets",
    signIn: "Browser sign-in with your Tiller account",
    notes:
      "Works only with Google Sheets that use Direct Fills. Tiller calls it experimental.",
    source:
      "https://help.tiller.com/en/articles/14999828-connecting-ai-tools-to-tiller-via-mcp",
  },
  {
    app: "Wallet by BudgetBakers",
    access:
      "Read-only by default; create, update, and delete are opt-in per data type",
    signIn: "OAuth 2.0 or an access token",
    notes: "20 tools. Up to 300 requests per hour.",
    source: "https://budgetbakers.com/en/products/wallet/integrations/mcp/",
  },
  {
    app: "Waypoint Budget",
    access: "Read-only",
    signIn: "Browser sign-in, then you approve it",
    notes: "Works with Claude and ChatGPT, on the paid Plus and Pro plans.",
    source: "https://waypointbudget.com/mcp-budgeting-app",
  },
  {
    app: "YNAB",
    access: "Read-only, or read and write: you choose when you connect",
    signIn: "OAuth 2.0",
    notes: "Supports Claude, ChatGPT, and Gemini.",
    source: "https://support.ynab.com/en_us/mcp-S1wvNaXAMe",
  },
];

const OPEN_SOURCE = FIRST_PARTY.filter((row) => row.license);

type CommunityRow = {
  app: string;
  status: string;
  api: string;
  connects: string;
};

/** Apps with no MCP server of their own, reached through community projects. */
const COMMUNITY_ONLY: CommunityRow[] = [
  {
    app: "Actual Budget",
    status: "No. Requests for a built-in server were closed.",
    api: "Yes, via its sync-server API",
    connects: "Community MCP servers against your self-hosted instance",
  },
  {
    app: "Firefly III",
    status: "No. A proposal to add one was closed as not planned in June 2026.",
    api: "Yes, official REST API",
    connects: "Community MCP wrappers using a personal access token",
  },
];

const listNames = (rows: { app: string }[]) =>
  new Intl.ListFormat("en").format(rows.map((row) => row.app));

const FAQ = [
  {
    q: "Does Monarch Money have an MCP server?",
    a: "Yes. Monarch runs an official MCP connector with OAuth sign-in. It is read-only by default, and you can approve write access when you connect. It is available in the US and Canada only, and accounts connected through Finicity are not available over MCP yet.",
  },
  {
    q: "Does YNAB have an MCP server?",
    a: "Yes. YNAB runs an official MCP server for Claude, ChatGPT, and Gemini. You sign in with OAuth and choose read-only or read and write access when you connect.",
  },
  {
    q: "Does Copilot Money have an MCP server?",
    a: "Yes. Copilot Money has an official MCP connector with OAuth sign-in. It is read-only: an assistant can view your accounts, transactions, and budgets but cannot change anything.",
  },
  {
    q: "Does Actual Budget have an MCP server?",
    a: "Not first-party. Several community MCP servers connect to a self-hosted Actual instance through its API. They work, but they are third-party projects and not integrated into the app.",
  },
  {
    q: "Does Firefly III have an MCP server?",
    a: "Not first-party. A proposal to add a built-in MCP endpoint was closed as not planned in June 2026. Community wrappers built on Firefly's REST API fill the gap.",
  },
  {
    q: "Which personal finance apps have a first-party MCP server?",
    a: `We confirmed ${FIRST_PARTY.length} on their makers' own pages on ${FACT_CHECKED}: ${listNames(FIRST_PARTY)}. There may be others.`,
  },
  {
    q: "Which of those are open source?",
    a: `${OPEN_SOURCE.length} of the ${FIRST_PARTY.length}: ${listNames(OPEN_SOURCE)}. Ghostfolio tracks investments only, and MyFinance MCP has no app beside the AI chat.`,
  },
];

export default function McpServersForPersonalFinancePage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AnalyticsConsent />
      <JsonLd
        data={articleSchema({
          title: TITLE,
          description:
            "Which personal finance apps have an MCP server in 2026, which are first-party, and what each one asks you to hand over.",
          path: `/blog/${SLUG}`,
          datePublished: PUBLISHED,
          dateModified: FACT_CHECKED,
        })}
      />
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Blog", path: "/blog" },
          { name: TITLE, path: `/blog/${SLUG}` },
        ])}
      />
      <JsonLd data={faqSchema(FAQ)} />
      <div className="mx-auto max-w-3xl px-6 py-16">
        <header className="mb-12 border-b border-border pb-8">
          <Link
            href="/blog"
            className="text-xs font-mono uppercase tracking-wider text-muted-foreground hover:text-foreground"
          >
            ← Finlynq blog
          </Link>
          <h1 className="mt-4 text-4xl font-bold tracking-tight">
            MCP servers for personal finance: which apps have one
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            The 2026 landscape, from someone who ships one · Published{" "}
            {PUBLISHED} · Updated {FACT_CHECKED}
          </p>
        </header>

        <article className="prose prose-invert max-w-none space-y-6 text-[15px] leading-relaxed">
          <p className="text-base">
            If you have ever wanted to ask Claude {`"`}how much did I spend on
            groceries last month{`"`} and get an answer from your actual data,
            you were asking for an{" "}
            <Link href="/glossary/mcp-server">MCP server</Link>: a standard way
            for AI assistants to call tools against an app on your behalf.
            Personal finance is one of the most requested MCP use cases, and
            also the one where the details matter most, because the thing on
            the other end of the connection is your money. Here is where
            personal finance apps actually stand at the end of 2026.
          </p>

          <p>
            This changed quickly. When we first published this post in July,
            we counted two apps with their own server, Era and Finlynq. That
            count is out of date: we can now confirm {FIRST_PARTY.length},
            including Monarch and YNAB.
          </p>

          <h2 className="text-xl font-semibold mt-12 mb-3">
            Apps with their own MCP server
          </h2>

          <div className="not-prose overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-border text-start">
                  <th className="py-2 pe-4 font-semibold">App</th>
                  <th className="py-2 pe-4 font-semibold">What AI can do</th>
                  <th className="py-2 pe-4 font-semibold">How you sign in</th>
                  <th className="py-2 font-semibold">Good to know</th>
                </tr>
              </thead>
              <tbody>
                {FIRST_PARTY.map((row) => (
                  <tr key={row.app} className="border-b border-border/60 align-top">
                    <td className="py-2.5 pe-4 font-medium">
                      <a
                        href={row.source}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-primary"
                      >
                        {row.app}
                      </a>
                    </td>
                    <td className="py-2.5 pe-4">{row.access}</td>
                    <td className="py-2.5 pe-4">{row.signIn}</td>
                    <td className="py-2.5">
                      {row.license ? `Open source (${row.license}). ` : ""}
                      {row.notes}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-sm text-muted-foreground">
            In alphabetical order. Each name links to the maker&apos;s own
            page, which is where the details come from. We have not tested
            every server, and there may be others we have missed.
          </p>

          <h2 className="text-xl font-semibold mt-12 mb-3">
            Apps that rely on community servers
          </h2>

          <div className="not-prose overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-border text-start">
                  <th className="py-2 pe-4 font-semibold">App</th>
                  <th className="py-2 pe-4 font-semibold">First-party MCP?</th>
                  <th className="py-2 pe-4 font-semibold">Official API?</th>
                  <th className="py-2 font-semibold">How AI connects</th>
                </tr>
              </thead>
              <tbody>
                {COMMUNITY_ONLY.map((row) => (
                  <tr key={row.app} className="border-b border-border/60 align-top">
                    <td className="py-2.5 pe-4 font-medium whitespace-nowrap">
                      {row.app}
                    </td>
                    <td className="py-2.5 pe-4">{row.status}</td>
                    <td className="py-2.5 pe-4">{row.api}</td>
                    <td className="py-2.5">{row.connects}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p>
            The pattern: a first-party server is now common, so the useful
            questions are what it can change, how you sign in, and who can see
            the data behind it. Of the {FIRST_PARTY.length} above,{" "}
            {OPEN_SOURCE.length} are open source: {listNames(OPEN_SOURCE)}.
          </p>

          <h2 className="text-xl font-semibold mt-12 mb-3">
            Why first-party vs community matters
          </h2>

          <p>
            A community MCP server is not a bad thing. Some are genuinely well
            built, and for apps without a server of their own, they are the
            only option. But the distinction matters in three concrete ways:
          </p>

          <ul className="list-disc ps-6 space-y-1.5">
            <li>
              <strong>What you hand over.</strong> The best case is a scoped
              OAuth grant or a revocable API token. The worst case is your
              real email, password, and TOTP secret pasted into a config file,
              which is what unofficial Monarch servers ask for. Monarch&apos;s
              own connector uses OAuth, so there is no reason to do that now.
            </li>
            <li>
              <strong>Who fixes it when it breaks.</strong> A wrapper on a
              reverse-engineered API can stop working any day, and the vendor
              owes it nothing. A first-party server ships and versions with
              the app.
            </li>
            <li>
              <strong>What the tools can see.</strong> With a closed-source
              server (first-party or not) you cannot audit what gets read and
              sent to the model. With an open-source first-party server, the
              tool implementations are in the same repo as the app.
            </li>
          </ul>

          <h2 className="text-xl font-semibold mt-12 mb-3">
            A quick checklist before you connect any AI to your finances
          </h2>

          <ul className="list-disc ps-6 space-y-1.5">
            <li>
              Prefer OAuth or a revocable token. Never paste your banking or
              app password into an MCP config if there is any alternative.
            </li>
            <li>
              Start read-only if the server supports it, and grant write
              scopes only once you trust the setup. Monarch and Wallet start
              that way, and YNAB, PocketSmith, and Finlynq let you choose it.
            </li>
            <li>
              Check whether destructive operations require confirmation.
              (Finlynq&apos;s delete and bulk tools use a two-step
              preview-then-confirm token, so a misfired prompt cannot wipe
              anything in one shot.)
            </li>
            <li>
              Ask where the data lives and who holds the keys. An MCP server
              is only as private as the database behind it.
            </li>
          </ul>

          <h2 className="text-xl font-semibold mt-12 mb-3">
            Where Finlynq fits
          </h2>

          <p>
            Finlynq is one of the open-source entries in that table: AGPL v3,
            self-hostable, with a first-party MCP server exposing{" "}
            {MCP_TOOL_COUNTS.http} HTTP tools (and {MCP_TOOL_COUNTS.stdio} over
            stdio) across accounts, transactions, budgets, portfolios, goals,
            loans, subscriptions, and reconciliation. Auth is OAuth 2.1 with
            dynamic client registration, per-user envelope encryption means
            the operator cannot read your data, and the whole surface is
            auditable on GitHub. The{" "}
            <Link href="/mcp-guide">MCP guide</Link> walks through connecting
            Claude, ChatGPT, Cursor, or any other MCP client in a couple of
            minutes, and the <Link href="/try-demo?next=/dashboard">live demo</Link>{" "}
            lets you try the whole thing without signing up.
          </p>

          <h2 className="text-xl font-semibold mt-12 mb-3">FAQ</h2>

          <div className="not-prose space-y-3">
            {FAQ.map((item) => (
              <details
                key={item.q}
                className="group rounded-xl border border-border bg-card"
              >
                <summary className="cursor-pointer px-4 py-3 font-medium">
                  {item.q}
                </summary>
                <p className="px-4 pb-4 text-sm text-muted-foreground">
                  {item.a}
                </p>
              </details>
            ))}
          </div>

          <p className="text-sm text-muted-foreground mt-10">
            Fact-checked {FACT_CHECKED}, after{" "}
            <a
              href="https://github.com/finlynq/finlynq/discussions/546"
              target="_blank"
              rel="noreferrer"
            >
              a reader&apos;s correction
            </a>
            . Competitor details come from each project&apos;s public repos and
            docs; corrections welcome via{" "}
            <a
              href="https://github.com/finlynq/finlynq/discussions"
              target="_blank"
              rel="noreferrer"
            >
              GitHub Discussions
            </a>
            . For deeper one-on-one comparisons, see{" "}
            <Link href="/vs">Finlynq vs everyone</Link>.
          </p>
        </article>
      </div>
    </div>
  );
}
