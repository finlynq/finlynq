"use client";

/**
 * /settings/category-attributes (GH #496): named trees over categories, used
 * only to group reports ("Life area", "Need vs want"). A category can have
 * many attributes but one value in each, so every report grouped by an
 * attribute adds up to the real total. Store: lib/category-attributes/store.ts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import {
  orderedValues,
  valuePaths,
  type Assignment,
  type Attribute,
  type AttributeValue,
} from "@/lib/category-attributes/tree";
import { ListTree, Pencil, Plus, Trash2 } from "lucide-react";

interface CategoryRow {
  id: number;
  name: string | null;
  type: string;
  group: string;
}

interface Snapshot {
  attributes: Attribute[];
  assignments: Assignment[];
  locked: boolean;
}

const NOT_SET = "__not_set__";
const HIDDEN = "hidden";
const TOP = "__top__";

// Names are `settings.categoryAttributes.starters.<key>.*` in the catalog; they
// become the user's own (stored) attribute and value names when picked.
const STARTERS = [
  { key: "needWant", values: ["essential", "discretionary"] },
  { key: "fixedVariable", values: ["fixed", "variable"] },
] as const;

type PostErrorKey = "notChangedBudget" | "sessionLocked" | "saveFailed" | "network";
type PostMessages = (key: PostErrorKey) => string;

/**
 * GH #509: when the budget is built on an attribute, reshaping it answers 409
 * with `budgetImpact`; the page asks (this hook) and posts again confirmed.
 */
let askBudgetImpact: ((warning: string) => Promise<boolean>) | null = null;

async function post(
  body: Record<string, unknown>,
  msg: PostMessages,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/category-attributes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const impact = (json as { budgetImpact?: string }).budgetImpact;
      if (res.status === 409 && impact && askBudgetImpact && !body.confirmBudget) {
        if (await askBudgetImpact(impact)) return post({ ...body, confirmBudget: true }, msg);
        return { ok: false, error: msg("notChangedBudget") };
      }
      if (res.status === 423) return { ok: false, error: msg("sessionLocked") };
      return { ok: false, error: (json as { error?: string }).error ?? msg("saveFailed") };
    }
    return { ok: true, data: ((json as { data?: Record<string, unknown> }).data ?? {}) };
  } catch {
    return { ok: false, error: msg("network") };
  }
}

type ValueDialog =
  | { mode: "add"; attributeId: number; parentId: number | null; name: string }
  | { mode: "edit"; attributeId: number; valueId: number; parentId: number | null; name: string };

