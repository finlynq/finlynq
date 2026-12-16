"use client";

import React, { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface MappingDialogState {
  accountAutoCreateByDefault: boolean;
  categoryAutoCreateByDefault: boolean;
  /** externalAccountId → Finlynq accounts.id. Absent = fall back to default (auto-create if enabled). */
  accountOverrides: Record<string, number>;
  /** externalCategoryId → Finlynq categories.id | null. null = uncategorized. */
  categoryOverrides: Record<string, number | null>;
  transferCategoryId: number | null;
  transferAutoCreateName: string;
  openingBalanceCategoryId: number | null;
  openingBalanceAutoCreateName: string;
  /** ISO YYYY-MM-DD or empty string. */
  startDate: string;
}

interface ProbeSummary {
  external: {
    accounts: Array<{ id: string; name: string; type: string; currency: string; groupName?: string }>;
    categories: Array<{ id: string; name: string; type: string; groupName?: string }>;
  };
  finlynq: {
    accounts: Array<{ id: number; name: string; type: string; currency: string; group: string }>;
    categories: Array<{ id: number; name: string; type: string; group: string }>;
  };
}

interface ConnectorMappingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  probe: ProbeSummary;
  state: MappingDialogState;
  onConfirm: (state: MappingDialogState) => void;
}

// Stored category names the connector auto-creates (data, not UI copy).
const TRANSFERS_NAME = "Transfers"; // i18n-ignore
const OPENING_BALANCE_NAME = "Opening Balance"; // i18n-ignore

