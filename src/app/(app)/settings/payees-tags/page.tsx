"use client";

/**
 * /settings/payees-tags — clean up payees and tags (2026-11-24).
 *
 * Each tab lists every name with how many transactions use it, groups names
 * that look like duplicates (lib/names/likely-duplicates.ts), and offers
 * merge, rename and remove. Merge and rename change the text on TRANSACTIONS
 * (and split rows, for tags) only, never on bank rows or pending statement
 * files. Store: lib/names/manage.ts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageSkeleton } from "@/components/page-skeleton";
import { ErrorState } from "@/components/error-state";
import { PayeeAvatar, PayeeLogoDialog, usePayeeLogos } from "@/components/payees/payee-logo";
import { parseSaveError } from "@/lib/save-error";
import { clearPayeeOptionsCache } from "@/lib/hooks/usePayeeOptions";
import { clearTagOptionsCache } from "@/lib/hooks/useTagOptions";
import { isMerchantCodeTag } from "@/lib/transactions/merchant-category-code";
import { ImagePlus, Merge, Pencil, Search, StickyNote, Store, Trash2, X } from "lucide-react";
import { intlTag } from "@/lib/i18n/format-locale";

type Kind = "payees" | "tags";

interface Item {
  key: string;
  name: string;
  count: number;
  lastDate: string | null;
  variants?: string[];
  suggestionId?: number | null;
}

interface ListState {
  items: Item[];
  groups: string[][];
  locked: boolean;
}

const KIND = {
  payees: {
    url: "/api/payees/manage",
    listKey: "payees",
  },
  tags: {
    url: "/api/transactions/tags/manage",
    listKey: "tags",
  },
} as const;

const HIDDEN_GROUPS_KEY = "pf-names-hidden-groups";

function readHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_GROUPS_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function writeHidden(s: Set<string>) {
  try {
    localStorage.setItem(HIDDEN_GROUPS_KEY, JSON.stringify([...s]));
  } catch {
    /* per-browser convenience only */
  }
}

