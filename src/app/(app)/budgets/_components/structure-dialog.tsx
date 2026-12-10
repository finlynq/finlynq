"use client";

/**
 * What the budget is built on (GH #509, plan/budget-attribute-rollups.md):
 * category groups (the default), leaf categories (viewable by any attribute),
 * or the values of one category attribute. Under an attribute, this is also
 * where a value is budgeted as one line and where each top-level value's side
 * (income or spending) is set.
 */
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BudgetMonth } from "@/lib/budgets/month";
import type { BudgetTreeNode } from "@/lib/budgets/attribute-month";
import { budgetApi, type BudgetStructureView } from "./budget-api";

type Choice = "groups" | "leaf" | "attr";

function currentChoice(s: string): { choice: Choice; attributeId: number | null } {
  if (s.startsWith("attr:")) return { choice: "attr", attributeId: Number(s.slice(5)) };
  return { choice: s === "leaf" ? "leaf" : "groups", attributeId: null };
}

const OPTIONS: Array<{ value: Choice; label: string; help: string }> = [
  {
    value: "groups",
    label: "Category groups",
    help: "Budget each category, or a whole category group as one line.",
  },
  {
    value: "leaf",
    label: "Categories, viewed any way",
    help: "Budget each category. View the budget rolled up by any category attribute (read only).",
  },
  {
    value: "attr",
    label: "A category attribute",
    help: "Budget the values of one attribute, each as one line or by its categories. Categories with no value are listed as Not in this budget.",
  },
];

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
  /** After a switch: the new structure's label, for the page's notice. */
  onChanged: (label: string | null) => void;
  /** Budgeting a value as one line moves budgets, so the page confirms it first. */
  onMergeValue: (valueId: number, name: string) => void;
  onValueSettings: (valueId: number, patch: { byGroup?: boolean; side?: "income" | "expense" }) => void;
}) {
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
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load the budget structure"));
  }, [open]);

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
        choice === "attr" ? (v.attributes.find((a) => a.id === attributeId)?.name ?? "the attribute") : choice === "leaf" ? "categories" : "category groups";
      onChanged(label);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change the budget structure");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Budget structure</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Choose what you budget on. The same structure drives your forecast.
        </p>
        <div className="space-y-2" role="radiogroup" aria-label="Budget on">
          {OPTIONS.map((o) => (
            <label
              key={o.value}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 ${choice === o.value ? "border-primary bg-primary/5" : ""}`}
            >
              <input
                type="radio"
                name="budget-structure"
                className="mt-1"
                checked={choice === o.value}
                onChange={() => setChoice(o.value)}
                disabled={o.value === "attr" && !view?.attributes.length}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{o.label}</span>
                <span className="block text-xs text-muted-foreground">{o.help}</span>
                {o.value === "attr" && !view?.attributes.length && view && (
                  <span className="block text-xs text-muted-foreground">Create a category attribute in Settings first.</span>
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
            <SelectTrigger className="w-64" aria-label="Attribute">
              <SelectValue placeholder="Pick an attribute" />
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
              <p className="font-medium">This changes past months too.</p>
              <p>
                Every month, including finished ones, is shown under the new structure. Budgets you set for lines the new
                structure doesn&apos;t have stop showing, and carryover starts again from zero. Nothing is deleted: switching back
                brings them back. You can fill the new lines from what you actually spent afterwards.
              </p>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={() => void save()} disabled={!changed || busy}>
            {busy ? "Switching…" : "Switch structure"}
          </Button>
        </div>

        {tree && !changed && (
          <div className="space-y-2 border-t pt-3">
            <h3 className="text-sm font-semibold">Lines in {tree.attributeName}</h3>
            <p className="text-xs text-muted-foreground">
              Budget a value as one line, or leave it and budget its categories. Only one line per branch: a value inside a line
              has no budget of its own. Pick whether each top-level value is income or spending; money the other way nets against
              it.
            </p>
            <div className="rounded-lg border">
              {[...tree.income, ...tree.spending].map((n) => (
                <ValueRow key={n.key} node={n} depth={0} onMergeValue={onMergeValue} onValueSettings={onValueSettings} />
              ))}
              {tree.income.length + tree.spending.length === 0 && (
                <p className="p-3 text-center text-xs text-muted-foreground">This attribute has no values yet.</p>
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
  if (node.kind !== "value") return null;
  const cats = node.children.filter((c) => c.kind === "category").length;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t px-2 py-1.5 first:border-t-0" style={{ paddingLeft: 8 + depth * 18 }}>
        <span className={`min-w-0 flex-1 truncate text-sm ${depth === 0 ? "font-medium" : ""}`}>
          {node.name}
          {cats > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{cats} categor{cats === 1 ? "y" : "ies"}</span>}
        </span>
        {depth === 0 && (
          <Select value={node.side} onValueChange={(v) => v && v !== node.side && onValueSettings(node.id, { side: v as "income" | "expense" })}>
            <SelectTrigger className="h-7 w-28 text-xs" aria-label={`${node.name} counts as`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="expense">Spending</SelectItem>
              <SelectItem value="income">Income</SelectItem>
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
          One line
        </label>
      </div>
      {node.children.map((c) => (
        <ValueRow key={c.key} node={c} depth={depth + 1} onMergeValue={onMergeValue} onValueSettings={onValueSettings} />
      ))}
    </>
  );
}
