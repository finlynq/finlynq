"use client";

/**
 * GH #510 — quick note on an Accounts list row ("pay this one first", "paid
 * early, skip this month"). It is the account's own `note` (the same field as
 * the account dialog's Note), so it shows in both places. The icon fills in
 * when a note is set; hovering or focusing it shows the note in a tooltip
 * (GH #523) and clicking opens the editor.
 */

import { useState } from "react";
import { useTranslations } from "next-intl";
import { StickyNote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { parseSaveError } from "@/lib/save-error";

export function AccountNoteButton({
  accountId,
  accountName,
  note,
  onSaved,
}: {
  accountId: number;
  accountName: string;
  note: string;
  onSaved: (note: string) => void;
}) {
  const t = useTranslations("accounts.noteButton");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hasNote = note.trim() !== "";

  function openDialog() {
    setText(note);
    setError("");
    setOpen(true);
  }

  async function save(value: string) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/accounts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: accountId, note: value.trim() }),
      });
      if (!res.ok) {
        setError(await parseSaveError(res, t("saveFailed")));
        return;
      }
      onSaved(value.trim());
      setOpen(false);
    } catch {
      setError(t("networkError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {hasNote ? (
        // GH #523: read the note on hover (or keyboard focus) without
        // opening the editor; a click still opens it.
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={openDialog}
                aria-label={t("editAria", { name: accountName, note })}
                className="shrink-0 me-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-amber-600 transition-colors hover:bg-muted dark:text-amber-400"
              />
            }
          >
            <StickyNote className="h-3.5 w-3.5 fill-amber-200 dark:fill-amber-900" />
          </TooltipTrigger>
          <TooltipContent><bdi>{note}</bdi></TooltipContent>
        </Tooltip>
      ) : (
        <button
          type="button"
          onClick={openDialog}
          title={t("addTitle")}
          aria-label={t("addAria", { name: accountName })}
          className="shrink-0 me-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/50 opacity-0 transition-colors hover:bg-muted hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
        >
          <StickyNote className="h-3.5 w-3.5" />
        </button>
      )}
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("dialogTitle", { name: accountName })}</DialogTitle>
            <DialogDescription>
              {t("dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save(text);
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor={`account-note-${accountId}`}>{t("noteLabel")}</Label>
              <Input
                id={`account-note-${accountId}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t("placeholder")}
                maxLength={500}
                autoFocus
              />
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              {hasNote && (
                <Button type="button" variant="ghost" disabled={saving} onClick={() => void save("")} className="sm:me-auto">
                  {t("clear")}
                </Button>
              )}
              <Button type="button" variant="outline" disabled={saving} onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t("saving") : t("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
