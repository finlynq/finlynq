"use client";

/**
 * How to connect Claude (web, desktop, phone). On finlynq.com you pick Finlynq
 * from Claude's own connector list; any other server is added by its URL, and
 * that way stays available as the fallback on finlynq.com too. Button names
 * follow claude.com/docs/connectors (checked 2026-12-30).
 */

import type { ReactNode } from "react";
import { CLAUDE_CONNECTORS_URL } from "@/lib/mcp/claude-directory";
import { CopyButton } from "./copy-button";

function Step({ n, title, children }: { n: number; title: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary mt-0.5">
        {n}
      </span>
      <div className="flex-1 min-w-0">
        <p className="font-medium mb-1">{title}</p>
        <div className="text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

const connectorsLink = (
  <a
    href={CLAUDE_CONNECTORS_URL}
    target="_blank"
    rel="noopener noreferrer"
    className="font-medium text-foreground underline underline-offset-2"
  >
    claude.ai/customize/connectors
  </a>
);

function OpenConnectors() {
  return (
    <Step n={1} title="Open Claude's connectors">
      Go to {connectorsLink}, or choose <strong>Customize → Connectors</strong> in the Claude app. If the
      sidebar shows <strong>Plugins</strong> instead, open that.
    </Step>
  );
}

function Details({ mcpUrl }: { mcpUrl: string }) {
  return (
    <div className="mt-2 rounded-lg border border-border bg-muted/40 divide-y divide-border/50 text-xs overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-2">
        <span className="w-28 shrink-0">Name</span>
        <code className="text-foreground font-mono">Finlynq</code>
      </div>
      <div className="relative flex items-center gap-3 px-3 py-2 pe-10">
        <span className="w-28 shrink-0">Server URL</span>
        <code className="flex-1 min-w-0 text-foreground font-mono break-all">{mcpUrl}</code>
        <CopyButton text={mcpUrl} />
      </div>
      <div className="flex items-center gap-3 px-3 py-2">
        <span className="w-28 shrink-0">Sign-in</span>
        <span>Keep what Claude detects; OAuth handles it</span>
      </div>
    </div>
  );
}

const approve = (
  <>
    Finlynq opens an authorization page. Log in if prompted, then click <strong>Allow</strong> to grant
    access.
  </>
);

/** The numbered steps, as `<li>`s for the guide's list. */
export function ClaudeWebSteps({ mcpUrl, inClaudeList }: { mcpUrl: string; inClaudeList: boolean }) {
  if (!inClaudeList) {
    return (
      <>
        <OpenConnectors />
        <Step n={2} title="Choose Add, then Add custom connector">
          The Finlynq entry in Claude&apos;s list connects to finlynq.com, so your own server is added by its
          URL. Claude has to be able to reach it from the internet over HTTPS.
        </Step>
        <Step n={3} title="Fill in the connector details">
          <Details mcpUrl={mcpUrl} />
        </Step>
        <Step n={4} title={<>Click <strong>Add</strong>, then <strong>Connect</strong></>}>{approve}</Step>
      </>
    );
  }
  return (
    <>
      <OpenConnectors />
      <Step n={2} title="Search for Finlynq and open it">
        Finlynq is in Claude&apos;s connector list, so there is no URL to paste.
        <details className="mt-2">
          <summary className="cursor-pointer text-xs underline underline-offset-2 hover:text-foreground">
            Can&apos;t find it in the list?
          </summary>
          <p className="mt-2 text-xs">
            On the same page choose <strong>Add</strong>, then <strong>Add custom connector</strong>, and
            enter:
          </p>
          <Details mcpUrl={mcpUrl} />
        </details>
      </Step>
      <Step n={3} title={<>Click <strong>Connect to Claude</strong> (or <strong>Add</strong>)</>}>
        {approve} On a Claude Team or Enterprise plan, an owner adds Finlynq for the organization first.
      </Step>
    </>
  );
}
