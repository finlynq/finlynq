"use client";

/**
 * Email tab for /import (Epic C1) — account-agnostic.
 *
 * Lists the user's inbound emails (turned into transactions from a body parse
 * or an attachment), with an action badge each. Opening a row fetches the
 * decrypted body and renders it in a SANDBOXED iframe (no allow-scripts —
 * the body is attacker-controlled). `needs_review` body rows get an inline
 * account + category picker → Record / Discard. Every row can be deleted
 * (local + Mailpit DELETE).
 *
 * Loading the tab fires the DEK-bearing sweep server-side (the GET), so an
 * email that matches an auto-rule flips to "Recorded" on open.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Trash2, RefreshCw, Mail, Wand2 } from "lucide-react";
import { safeAccountName, safeName } from "@/lib/safe-name";
import { formatCurrency } from "@/lib/currency";
import { buildTxDrillUrl } from "@/lib/transactions/drill-url";
import { EmailRuleDialog } from "./email-rule-dialog";
import { intlTag } from "@/lib/i18n/format-locale";

type Action =
  | "pending"
  | "auto_recorded"
  | "duplicate_skipped"
  | "needs_review"
  | "unparseable"
  | "discarded"
  | "manually_recorded";

interface EmailInboxItem {
  id: string;
  fromAddress: string | null;
  subject: string | null;
  receivedAt: string;
  /** Scheduled purge date derived from the user's live retention window. */
  nextPurgeAt?: string | null;
  action: Action;
  sourceKind: "attachment" | "body";
  parseConfidence: "high" | "low" | null;
  matchedRuleId: number | null;
  recordedTransactionId: number | null;
  stagedImportId: string | null;
  candidate: { date: string; amount: number; currency: string; payee: string } | null;
}

interface BodyCandidate {
  date: string;
  amount: number;
  currency: string;
  payee: string;
  last4?: string | null;
}
interface BodySignals {
  detectedAmounts: { value: number; currency: string }[];
  multipleAmounts: boolean;
  dateAmbiguous: boolean;
  usedFallbackDate: boolean;
  signExplicit: boolean;
  last4: string | null;
}

interface EmailInboxDetail {
  id: string;
  fromAddress: string | null;
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  receivedAt: string;
  action: Action;
  sourceKind: "attachment" | "body";
  candidate?: BodyCandidate | null;
  signals?: BodySignals | null;
  /** A rule matched this waiting email; why it wasn't recorded. */
  heldByRule?: {
    ruleId: number;
    ruleName: string;
    mode: "auto" | "review";
    accountId: number;
    canRecord: boolean;
    duplicate: { transactionId: number; date: string; amount: number; payee: string | null } | null;
  } | null;
}

interface AccountOpt {
  id: number;
  name: string | null;
  alias?: string | null;
  currency: string;
  isInvestment?: boolean;
  archived?: boolean;
}
interface CategoryOpt {
  id: number;
  name: string | null;
  type: string;
}

