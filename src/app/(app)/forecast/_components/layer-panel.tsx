"use client";

/**
 * The layer stack editor (plan section 5): ordered list with on/off, move,
 * edit, remove, and "Add layer". Edits a full ScenarioConfig; the page
 * re-runs the engine on every change.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { layerSchema, type ForecastLayer, type LayerKind } from "@/lib/forecast/config";
import type { ForecastLineDef } from "@/lib/forecast/types";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Bot } from "lucide-react";
import { ltrIsolate } from "@/lib/i18n/format-locale";
import { formatPercent } from "@/lib/currency";

type LayersT = ReturnType<typeof useTranslations<"forecast.layers">>;

/** The default name a new layer gets (stored with the scenario, so English); shown translated by useLayerLabel. */
export const KIND_LABEL: Record<LayerKind, string> = {
  budget: "Budget",
  history: "Your history",
  budget_realism: "Budget realism",
  scheduled: "Scheduled payments",
  growth: "Growth / inflation",
  manual: "Manual change",
};

/** Names the app gives layers (the built-in Baseline calls its growth layer "Inflation"). */
const DEFAULT_NAMES: Partial<Record<LayerKind, string[]>> = { growth: ["Inflation"] };

/**
 * A layer's name for display: a name the user typed as it is, a default name
 * (stored in English) in the UI language.
 */
export function useLayerLabel(): (l: { kind: LayerKind; label?: string | null }) => string {
  const t = useTranslations("forecast.layers");
  return (l) => {
    if (!l.label || l.label === KIND_LABEL[l.kind]) return t(`kinds.${l.kind}`);
    if (l.kind === "growth" && DEFAULT_NAMES.growth!.includes(l.label)) return t("inflationName");
    return l.label;
  };
}

const OPS = ["fill", "set", "add", "scale", "floor", "cap", "grow"] as const;
/** A combine operation's name ("Fill blanks only"); unknown ones as they are. */
export function opLabel(op: string, t: LayersT): string {
  return (OPS as readonly string[]).includes(op) ? t(`ops.${op as (typeof OPS)[number]}`) : op;
}

const OPS_FOR: Record<LayerKind, string[]> = {
  budget: ["fill", "set"],
  history: ["fill", "set", "floor"],
  budget_realism: ["scale"],
  scheduled: ["floor", "fill", "add", "set"],
  growth: ["grow"],
  manual: ["set", "add", "scale", "floor", "cap", "fill"],
};

function newLayer(kind: LayerKind): ForecastLayer {
  const id = `${kind}-${Math.random().toString(36).slice(2, 8)}`;
  const base = { id, label: KIND_LABEL[kind], enabled: true, scope: {}, updatedBy: "user" as const };
  const raw =
    kind === "budget" ? { ...base, kind, op: "fill", params: { carryForwardBeyondHorizon: true } }
    : kind === "history" ? { ...base, kind, op: "fill", params: { lookbackMonths: 6, method: "average", seasonal: false } }
    : kind === "budget_realism" ? { ...base, kind, op: "scale", params: { lookbackMonths: 6, minMonths: 2 } }
    : kind === "scheduled" ? { ...base, kind, op: "floor", params: {} }
    : kind === "growth" ? { ...base, kind, op: "grow", scope: { lineTypes: ["expense"] }, params: { ratePct: null, appliesTo: "all" } }
    : { ...base, kind, op: "add", params: { amount: 0 } };
  return layerSchema.parse(raw);
}

function describe(l: ForecastLayer, t: LayersT): string {
  const scope = l.scope?.lineKeys?.length
    ? t("describe.lines", { count: l.scope.lineKeys.length })
    : l.scope?.lineTypes?.length === 1 ? (l.scope.lineTypes[0] === "income" ? t("describe.income") : t("describe.spending"))
    : t("describe.allLines");
  const when = l.from || l.to
    ? t("describe.when", { from: l.from ? ltrIsolate(l.from) : t("describe.start"), to: l.to ? ltrIsolate(l.to) : t("describe.end") })
    : "";
  let what = opLabel(l.op, t);
  if (l.kind === "history") {
    const method = l.params.method === "median" ? t("describe.median") : l.params.method === "average" ? t("describe.average") : String(l.params.method);
    what = t("describe.history", { op: opLabel(l.op, t), method, months: String(l.params.lookbackMonths), seasonal: l.params.seasonal ? "yes" : "no" });
  }
  if (l.kind === "budget_realism") what = t("describe.lastMonths", { months: String(l.params.lookbackMonths) });
  if (l.kind === "growth") {
    what = t("describe.growth", {
      rate: l.params.ratePct == null ? t("describe.inflation") : formatPercent(l.params.ratePct),
      carried: l.params.appliesTo === "carried" ? "yes" : "no",
    });
  }
  if (l.kind === "manual") what = t("describe.manual", { op: opLabel(l.op, t), amount: String(l.params.amount) });
  return t("describe.full", { what, scope, when });
}