export default function PayeesTagsPage() {
  const t = useTranslations("settings.payeesTags");
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("subtitle")}
        </p>
      </div>
      <Tabs defaultValue="payees">
        <TabsList>
          <TabsTrigger value="payees">{t("tabPayees")}</TabsTrigger>
          <TabsTrigger value="tags">{t("tabTags")}</TabsTrigger>
        </TabsList>
        <TabsContent value="payees" className="mt-4">
          <NamesPanel kind="payees" />
        </TabsContent>
        <TabsContent value="tags" className="mt-4">
          <NamesPanel kind="tags" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function NamesPanel({ kind }: { kind: Kind }) {
  const cfg = KIND[kind];
  const t = useTranslations("settings.payeesTags");
  const tk = (key: "locked" | "likelyDescription" | "allTitle" | "search" | "rename" | "empty" | "emptySearch") =>
    t(`kinds.${kind}.${key}`);
  const txs = (count: number) => t("txCount", { count });
  const [state, setState] = useState<ListState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [merge, setMerge] = useState<{ keys: string[]; title: string } | null>(null);
  const [rename, setRename] = useState<Item | null>(null);
  const [remove, setRemove] = useState<Item | null>(null);
  const [toNote, setToNote] = useState<Item[] | null>(null);
  const [iconFor, setIconFor] = useState<Item | null>(null);
  const { logoFor, reload: reloadLogos } = usePayeeLogos(kind === "payees");
  const [moveCodes, setMoveCodes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(cfg.url);
      if (!res.ok) throw new Error(await parseSaveError(res, t("loadFailed")));
      const d = (await res.json()).data;
      setState({ items: d[cfg.listKey] ?? [], groups: d.groups ?? [], locked: !!d.locked });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : t("loadFailed"));
    }
  }, [cfg.url, cfg.listKey, t]);

  useEffect(() => {
    void load();
    setHidden(readHidden());
  }, [load]);

  const byKey = useMemo(() => new Map((state?.items ?? []).map((i) => [i.key, i])), [state]);
  const groupId = (keys: string[]) => `${kind}:${[...keys].sort().join("|")}`;
  const groups = useMemo(
    () =>
      (state?.groups ?? [])
        .filter((g) => !hidden.has(groupId(g)))
        .map((g) => g.map((k) => byKey.get(k)).filter((x): x is Item => !!x))
        .filter((g) => g.length > 1),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, hidden, byKey],
  );
  // GH #464 — legacy `mcc:<code>` tags from SimpleFIN imports.
  const merchantCodeTags = useMemo(
    () => (kind === "tags" ? (state?.items ?? []).filter((i) => isMerchantCodeTag(i.name)) : []),
    [kind, state],
  );
  const merchantCodeUses = merchantCodeTags.reduce((n, i) => n + i.count, 0);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = state?.items ?? [];
    return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  }, [state, query]);

  const afterChange = async (message: string) => {
    setNotice(message);
    setSelected(new Set());
    if (kind === "payees") {
      clearPayeeOptionsCache();
      void reloadLogos(); // a merge or rename moves the icon too
    } else clearTagOptionsCache();
    await load();
  };

  if (loadError) return <ErrorState message={loadError} onRetry={() => void load()} />;
  if (!state) return <PageSkeleton rows={6} />;
  if (state.locked) {
    return (
      <p className="text-sm text-muted-foreground">
        {tk("locked")}
      </p>
    );
  }

  const shown = visible.slice(0, 500);
  const toggle = (key: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <div className="space-y-6">
      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          <span>{notice}</span>
          <button aria-label={t("dismiss")} onClick={() => setNotice(null)} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {merchantCodeTags.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("merchantCodesTitle")}</CardTitle>
            <CardDescription>
              {t("merchantCodesIntro")}{" "}
              {t("merchantCodesSummary", { count: merchantCodeTags.length, uses: txs(merchantCodeUses) })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button size="sm" onClick={() => setMoveCodes(true)}>
              <Store className="me-1 h-3.5 w-3.5" /> {t("moveCodesTitle")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("likelyTitle")}</CardTitle>
          <CardDescription>
            {tk("likelyDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {groups.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("noDuplicates")}</p>
          )}
          {groups.slice(0, 50).map((g) => (
            <div key={groupId(g.map((i) => i.key))} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                {g.map((i) => (
                  <Badge key={i.key} variant="outline" className="max-w-full gap-1.5 font-normal">
                    <span className="truncate"><bdi>{i.name}</bdi></span>
                    <span className="text-muted-foreground tabular-nums">{i.count}</span>
                  </Badge>
                ))}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" onClick={() => setMerge({ keys: g.map((i) => i.key), title: t(`kinds.${kind}.merge`, { count: g.length }) })}>
                  <Merge className="me-1 h-3.5 w-3.5" /> {t("merge")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const n = new Set(hidden);
                    n.add(groupId(g.map((i) => i.key)));
                    setHidden(n);
                    writeHidden(n);
                  }}
                >
                  {t("notDuplicates")}
                </Button>
              </div>
            </div>
          ))}
          {groups.length > 50 && (
            <p className="text-xs text-muted-foreground">{t("groupsCapped", { total: groups.length })}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tk("allTitle")}</CardTitle>
          <CardDescription>
            {t(`kinds.${kind}.allCount`, { count: state.items.length })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="absolute start-2 top-2 h-4 w-4 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tk("search")} className="ps-8" />
            </div>
            <Button
              size="sm"
              disabled={selected.size < 2}
              onClick={() => setMerge({ keys: [...selected], title: t(`kinds.${kind}.merge`, { count: selected.size }) })}
            >
              <Merge className="me-1 h-3.5 w-3.5" /> {selected.size ? t("mergeSelectedCount", { count: selected.size }) : t("mergeSelected")}
            </Button>
            {kind === "payees" && (
              <Button
                size="sm"
                variant="outline"
                disabled={selected.size < 1}
                onClick={() => setToNote([...selected].map((k) => byKey.get(k)).filter((x): x is Item => !!x))}
                title={t("moveToNoteHint")}
              >
                <StickyNote className="me-1 h-3.5 w-3.5" /> {t("moveToNote")}
              </Button>
            )}
          </div>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-start text-xs text-muted-foreground">
                <tr>
                  <th className="w-8 px-2 py-2" />
                  <th className="px-2 py-2 font-medium">{t("colName")}</th>
                  <th className="px-2 py-2 text-end font-medium">{t("colTransactions")}</th>
                  <th className="hidden px-2 py-2 font-medium sm:table-cell">{t("colLastUsed")}</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((i) => (
                  <tr key={i.key} className="border-t">
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={t("selectName", { name: i.name })}
                        checked={selected.has(i.key)}
                        onChange={() => toggle(i.key)}
                      />
                    </td>
                    <td className="min-w-0 px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        {kind === "payees" && logoFor(i.name) && (
                          <PayeeAvatar name={i.name} logo={logoFor(i.name)} className="h-5 w-5 rounded text-[10px]" />
                        )}
                        <bdi className="min-w-0 break-words">{i.name}</bdi>
                      </div>
                      {(i.variants?.length ?? 0) > 0 && (
                        <div className="text-xs text-muted-foreground">
                          {t.rich("alsoWritten", { names: i.variants!.join(", "), b: (c) => <bdi>{c}</bdi> })}
                        </div>
                      )}
                      {kind === "payees" && i.suggestionId != null && (
                        <Badge variant="outline" className="mt-0.5 text-[10px] font-normal">{t("suggested")}</Badge>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-end tabular-nums">{i.count.toLocaleString(intlTag(null))}</td>
                    <td className="hidden px-2 py-1.5 text-muted-foreground sm:table-cell">{i.lastDate ?? "-"}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-end">
                      {kind === "payees" && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("setIconName", { name: i.name })}
                          title={t("iconTitle")}
                          onClick={() => setIconFor(i)}
                        >
                          <ImagePlus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" aria-label={t("renameName", { name: i.name })} onClick={() => setRename(i)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      {kind === "payees" && i.count > 0 && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("moveNameToNote", { name: i.name })}
                          title={t("moveToNote")}
                          onClick={() => setToNote([i])}
                        >
                          <StickyNote className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {(kind === "tags" || i.suggestionId != null) && (
                        <Button size="icon-sm" variant="ghost" aria-label={t("removeName", { name: i.name })} onClick={() => setRemove(i)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-2 py-6 text-center text-muted-foreground">
                      {query ? tk("emptySearch") : tk("empty")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {visible.length > shown.length && (
            <p className="text-xs text-muted-foreground">{t("rowsCapped", { total: visible.length })}</p>
          )}
        </CardContent>
      </Card>

      {iconFor && (
        <PayeeLogoDialog
          payee={iconFor.name}
          logo={logoFor(iconFor.name)}
          onClose={() => setIconFor(null)}
          onChange={() => void reloadLogos()}
        />
      )}
      {merge && (
        <MergeDialog
          kind={kind}
          title={merge.title}
          items={merge.keys.map((k) => byKey.get(k)).filter((x): x is Item => !!x)}
          onClose={() => setMerge(null)}
          onDone={afterChange}
        />
      )}
      {rename && (
        <MergeDialog
          kind={kind}
          title={tk("rename")}
          items={[rename]}
          renameOnly
          existing={state.items}
          onClose={() => setRename(null)}
          onDone={afterChange}
        />
      )}
      <ConfirmDialog
        open={!!toNote}
        onOpenChange={(o) => !o && setToNote(null)}
        title={t("moveToNote")}
        description={
          toNote ? (
            <span>
              {toNote.length === 1
                ? t.rich("toNoteBodyOne", {
                    name: toNote[0].name,
                    b: (c) => <bdi>{c}</bdi>,
                    txs: txs(toNote.reduce((n, i) => n + i.count, 0)),
                  })
                : t("toNoteBodyMany", {
                    count: toNote.length,
                    txs: txs(toNote.reduce((n, i) => n + i.count, 0)),
                  })}
            </span>
          ) : (
            ""
          )
        }
        confirmLabel={t("moveToNote")}
        busy={busy}
        busyLabel={t("moving")}
        onConfirm={async () => {
          if (!toNote) return;
          setBusy(true);
          try {
            const res = await fetch(cfg.url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "to_note", sources: toNote.map((i) => i.key) }),
            });
            if (!res.ok) throw new Error(await parseSaveError(res, t("moveFailed")));
            const d = (await res.json()).data as { updated: number };
            setToNote(null);
            await afterChange(t("toNoteDone", { txs: txs(d.updated) }));
          } catch (e) {
            setNotice(e instanceof Error ? e.message : t("moveFailed"));
          } finally {
            setBusy(false);
          }
        }}
      />
      <ConfirmDialog
        open={moveCodes}
        onOpenChange={(o) => !o && setMoveCodes(false)}
        title={t("moveCodesTitle")}
        description={t("moveCodesBody")}
        confirmLabel={t("moveCodes")}
        busy={busy}
        busyLabel={t("moving")}
        onConfirm={async () => {
          setBusy(true);
          try {
            const res = await fetch(cfg.url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "move_merchant_codes" }),
            });
            if (!res.ok) throw new Error(await parseSaveError(res, t("moveCodesFailed")));
            const d = (await res.json()).data as { updated: number; codesSaved: number };
            setMoveCodes(false);
            await afterChange(
              t("moveCodesDone", { txs: txs(d.updated), saved: d.codesSaved }),
            );
          } catch (e) {
            setNotice(e instanceof Error ? e.message : t("moveCodesFailed"));
          } finally {
            setBusy(false);
          }
        }}
      />
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(o) => !o && setRemove(null)}
        title={kind === "tags" ? t("removeTagTitle") : t("stopSuggestingTitle")}
        description={
          remove
            ? kind === "tags"
              ? t("removeTagBody", { name: remove.name, txs: txs(remove.count) })
              : t("stopSuggestingBody", { name: remove.name })
            : ""
        }
        confirmLabel={t("remove")}
        busy={busy}
        busyLabel={t("removing")}
        onConfirm={async () => {
          if (!remove) return;
          setBusy(true);
          try {
            const res =
              kind === "tags"
                ? await fetch(cfg.url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sources: [remove.key], target: null }),
                  })
                : await fetch("/api/payees", {
                    method: "DELETE",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: remove.suggestionId }),
                  });
            if (!res.ok) throw new Error(await parseSaveError(res, t("removeFailed")));
            const name = remove.name;
            setRemove(null);
            await afterChange(kind === "tags" ? t("removedTag", { name }) : t("noLongerSuggested", { name }));
          } catch (e) {
            setNotice(e instanceof Error ? e.message : t("removeFailed"));
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function MergeDialog({
  kind,
  title,
  items,
  renameOnly,
  existing,
  onClose,
  onDone,
}: {
  kind: Kind;
  title: string;
  items: Item[];
  renameOnly?: boolean;
  existing?: Item[];
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const cfg = KIND[kind];
  const t = useTranslations("settings.payeesTags");
  const tc = useTranslations("common");
  const ordered = useMemo(() => [...items].sort((a, b) => b.count - a.count), [items]);
  const [included, setIncluded] = useState<Set<string>>(() => new Set(items.map((i) => i.key)));
  const [target, setTarget] = useState(ordered[0]?.name ?? "");
  const [addRules, setAddRules] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const chosen = ordered.filter((i) => included.has(i.key));
  const affected = chosen.reduce((s, i) => s + i.count, 0);
  const trimmed = target.trim();
  // A rename onto a name that already exists folds the two together.
  const clash =
    renameOnly && existing
      ? existing.find((e) => e.key !== items[0]?.key && e.name.toLowerCase() === trimmed.toLowerCase())
      : undefined;
  const canSave = !saving && trimmed !== "" && (renameOnly ? true : chosen.length >= 2) && !(kind === "tags" && trimmed.includes(","));

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const body =
        kind === "payees"
          ? { action: "merge", sources: chosen.map((i) => i.key), target: trimmed, addImportRules: addRules }
          : { sources: chosen.map((i) => i.key), target: trimmed };
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(await parseSaveError(res, t("saveFailed")));
        return;
      }
      const d = (await res.json()).data as { updated: number; rulesAdded?: number };
      const rules = d.rulesAdded ? ` ${t("rulesAdded", { count: d.rulesAdded })}` : "";
      onClose();
      await onDone(`${t("updatedTo", { txs: t("txCount", { count: d.updated }), name: trimmed })}${rules}`);
    } catch {
      setError(t("saveFailedNetwork"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(`kinds.${kind}.mergeDescription`)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!renameOnly && (
            <div className="space-y-1.5">
              <Label>{t("mergeThese")}</Label>
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
                {ordered.map((i) => (
                  <label key={i.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={included.has(i.key)}
                      onChange={() =>
                        setIncluded((s) => {
                          const n = new Set(s);
                          if (n.has(i.key)) n.delete(i.key);
                          else n.add(i.key);
                          return n;
                        })
                      }
                    />
                    <button type="button" className="min-w-0 flex-1 truncate text-start hover:underline" onClick={() => setTarget(i.name)} title={t("useThisName")}>
                      <bdi>{i.name}</bdi>
                    </button>
                    <span className="text-xs text-muted-foreground tabular-nums">{i.count}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("clickToKeep")}</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="name-target">{renameOnly ? t("newName") : t("keepAs")}</Label>
            <Input id="name-target" value={target} onChange={(e) => setTarget(e.target.value)} autoFocus={false} />
            {clash && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t.rich("clash", { name: clash.name, b: (c) => <bdi>{c}</bdi> })}
              </p>
            )}
          </div>
          {kind === "payees" && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={addRules} onChange={(e) => setAddRules(e.target.checked)} />
              <span>
                {t("addRules")}
                <span className="block text-xs text-muted-foreground">
                  {t("addRulesHelp")}
                </span>
              </span>
            </label>
          )}
          <p className="text-sm">
            {t.rich(`kinds.${kind}.willGet`, { txs: t("txCount", { count: affected }), name: trimmed || "…", b: (c) => <bdi>{c}</bdi> })}
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {tc("cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!canSave}>
            {saving ? tc("saving") : renameOnly ? t("rename") : t("merge")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