export function ConnectorMappingDialog({ open, onOpenChange, probe, state, onConfirm }: ConnectorMappingDialogProps) {
  const t = useTranslations("importFiles");
  const [s, setS] = useState<MappingDialogState>(state);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const finlynqAccountOptions = useMemo(
    () => probe.finlynq.accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.currency})` })),
    [probe.finlynq.accounts],
  );
  const finlynqCategoryOptions = useMemo(
    () => probe.finlynq.categories.map((c) => ({ id: c.id, label: `${c.name} (${c.type})` })),
    [probe.finlynq.categories],
  );
  const accountLabelById = useMemo(() => new Map(finlynqAccountOptions.map((o) => [o.id, o.label])), [finlynqAccountOptions]);
  const categoryLabelById = useMemo(() => new Map(finlynqCategoryOptions.map((o) => [o.id, o.label])), [finlynqCategoryOptions]);

  const renderAccountValue = (raw: unknown): React.ReactNode => {
    const v = typeof raw === "string" ? raw : "";
    if (v === "__auto") return t("connectorMapping.autoCreate");
    if (v === "__skip") return t("shared.fields.skip");
    const n = Number(v);
    return accountLabelById.get(n) ?? v;
  };
  const renderCategoryValue = (raw: unknown): React.ReactNode => {
    const v = typeof raw === "string" ? raw : "";
    if (v === "__auto") return t("connectorMapping.autoCreate");
    if (v === "__none") return t("connectorMapping.leaveUncategorized");
    const n = Number(v);
    return categoryLabelById.get(n) ?? v;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("connectorMapping.title")}</DialogTitle>
          <DialogDescription>
            {t("connectorMapping.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 overflow-y-auto flex-1 pe-1">
          {/* Defaults */}
          <div className="space-y-3 rounded-md border p-3 bg-muted/30">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="accts-auto" className="text-sm">
                {t("connectorMapping.autoCreateAccounts", { count: probe.external.accounts.length })}
              </Label>
              <input
                id="accts-auto"
                type="checkbox"
                checked={s.accountAutoCreateByDefault}
                onChange={(e) => setS({ ...s, accountAutoCreateByDefault: e.target.checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="cats-auto" className="text-sm">
                {t("connectorMapping.autoCreateCategories", { count: probe.external.categories.length })}
              </Label>
              <input
                id="cats-auto"
                type="checkbox"
                checked={s.categoryAutoCreateByDefault}
                onChange={(e) => setS({ ...s, categoryAutoCreateByDefault: e.target.checked })}
              />
            </div>
          </div>

          {/* System categories */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("connectorMapping.transferCategory")}</Label>
              <Select
                value={s.transferCategoryId === null ? "__auto" : String(s.transferCategoryId)}
                onValueChange={(v) => {
                  if (!v || v === "__auto") setS({ ...s, transferCategoryId: null });
                  else setS({ ...s, transferCategoryId: Number(v) });
                }}
              >
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue>{(v: unknown) => (v === "__auto" ? t("connectorMapping.autoCreateNamed", { name: TRANSFERS_NAME }) : renderCategoryValue(v))}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__auto">{t("connectorMapping.autoCreateNamed", { name: TRANSFERS_NAME })}</SelectItem>
                  {finlynqCategoryOptions.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("connectorMapping.openingCategory")}</Label>
              <Select
                value={s.openingBalanceCategoryId === null ? "__auto" : String(s.openingBalanceCategoryId)}
                onValueChange={(v) => {
                  if (!v || v === "__auto") setS({ ...s, openingBalanceCategoryId: null });
                  else setS({ ...s, openingBalanceCategoryId: Number(v) });
                }}
              >
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue>{(v: unknown) => (v === "__auto" ? t("connectorMapping.autoCreateNamed", { name: OPENING_BALANCE_NAME }) : renderCategoryValue(v))}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__auto">{t("connectorMapping.autoCreateNamed", { name: OPENING_BALANCE_NAME })}</SelectItem>
                  {finlynqCategoryOptions.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t("connectorMapping.startDate")}</Label>
            <Input
              type="date"
              value={s.startDate}
              onChange={(e) => setS({ ...s, startDate: e.target.value })}
              className="h-9 text-sm"
            />
          </div>

          {/* Advanced per-row mapping */}
          <div>
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? t("connectorMapping.hideOverrides") : t("connectorMapping.showOverrides")}
            </button>
          </div>

          {showAdvanced && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-medium mb-2">{t("connectorMapping.accounts")}</h3>
                <div className="space-y-1 max-h-64 overflow-y-auto rounded-md border p-2">
                  {probe.external.accounts.map((a) => (
                    <div key={a.id} className="flex items-center gap-2 text-xs">
                      <div className="w-1/2 truncate" title={a.name}>
                        <bdi>{a.name}</bdi>{" "}
                        <span className="text-muted-foreground">
                          ({a.type}/{a.currency})
                        </span>
                      </div>
                      <Select
                        value={
                          s.accountOverrides[a.id] !== undefined
                            ? String(s.accountOverrides[a.id])
                            : s.accountAutoCreateByDefault
                              ? "__auto"
                              : "__skip"
                        }
                        onValueChange={(v) => {
                          const overrides = { ...s.accountOverrides };
                          if (!v || v === "__auto" || v === "__skip") {
                            delete overrides[a.id];
                          } else {
                            overrides[a.id] = Number(v);
                          }
                          setS({ ...s, accountOverrides: overrides });
                        }}
                      >
                        <SelectTrigger className="h-7 text-xs flex-1">
                          <SelectValue>{renderAccountValue}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__auto">{t("connectorMapping.autoCreate")}</SelectItem>
                          {finlynqAccountOptions.map((o) => (
                            <SelectItem key={o.id} value={String(o.id)}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-medium mb-2">{t("connectorMapping.categories")}</h3>
                <div className="space-y-1 max-h-64 overflow-y-auto rounded-md border p-2">
                  {probe.external.categories.map((c) => (
                    <div key={c.id} className="flex items-center gap-2 text-xs">
                      <div className="w-1/2 truncate" title={c.name}>
                        <bdi>{c.name}</bdi>{" "}
                        <span className="text-muted-foreground">({c.type})</span>
                      </div>
                      <Select
                        value={
                          s.categoryOverrides[c.id] === null
                            ? "__none"
                            : s.categoryOverrides[c.id] !== undefined
                              ? String(s.categoryOverrides[c.id])
                              : s.categoryAutoCreateByDefault
                                ? "__auto"
                                : "__none"
                        }
                        onValueChange={(v) => {
                          const overrides = { ...s.categoryOverrides };
                          if (!v || v === "__auto") delete overrides[c.id];
                          else if (v === "__none") overrides[c.id] = null;
                          else overrides[c.id] = Number(v);
                          setS({ ...s, categoryOverrides: overrides });
                        }}
                      >
                        <SelectTrigger className="h-7 text-xs flex-1">
                          <SelectValue>{renderCategoryValue}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__auto">{t("connectorMapping.autoCreate")}</SelectItem>
                          <SelectItem value="__none">{t("connectorMapping.leaveUncategorized")}</SelectItem>
                          {finlynqCategoryOptions.map((o) => (
                            <SelectItem key={o.id} value={String(o.id)}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("shared.cancel")}
          </Button>
          <Button onClick={() => onConfirm(s)}>{t("connectorMapping.previewSync")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