const BADGE: Record<Action, { label: string; cls: string }> = {
  pending: { label: "Pending", cls: "bg-muted text-muted-foreground" },
  needs_review: { label: "Needs review", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200" },
  auto_recorded: { label: "Auto-recorded", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
  manually_recorded: { label: "Recorded", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" },
  duplicate_skipped: { label: "Duplicate", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200" },
  unparseable: { label: "Unparseable", cls: "bg-muted text-muted-foreground" },
  discarded: { label: "Discarded", cls: "bg-muted text-muted-foreground line-through" },
};

export function InboxEmailTab() {
  const [items, setItems] = useState<EmailInboxItem[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [categories, setCategories] = useState<CategoryOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Booked, but the sign is unusual for the category (advisory, 2026-10-15).
  const [notice, setNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EmailInboxDetail | null>(null);
  const [acting, setActing] = useState(false);
  // Per-row record-picker selections.
  const [pickAccount, setPickAccount] = useState<number | null>(null);
  const [pickCategory, setPickCategory] = useState<number | null>(null);
  // Per-email manual overrides (seeded from the parsed candidate on open).
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editPayee, setEditPayee] = useState("");
  // The email a "Create rule" dialog is open for (fromEmail mode).
  const [ruleEmail, setRuleEmail] = useState<EmailInboxItem | null>(null);
  // Set when a record attempt hit the strict ledger-duplicate hold-back. Offers
  // "Record anyway" (re-PATCH with force:true).
  const [dupPrompt, setDupPrompt] = useState<{ id: string; txId: number | null } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [emailsRes, acctRes, catRes] = await Promise.all([
        fetch("/api/import/email-inbox"),
        fetch("/api/accounts"),
        fetch("/api/categories"),
      ]);
      if (!emailsRes.ok) throw new Error(`emails: ${emailsRes.status}`);
      setItems(await emailsRes.json());
      if (acctRes.ok) setAccounts(await acctRes.json());
      if (catRes.ok) setCategories(await catRes.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openRow = useCallback(
    async (id: string) => {
      if (openId === id) {
        setOpenId(null);
        setDetail(null);
        return;
      }
      setOpenId(id);
      setDetail(null);
      setPickAccount(null);
      setPickCategory(null);
      setDupPrompt(null);
      // Seed the per-email manual-edit inputs from the parsed candidate.
      const it = items.find((x) => x.id === id);
      setEditAmount(it?.candidate ? String(it.candidate.amount) : "");
      setEditDate(it?.candidate?.date ?? "");
      setEditPayee(it?.candidate?.payee ?? "");
      try {
        const res = await fetch(`/api/import/email-inbox/${id}`);
        if (res.ok) setDetail(await res.json());
      } catch {
        /* ignore — body just won't render */
      }
    },
    [openId, items],
  );

  const record = useCallback(
    async (id: string, opts?: { force?: boolean }) => {
      if (pickAccount == null || pickCategory == null) return;
      setActing(true);
      try {
        const it = items.find((x) => x.id === id);
        const body: Record<string, unknown> = {
          action: "record",
          accountId: pickAccount,
          categoryId: pickCategory,
        };
        if (opts?.force) body.force = true;
        // Per-email manual corrections — send only what the user changed from
        // the parse (unchanged fields stay omitted → the candidate is used).
        if (it?.candidate) {
          const amt = parseFloat(editAmount);
          if (!Number.isNaN(amt) && amt !== it.candidate.amount) body.amount = amt;
          if (editDate && editDate !== it.candidate.date) body.date = editDate;
          if (editPayee.trim() && editPayee.trim() !== it.candidate.payee) {
            body.payee = editPayee.trim();
          }
        }
        const res = await fetch(`/api/import/email-inbox/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const b = await res.json().catch(() => ({}));
        if (!res.ok && b.action !== "possible_duplicate") {
          throw new Error(b.code ? `${b.error} (${b.code})` : (b.error ?? `HTTP ${res.status}`));
        }
        // Strict ledger-duplicate hold-back — not recorded. Keep the row open
        // and surface "Record anyway".
        if (b.action === "possible_duplicate") {
          setDupPrompt({ id, txId: b.duplicateOfTransactionId ?? null });
          return;
        }
        setDupPrompt(null);
        setNotice(b.warning ? `Recorded. ${b.warning}` : null);
        setOpenId(null);
        setDetail(null);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setActing(false);
      }
    },
    [pickAccount, pickCategory, editAmount, editDate, editPayee, items, load],
  );

  // Record with the rule that matched the email (its account, category,
  // payee rename…). `force` books it over a possible-duplicate hold.
  const recordWithRule = useCallback(
    async (id: string, force: boolean) => {
      setActing(true);
      try {
        const res = await fetch(`/api/import/email-inbox/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "record_rule", force }),
        });
        const b = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(b.code ? `${b.error} (${b.code})` : (b.error ?? `HTTP ${res.status}`));
        }
        if (b.action === "possible_duplicate") {
          // Held after all: reload the detail so the hold and its button show.
          const d = await fetch(`/api/import/email-inbox/${id}`);
          if (d.ok) setDetail(await d.json());
          return;
        }
        setNotice(b.warning ? `Recorded. ${b.warning}` : null);
        setOpenId(null);
        setDetail(null);
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setActing(false);
      }
    },
    [load],
  );

  const discard = useCallback(
    async (id: string) => {
      setActing(true);
      try {
        await fetch(`/api/import/email-inbox/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "discard" }),
        });
        setOpenId(null);
        setDetail(null);
        await load();
      } finally {
        setActing(false);
      }
    },
    [load],
  );

  const remove = useCallback(
    async (id: string) => {
      setActing(true);
      try {
        await fetch(`/api/import/email-inbox/${id}`, { method: "DELETE" });
        if (openId === id) {
          setOpenId(null);
          setDetail(null);
        }
        await load();
      } finally {
        setActing(false);
      }
    },
    [load, openId],
  );

  const recordableAccounts = useMemo(
    () => accounts.filter((a) => !a.archived && a.isInvestment !== true),
    [accounts],
  );

  const srcDoc = useMemo(() => {
    if (!detail?.bodyHtml) return null;
    return `<!doctype html><html><head><meta charset="utf-8"></head><body style="font:13px -apple-system,sans-serif;margin:12px">${detail.bodyHtml}</body></html>`;
  }, [detail]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Transactions emailed to your import address. Body emails matching an
          email rule auto-record; the rest wait here for review.
        </p>
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 whitespace-pre-line dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Mail className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No emails yet. Forward a bank alert or statement to your import
              address and it&apos;ll show up here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((it) => {
            const badge = BADGE[it.action];
            const isOpen = openId === it.id;
            const canRecord =
              it.action === "needs_review" && it.sourceKind === "body";
            return (
              <Card key={it.id} className={isOpen ? "ring-1 ring-primary/30" : ""}>
                <CardContent className="py-3 space-y-2">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-start"
                      onClick={() => void openRow(it.id)}
                    >
                      <div className="flex items-center gap-2">
                        <Badge className={`${badge.cls} border-transparent`}>
                          {badge.label}
                        </Badge>
                        <span className="text-sm font-medium truncate">
                          {it.subject || "(no subject)"}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="truncate">{it.fromAddress || "(unknown sender)"}</span>
                        <span>·</span>
                        <span>{new Date(it.receivedAt).toLocaleDateString(intlTag(null))}</span>
                        {it.nextPurgeAt && (
                          <>
                            <span>·</span>
                            <span title="When this email is automatically deleted, based on your retention setting">
                              purges {new Date(it.nextPurgeAt).toLocaleDateString(intlTag(null))}
                            </span>
                          </>
                        )}
                        {it.candidate && (
                          <>
                            <span>·</span>
                            <span className="font-medium text-foreground">
                              {formatCurrency(it.candidate.amount, it.candidate.currency)}
                            </span>
                            <span className="truncate">{it.candidate.payee}</span>
                          </>
                        )}
                        {it.action === "needs_review" && it.matchedRuleId != null && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700 dark:text-amber-300">rule matched</span>
                          </>
                        )}
                      </div>
                    </button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground hover:text-rose-600"
                      onClick={() => void remove(it.id)}
                      disabled={acting}
                      title="Delete email"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  {isOpen && (
                    <div className="space-y-3 border-t pt-3">
                      {it.sourceKind === "attachment" && (
                        <p className="text-xs text-muted-foreground">
                          This email carried an attachment. Its rows are staged —
                          review them in the Staging tab for the relevant account.
                        </p>
                      )}

                      <div className="border rounded-lg overflow-hidden bg-background">
                        {srcDoc ? (
                          <iframe
                            title="Email body"
                            sandbox="allow-same-origin"
                            srcDoc={srcDoc}
                            className="w-full h-[320px] bg-white"
                          />
                        ) : detail?.bodyText ? (
                          <pre className="p-3 text-xs whitespace-pre-wrap max-h-[320px] overflow-auto font-mono">
                            {detail.bodyText}
                          </pre>
                        ) : (
                          <p className="p-6 text-sm text-muted-foreground text-center">
                            {detail ? "(no body content)" : "Loading…"}
                          </p>
                        )}
                      </div>

                      {it.sourceKind === "body" && detail?.candidate && (
                        <div className="rounded-lg border p-3 space-y-1.5 text-sm">
                          <p className="text-xs font-medium text-muted-foreground">
                            What we identified
                          </p>
                          <div className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-1">
                            <span className="text-xs text-muted-foreground">Amount</span>
                            <span>
                              <span className="font-medium">
                                {formatCurrency(detail.candidate.amount, detail.candidate.currency)}
                              </span>
                              <span className="ms-2 text-xs text-muted-foreground">
                                {detail.candidate.amount < 0 ? "outflow" : "inflow"}
                                {detail.signals && !detail.signals.signExplicit ? " · sign assumed" : ""}
                                {detail.candidate.last4 ? ` · card ending ${detail.candidate.last4}` : ""}
                              </span>
                            </span>
                            <span className="text-xs text-muted-foreground">Payee</span>
                            <span className="truncate">{detail.candidate.payee}</span>
                            <span className="text-xs text-muted-foreground">Date</span>
                            <span>
                              {detail.candidate.date}
                              {detail.signals?.usedFallbackDate && (
                                <span className="ms-2 text-xs text-muted-foreground">
                                  · from received date (none in body)
                                </span>
                              )}
                              {detail.signals?.dateAmbiguous && (
                                <span className="ms-2 text-xs text-muted-foreground">· ambiguous DD/MM</span>
                              )}
                            </span>
                          </div>
                          {(() => {
                            const s = detail.signals;
                            if (!s) return null;
                            const reasons: string[] = [];
                            if (s.multipleAmounts)
                              reasons.push(
                                `multiple amounts found (${s.detectedAmounts
                                  .map((a) => formatCurrency(a.value, a.currency))
                                  .join(", ")})`,
                              );
                            if (s.usedFallbackDate) reasons.push("no date in the email — used the received date");
                            if (s.dateAmbiguous) reasons.push("ambiguous date format (DD/MM vs MM/DD)");
                            if (!s.signExplicit) reasons.push("spend/deposit not stated — assumed an expense");
                            if (detail.candidate?.payee === "Unknown") reasons.push("couldn't identify a payee");
                            if (reasons.length === 0) return null;
                            return (
                              <div className="mt-1.5 border-t pt-1.5 text-xs text-amber-700 dark:text-amber-300">
                                <span className="font-medium">Why this needs review:</span>
                                <ul className="ms-4 list-disc">
                                  {reasons.map((r) => (
                                    <li key={r}>{r}</li>
                                  ))}
                                </ul>
                              </div>
                            );
                          })()}
                          {canRecord && (
                            <div className="pt-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="gap-1.5"
                                onClick={() => setRuleEmail(it)}
                              >
                                <Wand2 className="h-3.5 w-3.5" /> Create rule from this email
                              </Button>
                            </div>
                          )}
                        </div>
                      )}

                      {canRecord && detail?.heldByRule && (() => {
                        const h = detail.heldByRule;
                        if (!h) return null;
                        const acct = accounts.find((a) => a.id === h.accountId);
                        if (h.duplicate) {
                          const d = h.duplicate;
                          const ccy = acct?.currency ?? detail.candidate?.currency ?? "USD";
                          return (
                            <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                              <p>
                                Rule &ldquo;{h.ruleName}&rdquo; matched, but this wasn&apos;t recorded:
                                it looks like a duplicate of{" "}
                                <a
                                  href={buildTxDrillUrl({ id: String(d.transactionId) })}
                                  className="font-medium underline"
                                >
                                  {d.payee || `transaction #${d.transactionId}`}{" "}
                                  {formatCurrency(d.amount, ccy)} on {d.date}
                                </a>
                                {acct ? ` in ${safeAccountName(acct)}` : ""}. Only the amount and a
                                date within 4 days are compared, so a separate purchase of the same
                                amount is held too.
                              </p>
                              <div className="mt-2 flex gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void recordWithRule(it.id, true)}
                                  disabled={acting}
                                >
                                  Record anyway
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void discard(it.id)}
                                  disabled={acting}
                                >
                                  Discard
                                </Button>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div className="rounded-md border p-2.5 text-xs text-muted-foreground">
                            <p>
                              Rule &ldquo;{h.ruleName}&rdquo; matched.{" "}
                              {!h.canRecord
                                ? "It has no category, so it can't record on its own: pick one below."
                                : h.mode === "review"
                                  ? "It's set to wait for your click."
                                  : "It wasn't recorded automatically."}
                            </p>
                            {h.canRecord && (
                              <div className="mt-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void recordWithRule(it.id, false)}
                                  disabled={acting}
                                >
                                  Record with this rule
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {canRecord && (
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Account</label>
                            <Select
                              value={pickAccount != null ? String(pickAccount) : ""}
                              onValueChange={(v) => setPickAccount(v ? parseInt(v, 10) : null)}
                            >
                              <SelectTrigger className="w-[200px] h-9">
                                {/* Explicit render — base-ui SelectValue otherwise
                                 *  shows the raw account id, not the name. */}
                                <SelectValue placeholder="Pick account">
                                  {pickAccount != null
                                    ? (() => {
                                        const a = recordableAccounts.find((x) => x.id === pickAccount);
                                        return a ? `${safeAccountName(a)} · ${a.currency}` : "Pick account";
                                      })()
                                    : "Pick account"}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {recordableAccounts.map((a) => (
                                  <SelectItem key={a.id} value={String(a.id)}>
                                    {safeAccountName(a)} · {a.currency}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Category</label>
                            <Select
                              value={pickCategory != null ? String(pickCategory) : ""}
                              onValueChange={(v) => setPickCategory(v ? parseInt(v, 10) : null)}
                            >
                              <SelectTrigger className="w-[200px] h-9">
                                <SelectValue placeholder="Pick category">
                                  {pickCategory != null
                                    ? safeName(
                                        categories.find((c) => c.id === pickCategory)?.name ?? null,
                                        "category",
                                        pickCategory,
                                      )
                                    : "Pick category"}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {categories.map((c) => (
                                  <SelectItem key={c.id} value={String(c.id)}>
                                    {safeName(c.name, "category", c.id)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Amount</label>
                            <input
                              type="number"
                              step="0.01"
                              className="h-9 w-[110px] rounded-md border bg-background px-2 text-sm"
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Date</label>
                            <input
                              type="date"
                              className="h-9 w-[150px] rounded-md border bg-background px-2 text-sm"
                              value={editDate}
                              onChange={(e) => setEditDate(e.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">Payee</label>
                            <input
                              className="h-9 w-[160px] rounded-md border bg-background px-2 text-sm"
                              value={editPayee}
                              onChange={(e) => setEditPayee(e.target.value)}
                            />
                          </div>
                          <Button
                            size="sm"
                            onClick={() => void record(it.id)}
                            disabled={acting || pickAccount == null || pickCategory == null}
                          >
                            Record
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void discard(it.id)}
                            disabled={acting}
                          >
                            Discard
                          </Button>
                        </div>
                      )}

                      {canRecord && dupPrompt?.id === it.id && (
                        <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                          <p>
                            Possible duplicate of an existing transaction
                            {dupPrompt.txId != null ? ` (#${dupPrompt.txId})` : ""} on this account
                            (same amount, near date). Not recorded.
                          </p>
                          <div className="mt-2 flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void record(it.id, { force: true })}
                              disabled={acting}
                            >
                              Record anyway
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void discard(it.id)}
                              disabled={acting}
                            >
                              Discard
                            </Button>
                          </div>
                        </div>
                      )}

                      {it.recordedTransactionId != null && (
                        <p className="text-xs text-emerald-700 dark:text-emerald-300">
                          Recorded as transaction #{it.recordedTransactionId}.
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {ruleEmail && (
        <EmailRuleDialog
          key={ruleEmail.id}
          open
          onOpenChange={(o) => {
            if (!o) setRuleEmail(null);
          }}
          accounts={accounts}
          categories={categories}
          mode="fromEmail"
          initial={{
            name: ruleEmail.fromAddress ?? "Email rule",
            conditions: [
              { field: "sender", op: "contains", value: ruleEmail.fromAddress ?? "" },
            ],
            accountId: pickAccount,
            categoryId: pickCategory,
          }}
          fromEmail={{
            emailId: ruleEmail.id,
            candidate: ruleEmail.candidate,
            receivedAt: ruleEmail.receivedAt,
          }}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
