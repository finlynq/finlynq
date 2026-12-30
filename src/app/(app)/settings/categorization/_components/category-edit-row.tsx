"use client";

/**
 * One category being edited: its name and its type (GH #544). A type change
 * applies to every existing transaction in the category, so picking another
 * type says what that touches before the user saves.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/currency";
import { parseSaveError } from "@/lib/save-error";
import { CATEGORY_TYPES, type CategoryType } from "@/lib/categories/category-type";
import type { CategoryTypeImpact } from "@/lib/categories/category-change";

export function CategoryEditRow({
  category,
  onSaved,
  onCancel,
}: {
  category: { id: number; name: string | null; type: string };
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("settingsTools.categorization");
  const [name, setName] = useState(category.name ?? "");
  const [type, setType] = useState(category.type);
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

  // Don't let a save outrun the note.
  const blocked = saving || !name.trim() || (typeChanged && impact === null);

  async function save() {
    if (blocked) return;
    const nameChanged = name.trim() !== (category.name ?? "");
    if (!nameChanged && !typeChanged) {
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

  return (
    <div className="flex-1 min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-7 min-w-32 flex-1 text-sm"
          aria-label={t("form.name")}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") onCancel();
          }}
        />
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
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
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
