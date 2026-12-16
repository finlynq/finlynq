"use client";

/**
 * What the budget is built on (GH #509, plan/budget-attribute-rollups.md):
 * category groups (the default), leaf categories (viewable by any attribute),
 * or the values of one category attribute. Under an attribute, this is also
 * where a value is budgeted as one line and where each top-level value's side
 * (income or spending) is set.
 */
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BudgetMonth } from "@/lib/budgets/month";
import type { BudgetTreeNode } from "@/lib/budgets/attribute-month";
import { useBudgetApi, type BudgetStructureView } from "./budget-api";

type Choice = "groups" | "leaf" | "attr";

function currentChoice(s: string): { choice: Choice; attributeId: number | null } {
  if (s.startsWith("attr:")) return { choice: "attr", attributeId: Number(s.slice(5)) };
  return { choice: s === "leaf" ? "leaf" : "groups", attributeId: null };
}

/** Each choice's label and help text live under `budgets.structure.options.<value>`. */
const OPTIONS: Choice[] = ["groups", "leaf", "attr"];

export function StructureDialog({
  open,
  onOpenChange,
  data,
  onChanged,
  onMergeValue,
  onValueSettings,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  data: BudgetMonth;
  /** After a switch: the new structure's label, for the page's notice, and whether it is an attribute. */
  onChanged: (label: string | null, byAttribute: boolean) => void;
  /** Budgeting a value as one line moves budgets, so the page confirms it first. */
  onMergeValue: (valueId: number, name: string) => void;
  onValueSettings: (valueId: number, patch: { byGroup?: boolean; side?: "income" | "expense" }) => void;
}) {
  const t = useTranslations("budgets.structure");
  const budgetApi = useBudgetApi();
  const [view, setView] = useState<BudgetStructureView | null>(null);
  const [choice, setChoice] = useState<Choice>("groups");
  const [attributeId, setAttributeId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    budgetApi
      .structure()
      .then((v) => {
        setView(v);
        const c = currentChoice(v.structure);
        setChoice(c.choice);
        setAttributeId(c.attributeId ?? v.attributes[0]?.id ?? null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("loadError")));
  }, [open, budgetApi, t]);

  const wanted = choice === "attr" ? (attributeId ? `attr:${attributeId}` : null) : choice;
  const changed = view != null && wanted != null && wanted !== view.structure;
  const tree = data.structure.kind === "attribute" ? data.tree : null;

  async function save() {
    if (!wanted) return;
    setBusy(true);
    setError("");
    try {
      const v = await budgetApi.setStructure(wanted);
      setView(v);
      const label =
        choice === "attr" ? (v.attributes.find((a) => a.id === attributeId)?.name ?? t("theAttribute")) : choice === "leaf" ? t("labelCategories") : t("labelGroups");
      onChanged(label, choice === "attr");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("changeError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("intro")}
        </p>
        <div className="space-y-2" role="radiogroup" aria-label={t("radioAria")}>
          {OPTIONS.map((o) => (
            <label
              key={o}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${choice === o ? "border-primary bg-primary/5" : ""}`}
            >
              <input
                type="radio"
                name="budget-structure"
                className="mt-1"
                checked={choice === o}
                onChange={() => setChoice(o)}
                disabled={o === "attr" && !view?.attributes.length}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{t(`options.${o}.label`)}</span>
                <span className="block text-xs text-muted-foreground">{t(`options.${o}.help`)}</span>
                {o === "attr" && !view?.attributes.length && view && (
                  <span className="block text-xs text-muted-foreground">{t("noAttributes")}</span>
                )}
              </span>
            </label>
          ))}
        </div>
        {choice === "attr" && view && view.attributes.length > 0 && (
          <Select
            value={attributeId ? String(attributeId) : ""}
            onValueChange={(v) => setAttributeId(v ? Number(v) : null)}
          >
            <SelectTrigger className="w-64" aria-label={t("attributeAria")}>
              <SelectValue placeholder={t("pickAttribute")} />
            </SelectTrigger>
            <SelectContent>
              {view.attributes.map((a) => (
                <SelectItem key={a.id} value={String(a.id)}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {changed && (
          <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p className="font-medium">{t("warningTitle")}</p>
              <p>{t("warningBody")}</p>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("close")}
          </Button>
          <Button onClick={() => void save()} disabled={!changed || busy}>
            {busy ? t("switching") : t("switch")}
          </Button>
        </div>

        {tree && !changed && (
          <div className="space-y-2 border-t pt-3">
            <h3 className="text-sm font-semibold">{t.rich("linesIn", { name: tree.attributeName, bdi: (c) => <bdi>{c}</bdi> })}</h3>
            <p className="text-xs text-muted-foreground">{t("linesHelp")}</p>
            <div className="rounded-lg border">
              {[...tree.income, ...tree.spending].map((n) => (
                <ValueRow key={n.key} node={n} depth={0} onMergeValue={onMergeValue} onValueSettings={onValueSettings} />
              ))}
              {tree.income.length + tree.spending.length === 0 && (
                <p className="p-3 text-center text-xs text-muted-foreground">{t("noValues")}</p>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ValueRow({
  node,
  depth,
  onMergeValue,
  onValueSettings,
}: {
  node: BudgetTreeNode;
  depth: number;
  onMergeValue: (valueId: number, name: string) => void;
  onValueSettings: (valueId: number, patch: { byGroup?: boolean; side?: "income" | "expense" }) => void;
}) {
  const t = useTranslations("budgets.structure");
  if (node.kind !== "value") return null;
  const cats = node.children.filter((c) => c.kind === "category").length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t px-2 py-1.5 first:border-t-0" style={{ paddingInlineStart: 8 + depth * 18 }}>
        <span className={`min-w-0 flex-1 truncate text-sm ${depth === 0 ? "font-medium" : ""}`}>
          <bdi>{node.name}</bdi>
          {cats > 0 && <span className="ms-1.5 text-xs text-muted-foreground">{t("categoryCount", { count: cats })}</span>}
        </span>
        {depth === 0 && (
          <Select value={node.side} onValueChange={(v) => v && v !== node.side && onValueSettings(node.id, { side: v as "income" | "expense" })}>
            <SelectTrigger className="h-7 w-28 text-xs" aria-label={t("countsAs", { name: node.name })}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="expense">{t("spending")}</SelectItem>
              <SelectItem value="income">{t("income")}</SelectItem>
            </SelectContent>
          </Select>
        )}
        <label className={`flex items-center gap-1.5 text-xs ${node.isLine || node.canBeLine ? "" : "text-muted-foreground/60"}`}>
          <input
            type="checkbox"
            checked={node.isLine}
            disabled={!node.isLine && !node.canBeLine}
            onChange={(e) => (e.target.checked ? onMergeValue(node.id, node.name) : onValueSettings(node.id, { byGroup: false }))}
          />
          {t("oneLine")}
        </label>
      </div>
      {node.children.map((c) => (
        <ValueRow key={c.key} node={c} depth={depth + 1} onMergeValue={onMergeValue} onValueSettings={onValueSettings} />
      ))}
    </>
  );
}
