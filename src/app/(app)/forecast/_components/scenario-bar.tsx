"use client";

/**
 * Scenario bar: pick a scenario, save / save as (copy or variant), rename,
 * detach, delete, history (with "put this version back"), freeze a snapshot,
 * manage snapshots. What to compare with is picked in the comparison section
 * (CompareSelect), next to where the comparison shows.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ScenarioConfig } from "@/lib/forecast/config";
import type { ForecastResult } from "@/lib/forecast/types";
import type { Revision, useForecastScenarios } from "./use-forecast-scenarios";
import { Bot, Camera, ChevronDown, History, Save } from "lucide-react";
import { intlTag } from "@/lib/i18n/format-locale";

type Hook = ReturnType<typeof useForecastScenarios>;

type TreeScenario = { id: number; name: string; kind: string; parent: { type: string; id?: number } | null; unreadable?: boolean };

/**
 * Saved scenarios in tree order, each with its depth: variants of the built-in
 * Baseline at depth 1 (under it), standalone scenarios at depth 0, and every
 * variant right under its parent one level deeper. A variant whose parent
 * can't be found (deleted or unreadable) is listed at the end at depth 1.
 */
export function scenarioTree<T extends TreeScenario>(scenarios: T[]): Array<{ scenario: T; depth: number }> {
  const readable = scenarios.filter((s) => !s.unreadable);
  const ids = new Set(readable.map((s) => s.id));
  const childrenOf = new Map<number, T[]>();
  const baselineKids: T[] = [];
  const roots: T[] = [];
  const orphans: T[] = [];
  for (const s of readable) {
    const p = s.parent;
    if (!p) roots.push(s);
    else if (p.type === "builtin") baselineKids.push(s);
    else if (p.id != null && ids.has(p.id)) childrenOf.set(p.id, [...(childrenOf.get(p.id) ?? []), s]);
    else orphans.push(s);
  }
  const out: Array<{ scenario: T; depth: number }> = [];
  const seen = new Set<number>();
  const walk = (s: T, depth: number) => {
    if (seen.has(s.id)) return; // a loop can't be saved, but never recurse forever
    seen.add(s.id);
    out.push({ scenario: s, depth });
    for (const c of childrenOf.get(s.id) ?? []) walk(c, depth + 1);
  };
  for (const s of baselineKids) walk(s, 1);
  for (const s of roots) walk(s, 0);
  for (const s of orphans) walk(s, 1);
  for (const s of readable) if (!seen.has(s.id)) walk(s, 1);
  return out;
}

/** A list entry indented by its depth, with ↳ for a variant. */
function TreeLabel({ name, depth, prefix = "" }: { name: string; depth: number; prefix?: string }) {
  return (
    <span className="truncate" style={{ paddingInlineStart: Math.max(0, depth - 1) * 14 }}>
      {depth > 0 && <span className="me-1 text-muted-foreground">↳</span>}
      {prefix}<bdi>{name}</bdi>
    </span>
  );
}

