"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getMonthLabel } from "@/lib/currency";
import { useBudgetApi } from "./budget-api";

/** Set what a rollover line carries into a month (a starting balance or a correction). */
export function CarryoverDialog({
  target,
  month,
  currency,
  onClose,
  onSaved,
}: {
  target: { key: string; name: string; carriedIn: number } | null;
  month: string;
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("budgets.carryover");
  const budgetApi = useBudgetApi();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (target) {
      setText(String(target.carriedIn));
      setError("");
    }
  }, [target]);

  async function save(amount: number | null) {
    if (!target) return;
    setBusy(true);
    setError("");
    try {
      await budgetApi.carryover(target.key, month, amount);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={target != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.rich("title", { month: getMonthLabel(month), name: target?.name ?? "", bdi: (c) => <bdi>{c}</bdi> })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {t("intro", { month: getMonthLabel(month) })}
          </p>
          <div>
            <Label>{t("amount", { currency })}</Label>
            <Input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {error && <p className="text-destructive">{error}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={() => void save(null)} disabled={busy} title={t("removeTitle")}>
              {t("remove")}
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose} disabled={busy}>
                {t("cancel")}
              </Button>
              <Button
                onClick={() => {
                  const n = Number(text.replace(/,/g, ""));
                  if (!Number.isFinite(n) || text.trim() === "") {
                    setError(t("enterAmount"));
                    return;
                  }
                  void save(n);
                }}
                disabled={busy}
              >
                {t("save")}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