export function LayerPanel({
  layers,
  lines,
  onChange,
}: {
  layers: ForecastLayer[];
  lines: ForecastLineDef[];
  onChange: (layers: ForecastLayer[]) => void;
}) {
  const t = useTranslations("forecast.layers");
  const layerLabel = useLayerLabel();
  const [editing, setEditing] = useState<ForecastLayer | null>(null);
  const [isNew, setIsNew] = useState(false);

  const move = (i: number, d: number) => {
    const next = [...layers];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div><h3 className="text-sm font-semibold">{t("title")}</h3><p className="text-xs text-muted-foreground">{t("hint")}</p></div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="h-7 text-xs"><Plus className="h-3.5 w-3.5 me-1" /> {t("addLayer")}</Button>} />
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuGroup>
              {(["history", "budget_realism", "scheduled", "growth", "manual", "budget"] as LayerKind[]).map((k) => (
                <DropdownMenuItem key={k} onClick={() => { setEditing(newLayer(k)); setIsNew(true); }}>
                  <div>
                    <div className="text-sm">{t(`kinds.${k}`)}</div>
                    <div className="text-xs text-muted-foreground">{t(`help.${k}`)}</div>
                  </div>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {layers.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      <ol className="space-y-1.5">
        {layers.map((l, i) => (
          <li key={l.id} className={`flex items-start gap-2 rounded-md border bg-muted/20 px-2.5 py-2 ${l.enabled ? "" : "opacity-60"}`}>
            <input
              type="checkbox"
              className="mt-1"
              aria-label={t("useLayer", { name: layerLabel(l) })}
              checked={l.enabled}
              onChange={(e) => onChange(layers.map((x) => (x.id === l.id ? { ...x, enabled: e.target.checked } : x)))}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium flex items-center gap-1.5">
                <bdi>{layerLabel(l)}</bdi>
                {l.updatedBy === "assistant" && <Bot className="h-3.5 w-3.5 text-muted-foreground" aria-label={t("byAssistant")} />}
              </p>
              <p className="text-xs text-muted-foreground">{t(`kinds.${l.kind}`)}: {describe(l, t)}</p>
            </div>
            <div className="flex shrink-0">
              <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t("moveUp")} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
              <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t("moveDown")} disabled={i === layers.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
              <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={t("editLayer")} onClick={() => { setEditing(l); setIsNew(false); }}><Pencil className="h-3.5 w-3.5" /></Button>
              <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" aria-label={t("removeLayer")} onClick={() => onChange(layers.filter((x) => x.id !== l.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
          </li>
        ))}
      </ol>
      {editing && (
        <LayerDialog
          layer={editing}
          lines={lines}
          title={isNew ? t("addTitle", { kind: t(`kinds.${editing.kind}`).toLowerCase() }) : t("editTitle", { name: layerLabel(editing) })}
          onCancel={() => setEditing(null)}
          onSave={(saved) => {
            onChange(isNew ? [...layers, saved] : layers.map((x) => (x.id === saved.id ? saved : x)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function LayerDialog({
  layer,
  lines,
  title,
  onCancel,
  onSave,
}: {
  layer: ForecastLayer;
  lines: ForecastLineDef[];
  title: string;
  onCancel: () => void;
  onSave: (l: ForecastLayer) => void;
}) {
  const t = useTranslations("forecast.layers");
  // Edited as loose JSON; validated by the layer schema on save.
  const [draft, setDraft] = useState<Record<string, unknown>>(() => JSON.parse(JSON.stringify(layer)));
  const [error, setError] = useState("");
  const params = (draft.params ?? {}) as Record<string, unknown>;
  const scope = (draft.scope ?? {}) as { lineTypes?: string[]; lineKeys?: string[] };
  const setParam = (k: string, v: unknown) => setDraft({ ...draft, params: { ...params, [k]: v } });
  const scopeMode = scope.lineKeys?.length ? "lines" : scope.lineTypes?.length === 1 ? scope.lineTypes[0] : "all";
  const editable = lines.filter((l) => l.type !== "debt");
  const kind = layer.kind;

  const save = () => {
    const cleaned = { ...draft, from: draft.from || undefined, to: draft.to || undefined, updatedBy: "user" };
    const parsed = layerSchema.safeParse(cleaned);
    if (!parsed.success) {
      setError(t("dialog.invalid"));
      return;
    }
    onSave(parsed.data);
  };

  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{t(`help.${kind}`)}</p>
          <div className="space-y-1">
            <Label className="text-xs" htmlFor="ld-label">{t("dialog.name")}</Label>
            <Input id="ld-label" className="h-8" value={String(draft.label ?? "")} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
          </div>
          {OPS_FOR[kind].length > 1 && (
            <div className="space-y-1">
              <Label className="text-xs">{t("dialog.combines")}</Label>
              <Select value={String(draft.op)} onValueChange={(v) => setDraft({ ...draft, op: v ?? "" })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{OPS_FOR[kind].map((o) => <SelectItem key={o} value={o}>{opLabel(o, t)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {kind === "budget" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={params.carryForwardBeyondHorizon !== false} onChange={(e) => setParam("carryForwardBeyondHorizon", e.target.checked)} />
              {t("dialog.carryForward")}
            </label>
          )}
          {(kind === "history" || kind === "budget_realism") && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">{t("dialog.lookback")}</Label>
                <Select value={String(params.lookbackMonths ?? 6)} onValueChange={(v) => setParam("lookbackMonths", Number(v))}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{[3, 6, 12, 24].map((n) => <SelectItem key={n} value={String(n)}>{t("dialog.nMonths", { count: n })}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {kind === "history" ? (
                <div className="space-y-1">
                  <Label className="text-xs">{t("dialog.use")}</Label>
                  <Select value={String(params.method ?? "average")} onValueChange={(v) => setParam("method", v)}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="average">{t("dialog.average")}</SelectItem>
                      <SelectItem value="median">{t("dialog.median")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="ld-min">{t("dialog.minMonths")}</Label>
                  <Input id="ld-min" type="number" min={1} max={24} className="h-8" value={String(params.minMonths ?? 2)} onChange={(e) => setParam("minMonths", Number(e.target.value))} />
                </div>
              )}
              {kind === "history" && (
                <label className="flex items-center gap-2 text-sm col-span-2">
                  <input type="checkbox" checked={!!params.seasonal} onChange={(e) => setParam("seasonal", e.target.checked)} />
                  {t("dialog.seasonal")}
                </label>
              )}
            </div>
          )}
          {kind === "growth" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs" htmlFor="ld-rate">{t("dialog.rate")}</Label>
                <Input id="ld-rate" type="number" step="0.1" className="h-8" value={params.ratePct == null ? "" : String(params.ratePct)} onChange={(e) => setParam("ratePct", num(e.target.value))} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t("dialog.grows")}</Label>
                <Select value={String(params.appliesTo ?? "all")} onValueChange={(v) => setParam("appliesTo", v)}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("dialog.growsAll")}</SelectItem>
                    <SelectItem value="carried">{t("dialog.growsCarried")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          {kind === "manual" && (
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="ld-amount">{draft.op === "scale" ? t("dialog.factor") : t("dialog.amountPerMonth")}</Label>
              <Input id="ld-amount" type="number" step="any" className="h-8" value={String(params.amount ?? 0)} onChange={(e) => setParam("amount", Number(e.target.value))} />
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">{t("dialog.appliesTo")}</Label>
            <Select
              value={scopeMode}
              onValueChange={(v) => setDraft({ ...draft, scope: v === "all" ? {} : v === "lines" ? { lineKeys: scope.lineKeys ?? [] } : { lineTypes: [v] } })}
            >
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("dialog.allLines")}</SelectItem>
                <SelectItem value="income">{t("dialog.incomeLines")}</SelectItem>
                <SelectItem value="expense">{t("dialog.spendingLines")}</SelectItem>
                <SelectItem value="lines">{t("dialog.chosenLines")}</SelectItem>
              </SelectContent>
            </Select>
            {scopeMode === "lines" && (
              <div className="max-h-40 overflow-y-auto rounded border p-2 space-y-1">
                {editable.map((l) => (
                  <label key={l.key} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={scope.lineKeys?.includes(l.key) ?? false}
                      onChange={(e) => {
                        const cur = new Set(scope.lineKeys ?? []);
                        if (e.target.checked) cur.add(l.key); else cur.delete(l.key);
                        setDraft({ ...draft, scope: { lineKeys: [...cur] } });
                      }}
                    />
                    <bdi>{l.label}</bdi> <span className="text-muted-foreground">(<bdi>{l.type === "income" ? t("describe.income") : l.group || t("describe.spending")}</bdi>)</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="ld-from">{t("dialog.fromMonth")}</Label>
              <Input id="ld-from" type="month" className="h-8" value={String(draft.from ?? "")} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs" htmlFor="ld-to">{t("dialog.toMonth")}</Label>
              <Input id="ld-to" type="month" className="h-8" value={String(draft.to ?? "")} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>{t("dialog.cancel")}</Button>
          <Button onClick={save}>{t("dialog.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
