/** Building blocks of the connection guide (mcp-guide.tsx, claude-web-steps.tsx). */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { CopyButton } from "./copy-button";

/** Rich-text tags of `site.guide.*`: bold, code, and the larger code used in questions. */
export const guideTags = {
  b: (chunks: ReactNode) => <strong className="font-semibold text-foreground/90">{chunks}</strong>,
  c: (chunks: ReactNode) => (
    <code dir="ltr" className="bg-muted px-1 py-0.5 rounded text-xs">{chunks}</code>
  ),
  q: (chunks: ReactNode) => (
    <code dir="ltr" className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{chunks}</code>
  ),
};

export function Step({ n, title, children }: { n: number; title: ReactNode; children: ReactNode }) {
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

/** The closing "you're connected" step. */
export function Connected({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-[11px] font-bold text-emerald-500 mt-0.5">
        ✓
      </span>
      <div>
        <p className="font-medium mb-1 text-emerald-500">{title}</p>
        <div className="text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

/** The blue box that opens a client's instructions. */
export function Callout({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-indigo-500/25 bg-indigo-500/8 p-4">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15">
        <Icon className="h-4 w-4 text-indigo-400" />
      </div>
      <div>
        <p className="font-semibold text-foreground mb-0.5">{title}</p>
        <p className="text-xs text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

/** The amber remark that closes a client's instructions. */
export function Note({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-amber-500/5 border border-amber-500/20 p-3">
      <Icon className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
      <p className="text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

/** Copyable config, command or address. Always left to right. */
export function ConfigBlock({ text }: { text: string }) {
  return (
    <div className="relative">
      <pre dir="ltr" className="text-xs bg-muted rounded-lg p-4 overflow-x-auto text-muted-foreground leading-relaxed pe-10">
        {text}
      </pre>
      <CopyButton text={text} />
    </div>
  );
}

export function FieldList({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2 rounded-lg border border-border bg-muted/40 divide-y divide-border/50 text-xs overflow-hidden">
      {children}
    </div>
  );
}

/** One field to fill in: a value to type (`code`, optionally copyable) or a remark. */
export function Field({
  label,
  code,
  copy = false,
  children,
}: {
  label: string;
  code?: string;
  copy?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`relative flex items-center gap-3 px-3 py-2 ${copy ? "pe-10" : ""}`}>
      <span className="w-28 shrink-0">{label}</span>
      {code ? (
        <code dir="ltr" className="flex-1 min-w-0 text-foreground font-mono break-all rtl:text-end">{code}</code>
      ) : (
        <span>{children}</span>
      )}
      {copy && code && <CopyButton text={code} />}
    </div>
  );
}

/** One troubleshooting item. */
export function Faq({ q, children }: { q: ReactNode; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none px-5 py-4 text-sm font-medium text-foreground hover:bg-muted/30 transition-colors flex items-center justify-between gap-3">
        <span>{q}</span>
        <span className="text-muted-foreground text-xs group-open:rotate-180 transition-transform">▾</span>
      </summary>
      <div className="px-5 pb-4 text-sm text-muted-foreground leading-relaxed space-y-2">{children}</div>
    </details>
  );
}
