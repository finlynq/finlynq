"use client";

/**
 * One category being edited: its name, its group and its type (GH #544). A type
 * change applies to every existing transaction in the category, and a group can
 * be one line in the budget, so both say what they touch before the user saves.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/currency";
import { parseSaveError } from "@/lib/save-error";
import { CATEGORY_TYPES, type CategoryType } from "@/lib/categories/category-type";
import type { CategoryTypeImpact } from "@/lib/categories/category-change";

/** Picker values that are not a group name (a stored group is never this). */
const NO_GROUP = "\u0000none";
const NEW_GROUP = "\u0000new";

export function CategoryEditRow({
  category,
  groups,
  onSaved,
  onCancel,
}: {
  category: { id: number; name: string | null; type: string; group: string | null };
  /** The groups the user's categories are in now. */
  groups: readonly string[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("settingsTools.categorization");
  const [name, setName] = useState(category.name ?? "");
  const [type, setType] = useState(category.type);
  const currentGroup = category.group ?? "";
  // The picked group, or null while a new one is being typed.
  const [picked, setPicked] = useState<string | null>(currentGroup);
  const [newGroup, setNewGroup] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // What a type change touches; "failed" = say so without the numbers.
  const [impact, setImpact] = useState<CategoryTypeImpact | "failed" | null>(null);
  const asked = useRef(false);

  const typeChanged = type !== category.type;
  useEffect(() => {
    if (!typeChanged || asked.current) return;
    asked.current = true;
    fetch(`/api/categories/type-impact?id=${category.id}`)
      .then(async (res) => {
        const body = res.ok ? await res.json() : null;
        setImpact(body?.data ?? "failed");
      })
      .catch(() => setImpact("failed"));
  }, [typeChanged, category.id]);

  // Typing an existing name in another case means that group, not a second one.
  const typed = newGroup.trim();
  const group = picked ?? groups.find((g) => g.toLowerCase() === typed.toLowerCase()) ?? typed;
  const groupChanged = group !== currentGroup;
  // Groups the budget has as one line; "failed" = warn without naming them.
  const [budgetLines, setBudgetLines] = useState<string[] | "failed" | null>(null);
  const askedLines = useRef(false);
  useEffect(() => {
    if (!groupChanged || askedLines.current) return;
    askedLines.current = true;
    fetch("/api/categories/group-budget-lines")
      .then(async (res) => {
        const body = res.ok ? await res.json() : null;
        setBudgetLines(Array.isArray(body?.data) ? body.data : "failed");
      })
      .catch(() => setBudgetLines("failed"));
  }, [groupChanged]);

  const groupItems = useMemo(
    () => [
      { value: NEW_GROUP, label: t("form.groupNew") },
      { value: NO_GROUP, label: t("ungrouped") },
      ...groups.map((g) => ({ value: g, label: g })),
    ],
    [groups, t],
  );

  // Don't let a save outrun a note.
  const blocked =
    saving ||
    !name.trim() ||
    (picked === null && !typed) ||
    (typeChanged && impact === null) ||
    (groupChanged && budgetLines === null);

  async function save() {
    if (blocked) return;
    const nameChanged = name.trim() !== (category.name ?? "");
    if (!nameChanged && !typeChanged && !groupChanged) {
      onCancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/categories", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: category.id,
          ...(nameChanged ? { name: name.trim() } : {}),
          ...(groupChanged ? { group } : {}),
          ...(typeChanged ? { type } : {}),
        }),
      });
      if (!res.ok) {
        setError(await parseSaveError(res, t("errors.updateShort")));
        return;
      }
      onSaved();
    } catch {
      setError(t("errors.update"));
    } finally {
      setSaving(false);
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") void save();
    if (e.key === "Escape") onCancel();
  };

  return (
    <div className="flex-1 min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-7 min-w-32 flex-1 text-sm"
          aria-label={t("form.name")}
          autoFocus
          onKeyDown={onKeyDown}
        />
        {picked === null ? (
          <Input
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            className="h-7 w-40 text-sm"
            aria-label={t("form.groupNewName")}
            placeholder={t("form.groupPlaceholder")}
            autoFocus
            onKeyDown={onKeyDown}
          />
        ) : (
          <Combobox
            size="sm"
            className="w-40 text-sm"
            aria-label={t("form.group")}
            value={picked || NO_GROUP}
            onValueChange={(v) => setPicked(v === NEW_GROUP ? null : v === NO_GROUP ? "" : v || currentGroup)}
            items={groupItems}
          />
        )}
        <Select value={type} onValueChange={(v) => setType(v ?? category.type)}>
          <SelectTrigger className="h-7 w-32 text-sm" aria-label={t("form.type")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {CATEGORY_TYPES.map((code) => (
              <SelectItem key={code} value={code}>{t(`types.${code}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="ghost" size="icon" className="h-7 w-7" disabled={blocked} onClick={() => void save()} aria-label={t("aria.saveName")}>
          <Check className="h-3 w-3" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7" disabled={saving} onClick={onCancel} aria-label={t("aria.cancelEdit")}>
          <X className="h-3 w-3" />
        </Button>
      </div>
      {typeChanged && impact !== null && (
        <TypeChangeNote impact={impact} from={category.type as CategoryType} to={type as CategoryType} />
      )}
      {groupChanged && budgetLines !== null && (
        <GroupChangeNote lines={budgetLines === "failed" ? null : budgetLines.filter((g) => g === group || g === currentGroup)} />
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}

/** `lines`: which of the two groups the budget has as one line; null = unknown. */
function GroupChangeNote({ lines }: { lines: string[] | null }) {
  const t = useTranslations("settingsTools.categorization.groupNote");
  if (lines?.length === 0) return null;
  return (
    <p className="text-xs text-amber-900 dark:text-amber-200" role="status">
      {lines === null
        ? t("unknown")
        : lines.length === 1
          ? t("one", { group: lines[0] })
          : t("both", { first: lines[0], second: lines[1] })}
    </p>
  );
}

function TypeChangeNote({ impact, from, to }: { impact: CategoryTypeImpact | "failed"; from: CategoryType; to: CategoryType }) {
  const t = useTranslations("settingsTools.categorization");
  if (impact !== "failed" && impact.transactions === 0 && !impact.budgeted) return null;
  const labels = { from: t(`types.${from}`), to: t(`types.${to}`) };
  return (
    <p className="text-xs text-amber-900 dark:text-amber-200" role="status">
      {impact === "failed"
        ? t("typeNote.unknown", labels)
        : impact.transactions > 0 &&
          t("typeNote.transactions", { ...labels, count: impact.transactions, amount: formatCurrency(impact.amount, impact.currency) })}{" "}
      {(impact === "failed" || impact.transactions > 0) && t("typeNote.effect", { type: to })}{" "}
      {impact !== "failed" && impact.budgeted && t("typeNote.budget", { type: to })}
    </p>
  );
}