export function ScenarioBar({
  hook,
  working,
  dirty,
  result,
  onOpened,
  compareWith,
  onCompareWith,
  trailing,
}: {
  hook: Hook;
  working: ScenarioConfig;
  dirty: boolean;
  result: ForecastResult;
  onOpened: (config: ScenarioConfig) => void;
  compareWith: string;
  onCompareWith: (v: string) => void;
  /** Page controls shown at the end of the same row (horizon, money, refresh). */
  trailing?: React.ReactNode;
}) {
  const t = useTranslations("forecast.scenarioBar");
  const { open, scenarios, snapshots } = hook;
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [nameDialog, setNameDialog] = useState<null | "saveAs" | "rename" | "freeze">(null);
  const [nameValue, setNameValue] = useState("");
  const [asVariant, setAsVariant] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);

  if (!open) return null;
  const isSaved = open.id !== "builtin";
  // The built-in Baseline's name shows in the UI language; saved scenarios keep their own names.
  const openName = isSaved ? open.name : t("baseline");
  const nameOf = (id: number) => scenarios.find((s) => s.id === id)?.name ?? `#${id}`;
  const report = (r: { ok?: true; error?: string }, okText: string) =>
    setMessage(r.error ? { tone: "error", text: r.error } : { tone: "ok", text: okText });

  const doOpen = async (v: string) => {
    const id = v === "builtin" ? "builtin" : Number(v);
    const r = await hook.openScenario(id);
    if ("error" in r) setMessage({ tone: "error", text: r.error });
    else {
      onOpened(r.config);
      setMessage(null);
    }
  };

  const pick = (v: string | null) => {
    if (!v) return;
    if (dirty) setPendingSwitch(v);
    else void doOpen(v);
  };

  const submitName = async () => {
    const name = nameValue.trim();
    if (!name) return;
    if (nameDialog === "saveAs") report(await hook.saveAs(name, working, asVariant), t("savedAs", { name }));
    if (nameDialog === "rename") report(await hook.rename(name), t("renamed"));
    if (nameDialog === "freeze") report(await hook.freeze(name, result, working), t("froze", { name }));
    setNameDialog(null);
  };

  const variantNote =
    isSaved && open.kind === "variant" && open.parent
      ? t("basedOn", { name: open.parent.type === "builtin" ? t("baseline") : nameOf(open.parent.id) })
      : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={isSaved ? String(open.id) : "builtin"}
          onValueChange={pick}
          items={{ builtin: t("baselineBuiltIn"), ...Object.fromEntries(scenarios.map((s) => [String(s.id), s.name])) }}
        >
          <SelectTrigger className="h-8 w-64 text-xs" aria-label={t("scenario")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="builtin">{t("baselineBuiltIn")}</SelectItem>
            {scenarioTree(scenarios).map(({ scenario: s, depth }) => (
              <SelectItem key={s.id} value={String(s.id)}><TreeLabel name={s.name} depth={depth} /></SelectItem>
            ))}
          </SelectContent>
        </Select>
        {dirty && <span className="text-xs text-amber-700 dark:text-amber-300">{t("unsaved")}</span>}
        {isSaved && open.updatedBy === "assistant" && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Bot className="h-3.5 w-3.5" /> {t("lastChangedByAssistant")}</span>
        )}
        <Button size="sm" className="h-8" disabled={!isSaved || !dirty || hook.busy} onClick={async () => report(await hook.save(working), t("saved"))}>
          <Save className="h-3.5 w-3.5 me-1" /> {t("save")}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => { setNameValue(""); setAsVariant(true); setNameDialog("saveAs"); }}>
          {t("saveAs")}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => { setNameValue(""); setNameDialog("freeze"); }}>
          <Camera className="h-3.5 w-3.5 me-1" /> {t("freeze")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="ghost" className="h-8">{t("more")} <ChevronDown className="h-3.5 w-3.5 ms-1" /></Button>} />
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={!isSaved} onClick={() => { setNameValue(open.name); setNameDialog("rename"); }}>{t("rename")}</DropdownMenuItem>
              <DropdownMenuItem disabled={!isSaved} onClick={async () => { setRevisions(await hook.loadRevisions()); setHistoryOpen(true); }}>
                <History className="h-3.5 w-3.5 me-1.5" /> {t("history")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!isSaved || open.kind !== "variant"} onClick={async () => report(await hook.detach(working), t("detached"))}>
                {t("detach")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setSnapshotsOpen(true)}>{t("manageSnapshots", { count: snapshots.length })}</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={!isSaved} className="text-destructive" onClick={() => setConfirmDelete(true)}>{t("deleteScenario")}</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {trailing && <div className="ms-auto flex max-w-full flex-wrap items-center gap-2">{trailing}</div>}
      </div>
      {variantNote && <p className="text-xs text-muted-foreground">{variantNote}</p>}
      {message && (
        <p className={`text-sm ${message.tone === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-300"}`}>{message.text}</p>
      )}

      <Dialog open={nameDialog != null} onOpenChange={(o) => { if (!o) setNameDialog(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{nameDialog === "saveAs" ? t("saveAsTitle") : nameDialog === "rename" ? t("renameTitle") : t("freezeTitle")}</DialogTitle>
            {nameDialog === "freeze" && (
              <DialogDescription>{t("freezeDescription")}</DialogDescription>
            )}
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="sb-name">{t("name")}</Label>
              <Input id="sb-name" autoFocus value={nameValue} onChange={(e) => setNameValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void submitName(); }} />
            </div>
            {nameDialog === "saveAs" && (
              <div className="space-y-1.5 text-sm">
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={asVariant} onChange={() => setAsVariant(true)} />
                  <span>{t.rich("variantOf", { name: openName, b: (c) => <span className="font-medium">{c}</span> })}</span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" className="mt-1" checked={!asVariant} onChange={() => setAsVariant(false)} />
                  <span>{t.rich("fullCopy", { b: (c) => <span className="font-medium">{c}</span> })}</span>
                </label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNameDialog(null)}>{t("cancel")}</Button>
            <Button onClick={submitName} disabled={!nameValue.trim() || hook.busy}>{nameDialog === "freeze" ? t("freeze") : t("save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{t("historyOf", { name: openName })}</DialogTitle></DialogHeader>
          <ol className="space-y-1.5 max-h-80 overflow-y-auto">
            {revisions.map((r) => (
              <li key={r.version} className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{r.updatedBy === "assistant" ? t("versionByAssistant", { version: r.version }) : t("version", { version: r.version })}</p>
                  <p className="text-xs text-muted-foreground">{r.summary ?? t("savedSummary")} · {new Date(r.createdAt).toLocaleString(intlTag(null))}</p>
                </div>
                {isSaved && r.version !== open.version && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={async () => {
                    const res = await hook.revert(r.version);
                    if ("config" in res && res.config) onOpened(res.config);
                    report(res, t("putVersionBack", { version: r.version }));
                    setHistoryOpen(false);
                  }}>{t("putBack")}</Button>
                )}
              </li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>

      <Dialog open={snapshotsOpen} onOpenChange={setSnapshotsOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{t("snapshots")}</DialogTitle><DialogDescription>{t("snapshotsDescription")}</DialogDescription></DialogHeader>
          {snapshots.length === 0 ? <p className="text-sm text-muted-foreground">{t("noSnapshots")}</p> : (
            <ol className="space-y-1.5 max-h-80 overflow-y-auto">
              {snapshots.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{s.unreadable ? t("unreadable") : <bdi>{s.name}</bdi>}</p>
                    <p className="text-xs text-muted-foreground">{t("dataOf", { date: new Date(s.inputsAsOf).toLocaleDateString(intlTag(null)) })}{s.months ? t("monthsSuffix", { count: s.months }) : ""}{s.currency ? ` · ${s.currency}` : ""}</p>
                  </div>
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={async () => {
                    const r = await hook.deleteSnapshot(s.id);
                    if (compareWith === `snapshot:${s.id}`) onCompareWith("");
                    report(r, t("snapshotDeleted"));
                  }}>{t("delete")}</Button>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("deleteTitle", { name: openName })}
        description={t("deleteDescription")}
        confirmLabel={t("delete")}
        onConfirm={async () => {
          report(await hook.remove(), t("scenarioDeleted"));
          setConfirmDelete(false);
          const r = await hook.openScenario("builtin");
          if ("config" in r) onOpened(r.config);
        }}
      />
      <ConfirmDialog
        open={pendingSwitch != null}
        onOpenChange={(o) => { if (!o) setPendingSwitch(null); }}
        title={t("discardTitle")}
        description={t("discardDescription")}
        confirmLabel={t("discardConfirm")}
        onConfirm={async () => {
          const v = pendingSwitch;
          setPendingSwitch(null);
          if (v) await doOpen(v);
        }}
      />
    </div>
  );
}

/** What to compare this forecast with: a saved scenario, the Baseline, a frozen snapshot, or the state before a preset. */
export function CompareSelect({
  hook,
  value,
  onChange,
  extra,
}: {
  hook: Hook;
  value: string;
  onChange: (v: string) => void;
  /** e.g. "This scenario before the debt plan", after a preset. */
  extra?: { value: string; label: string } | null;
}) {
  const t = useTranslations("forecast.scenarioBar");
  const { open, scenarios, snapshots } = hook;
  const isSaved = !!open && open.id !== "builtin";
  return (
    <Select
      value={value || "none"}
      onValueChange={(v) => onChange(!v || v === "none" ? "" : v)}
      items={{
        none: t("nothing"),
        builtin: t("baselineBuiltIn"),
        ...(extra ? { [extra.value]: extra.label } : {}),
        ...Object.fromEntries(scenarios.map((s) => [`scenario:${s.id}`, t("scenarioItem", { name: s.name })])),
        ...Object.fromEntries(snapshots.map((s) => [`snapshot:${s.id}`, t("snapshotItem", { name: s.name })])),
      }}
    >
      <SelectTrigger className="h-8 w-full sm:w-64 text-xs" aria-label={t("compareWith")}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="none">{t("nothing")}</SelectItem>
        {extra && <SelectItem value={extra.value}>{extra.label}</SelectItem>}
        {isSaved && <SelectItem value="builtin">{t("baselineBuiltIn")}</SelectItem>}
        {scenarioTree(scenarios).filter(({ scenario: s }) => !isSaved || s.id !== open!.id).map(({ scenario: s, depth }) => (
          <SelectItem key={`s${s.id}`} value={`scenario:${s.id}`}><TreeLabel name={s.name} depth={depth} prefix={t("scenarioPrefix")} /></SelectItem>
        ))}
        {snapshots.filter((s) => !s.unreadable).map((s) => (
          <SelectItem key={`n${s.id}`} value={`snapshot:${s.id}`}>{t("snapshotItemDated", { name: s.name, date: new Date(s.createdAt).toLocaleDateString(intlTag(null)) })}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