export default function CategoryAttributesPage() {
  const t = useTranslations("settings.categoryAttributes");
  const tc = useTranslations("common");
  const msg = useCallback<PostMessages>((key) => t(`post.${key}`), [t]);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [valueDialog, setValueDialog] = useState<ValueDialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [confirm, setConfirm] = useState<
    | { kind: "attribute"; id: number; name: string }
    | { kind: "value"; id: number; name: string; children: number; categories: number }
    | null
  >(null);

  const [budgetWarning, setBudgetWarning] = useState<{ text: string; resolve: (yes: boolean) => void } | null>(null);
  useEffect(() => {
    askBudgetImpact = (text) => new Promise<boolean>((resolve) => setBudgetWarning({ text, resolve }));
    return () => {
      askBudgetImpact = null;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([fetch("/api/category-attributes"), fetch("/api/categories")]);
      if (!a.ok || !c.ok) throw new Error("load failed");
      const aj = (await a.json()) as { data: Snapshot };
      const cj = (await c.json()) as CategoryRow[];
      setSnap(aj.data);
      setCategories(cj.filter((r) => r.type === "I" || r.type === "E"));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    const r = await post(body, msg);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return null;
    }
    await load();
    return r.data;
  }, [load, msg]);

  // "categoryId:attributeId" → a value id as text, or "hidden".
  const assignmentMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of snap?.assignments ?? []) {
      m.set(`${s.categoryId}:${s.attributeId}`, s.hidden ? HIDDEN : String(s.valueId));
    }
    return m;
  }, [snap]);

  async function addAttribute(name: string, values: readonly string[] = []) {
    const data = await run({ op: "create_attribute", name });
    if (!data) return;
    const id = Number(data.id);
    for (const v of values) {
      const r = await post({ op: "add_value", attributeId: id, name: v }, msg);
      if (!r.ok) {
        setError(r.error);
        break;
      }
    }
    if (values.length > 0) await load();
    setNewName("");
  }

  async function saveValueDialog() {
    if (!valueDialog) return;
    setDialogError("");
    setBusy(true);
    const body =
      valueDialog.mode === "add"
        ? { op: "add_value", attributeId: valueDialog.attributeId, name: valueDialog.name, parentId: valueDialog.parentId }
        : { op: "update_value", valueId: valueDialog.valueId, name: valueDialog.name, parentId: valueDialog.parentId };
    const r = await post(body, msg);
    setBusy(false);
    if (!r.ok) {
      setDialogError(r.error);
      return;
    }
    setValueDialog(null);
    await load();
  }

  async function confirmDelete() {
    if (!confirm) return;
    const body =
      confirm.kind === "attribute"
        ? { op: "delete_attribute", attributeId: confirm.id }
        : { op: "delete_value", valueId: confirm.id };
    const done = await run(body);
    if (done) setConfirm(null);
  }

  if (loadError) return <ErrorState onRetry={() => void load()} />;
  if (!snap) return <PageSkeleton rows={6} />;

  const attributes = snap.attributes;
  const starters = STARTERS.map((s) => ({
    key: s.key,
    name: t(`starters.${s.key}.name`),
    values: s.values.map((v) => t(`starterValues.${v}`)),
  }));
  const unusedStarters = starters.filter(
    (s) => !attributes.some((a) => (a.name ?? "").toLowerCase() === s.name.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted">
              <ListTree className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{t("title")}</CardTitle>
              <CardDescription>
                {t.rich("description", {
                  link: (chunks) => <Link href="/reports" className="underline">{chunks}</Link>,
                })}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {snap.locked && (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {t("locked")}
            </p>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim()) {
                setError(t("attributeNameRequired"));
                return;
              }
              void addAttribute(newName);
            }}
          >
            <div className="flex-1 min-w-[200px]">
              <Label htmlFor="new-attribute" className="text-xs text-muted-foreground mb-1 block">{t("newAttribute")}</Label>
              <Input
                id="new-attribute"
                value={newName}
                placeholder={t("newAttributePlaceholder")}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setError("");
                }}
              />
            </div>
            <Button type="submit" disabled={busy}>
              <Plus className="h-4 w-4 me-1" /> {t("addAttribute")}
            </Button>
          </form>
          {unusedStarters.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t("orStartFrom")}</span>
              {unusedStarters.map((s) => (
                <Button key={s.key} variant="outline" size="sm" disabled={busy} onClick={() => void addAttribute(s.name, s.values)}>
                  {s.name}
                </Button>
              ))}
            </div>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>

      {attributes.map((attr) => (
        <AttributeCard
          key={attr.id}
          attr={attr}
          busy={busy}
          renaming={renaming?.id === attr.id ? renaming.name : null}
          onStartRename={() => setRenaming({ id: attr.id, name: attr.name ?? "" })}
          onRenameChange={(name) => setRenaming({ id: attr.id, name })}
          onRenameCancel={() => setRenaming(null)}
          onRenameSave={async () => {
            if (!renaming) return;
            const ok = await run({ op: "rename_attribute", attributeId: attr.id, name: renaming.name });
            if (ok) setRenaming(null);
          }}
          onDelete={() => setConfirm({ kind: "attribute", id: attr.id, name: attr.name ?? t("thisAttribute") })}
          onAddValue={(parentId) => {
            setDialogError("");
            setValueDialog({ mode: "add", attributeId: attr.id, parentId, name: "" });
          }}
          onEditValue={(v) => {
            setDialogError("");
            setValueDialog({ mode: "edit", attributeId: attr.id, valueId: v.id, parentId: v.parentId, name: v.name ?? "" });
          }}
          onDeleteValue={(v) =>
            setConfirm({
              kind: "value",
              id: v.id,
              name: v.name ?? t("thisValue"),
              children: attr.values.filter((c) => c.parentId === v.id).length,
              categories: (snap.assignments ?? []).filter((s) => s.valueId === v.id).length,
            })
          }
        />
      ))}

      {attributes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("assignTitle")}</CardTitle>
            <CardDescription>
              {t("assignDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AssignmentMatrix
              categories={categories}
              attributes={attributes}
              assignmentMap={assignmentMap}
              disabled={busy || snap.locked}
              onAssign={(categoryId, attributeId, valueId) =>
                void run({ op: "assign", attributeId, pairs: [{ categoryId, valueId }] })
              }
            />
          </CardContent>
        </Card>
      )}

      <Dialog open={valueDialog !== null} onOpenChange={(o) => !o && !busy && setValueDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{valueDialog?.mode === "edit" ? t("editValue") : t("addValue")}</DialogTitle>
            <DialogDescription>{t("valueDialogDescription")}</DialogDescription>
          </DialogHeader>
          {valueDialog && (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!valueDialog.name.trim()) {
                  setDialogError(t("valueNameRequired"));
                  return;
                }
                void saveValueDialog();
              }}
            >
              <div>
                <Label htmlFor="value-name" className="text-xs text-muted-foreground mb-1 block">{t("name")}</Label>
                <Input
                  id="value-name"
                  value={valueDialog.name}
                  placeholder={t("valuePlaceholder")}
                  onChange={(e) => {
                    setValueDialog({ ...valueDialog, name: e.target.value });
                    setDialogError("");
                  }}
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">{t("under")}</Label>
                <ParentSelect
                  values={attributes.find((a) => a.id === valueDialog.attributeId)?.values ?? []}
                  excludeSubtreeOf={valueDialog.mode === "edit" ? valueDialog.valueId : null}
                  value={valueDialog.parentId}
                  onChange={(parentId) => setValueDialog({ ...valueDialog, parentId })}
                />
              </div>
              {dialogError && <p className="text-sm text-destructive">{dialogError}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setValueDialog(null)}>{tc("cancel")}</Button>
                <Button type="submit" disabled={busy}>{valueDialog.mode === "edit" ? tc("save") : t("addValue")}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t("deleteTitle", { name: confirm?.name ?? "" })}
        description={
          confirm?.kind === "attribute"
            ? t("deleteAttributeBody")
            : confirm
              ? [
                  confirm.children > 0 ? t("deleteValueChildren", { count: confirm.children }) : "",
                  confirm.categories > 0 ? t("deleteValueCategories", { count: confirm.categories }) : "",
                  t("notChanged"),
                ].filter(Boolean).join(" ")
              : ""
        }
        busy={busy}
        onConfirm={() => void confirmDelete()}
      />
      <ConfirmDialog
        open={budgetWarning !== null}
        onOpenChange={(o) => {
          if (!o && budgetWarning) {
            budgetWarning.resolve(false);
            setBudgetWarning(null);
          }
        }}
        title={t("budgetWarningTitle")}
        description={budgetWarning?.text ?? ""}
        confirmLabel={t("budgetWarningConfirm")}
        onConfirm={() => {
          budgetWarning?.resolve(true);
          setBudgetWarning(null);
        }}
      />
    </div>
  );
}

function AttributeCard(props: {
  attr: Attribute;
  busy: boolean;
  renaming: string | null;
  onStartRename: () => void;
  onRenameChange: (name: string) => void;
  onRenameCancel: () => void;
  onRenameSave: () => void;
  onDelete: () => void;
  onAddValue: (parentId: number | null) => void;
  onEditValue: (v: AttributeValue) => void;
  onDeleteValue: (v: AttributeValue) => void;
}) {
  const { attr, busy, renaming } = props;
  const t = useTranslations("settings.categoryAttributes");
  const tc = useTranslations("common");
  const rows = useMemo(() => orderedValues(attr.values), [attr.values]);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          {renaming !== null ? (
            <form
              className="flex flex-1 flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                props.onRenameSave();
              }}
            >
              <Input
                aria-label={t("attributeName")}
                className="max-w-xs"
                value={renaming}
                onChange={(e) => props.onRenameChange(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy}>{tc("save")}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={props.onRenameCancel}>{tc("cancel")}</Button>
            </form>
          ) : (
            <>
              <CardTitle className="text-base flex-1">{attr.name != null ? <bdi>{attr.name}</bdi> : t("lockedName")}</CardTitle>
              <Badge variant="secondary">{t("valueCount", { count: attr.values.length })}</Badge>
              <Button size="sm" variant="ghost" aria-label={t("renameAttribute")} onClick={props.onStartRename}>
                <Pencil className="h-4 w-4" />
              </Button>
              <Button size="sm" variant="ghost" aria-label={t("deleteAttribute")} onClick={props.onDelete}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-1">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("noValues")}</p>}
        {rows.map(({ value, depth }) => (
          <div key={value.id} className="group flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted/60">
            <span className="flex-1 truncate text-sm" style={{ paddingInlineStart: depth * 20 }}>
              {depth > 0 && <span className="text-muted-foreground me-1">└</span>}
              {value.name != null ? <bdi>{value.name}</bdi> : t("lockedName")}
            </span>
            <Button size="sm" variant="ghost" aria-label={t("addValueUnder", { name: value.name ?? "" })} onClick={() => props.onAddValue(value.id)}>
              <Plus className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="ghost" aria-label={t("editName", { name: value.name ?? "" })} onClick={() => props.onEditValue(value)}>
              <Pencil className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="ghost" aria-label={t("deleteName", { name: value.name ?? "" })} onClick={() => props.onDeleteValue(value)}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => props.onAddValue(null)}>
          <Plus className="h-4 w-4 me-1" /> {t("addValue")}
        </Button>
      </CardContent>
    </Card>
  );
}

function ParentSelect({
  values,
  excludeSubtreeOf,
  value,
  onChange,
}: {
  values: AttributeValue[];
  excludeSubtreeOf: number | null;
  value: number | null;
  onChange: (parentId: number | null) => void;
}) {
  const t = useTranslations("settings.categoryAttributes");
  const paths = useMemo(() => valuePaths(values), [values]);
  const excluded = useMemo(() => {
    const out = new Set<number>();
    if (excludeSubtreeOf == null) return out;
    out.add(excludeSubtreeOf);
    let grew = true;
    while (grew) {
      grew = false;
      for (const v of values) {
        if (v.parentId != null && out.has(v.parentId) && !out.has(v.id)) {
          out.add(v.id);
          grew = true;
        }
      }
    }
    return out;
  }, [values, excludeSubtreeOf]);
  const options = orderedValues(values).filter(({ value: v }) => !excluded.has(v.id));
  return (
    <Select
      value={value == null ? TOP : String(value)}
      items={{ [TOP]: t("topLevel"), ...Object.fromEntries(options.map(({ value: v }) => [String(v.id), paths.get(v.id) ?? ""])) }}
      onValueChange={(v) => onChange(!v || v === TOP ? null : Number(v))}
    >
      <SelectTrigger className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="w-auto min-w-(--anchor-width) max-w-[24rem]">
        <SelectItem value={TOP}>{t("topLevel")}</SelectItem>
        {options.map(({ value: v, depth }) => (
          <ValueOption key={v.id} value={v} depth={depth} />
        ))}
      </SelectContent>
    </Select>
  );
}

function AssignmentMatrix({
  categories,
  attributes,
  assignmentMap,
  disabled,
  onAssign,
}: {
  categories: CategoryRow[];
  attributes: Attribute[];
  assignmentMap: Map<string, string>;
  disabled: boolean;
  onAssign: (categoryId: number, attributeId: number, valueId: number | null | "hidden") => void;
}) {
  const t = useTranslations("settings.categoryAttributes");
  const [filter, setFilter] = useState("");
  const pathsByAttr = useMemo(() => new Map(attributes.map((a) => [a.id, valuePaths(a.values)])), [attributes]);
  const orderByAttr = useMemo(() => new Map(attributes.map((a) => [a.id, orderedValues(a.values)])), [attributes]);
  // Closed-box labels: the full path ("Home › Utilities") for each value.
  const labelsByAttr = useMemo(
    () =>
      new Map(attributes.map((a) => {
        const paths = pathsByAttr.get(a.id) ?? new Map<number, string>();
        const labels: Record<string, string> = {
          [NOT_SET]: t("notSet"),
          [HIDDEN]: t("hideFromReports"),
          ...Object.fromEntries(a.values.map((v) => [String(v.id), paths.get(v.id) ?? ""])),
        };
        return [a.id, labels] as const;
      })),
    [attributes, pathsByAttr, t],
  );
  const sorted = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return [...categories]
      .filter((c) => !q || (c.name ?? "").toLowerCase().includes(q) || (c.group ?? "").toLowerCase().includes(q))
      .sort((a, b) =>
        a.type === b.type
          ? (a.group ?? "").localeCompare(b.group ?? "") || (a.name ?? "").localeCompare(b.name ?? "")
          : a.type === "I" ? -1 : 1,
      );
  }, [categories, filter]);

  return (
    <div className="space-y-3">
      <Input
        aria-label={t("filterCategories")}
        placeholder={t("filterCategories")}
        className="max-w-xs"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-start text-xs text-muted-foreground">
              <th className="sticky start-0 z-10 bg-card py-2 pe-3 font-medium">{t("category")}</th>
              {attributes.map((a) => (
                <th key={a.id} className="py-2 pe-3 font-medium min-w-[180px]">{a.name != null ? <bdi>{a.name}</bdi> : t("lockedName")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((c) => (
              <tr key={c.id} className="border-b last:border-0">
                <td className="sticky start-0 z-10 bg-card py-1.5 pe-3 min-w-[140px]">
                  <div className="font-medium">{c.name != null ? <bdi>{c.name}</bdi> : t("lockedName")}</div>
                  <div className="text-xs text-muted-foreground">
                    {c.type === "I" ? t("income") : t("expense")}{c.group ? <> · <bdi>{c.group}</bdi></> : ""}
                  </div>
                </td>
                {attributes.map((a) => {
                  const current = assignmentMap.get(`${c.id}:${a.id}`);
                  return (
                    <td key={a.id} className="py-1.5 pe-3">
                      <Select
                        value={current ?? NOT_SET}
                        items={labelsByAttr.get(a.id)}
                        disabled={disabled}
                        onValueChange={(v) => {
                          const choice = v ?? NOT_SET;
                          if (choice === (current ?? NOT_SET)) return;
                          onAssign(c.id, a.id, choice === NOT_SET ? null : choice === HIDDEN ? "hidden" : Number(choice));
                        }}
                      >
                        <SelectTrigger aria-label={t("cellLabel", { attribute: a.name ?? t("attributeFallback"), category: c.name ?? t("categoryFallback") })} className="h-8 w-full max-w-[16rem]" title={labelsByAttr.get(a.id)?.[current ?? NOT_SET] ?? undefined}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false} className="w-auto min-w-(--anchor-width) max-w-[24rem]">
                          <SelectItem value={NOT_SET}>{t("notSet")}</SelectItem>
                          <SelectItem value={HIDDEN}>{t("hideFromReports")}</SelectItem>
                          {(orderByAttr.get(a.id) ?? []).length > 0 && <SelectSeparator />}
                          {(orderByAttr.get(a.id) ?? []).map(({ value: v, depth }) => (
                            <ValueOption key={v.id} value={v} depth={depth} />
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * A value as a dropdown row: its own name, indented under its parent, so a
 * deep path never gets cut off. The closed box shows the full path, through
 * the Select `items` map.
 */
function ValueOption({ value, depth }: { value: AttributeValue; depth: number }) {
  const t = useTranslations("settings.categoryAttributes");
  return (
    <SelectItem value={String(value.id)}>
      <span style={{ paddingInlineStart: depth * 14 }} className="flex items-center gap-1">
        {depth > 0 && <span className="text-muted-foreground">└</span>}
        {value.name != null ? <bdi>{value.name}</bdi> : t("lockedName")}
      </span>
    </SelectItem>
  );
}
