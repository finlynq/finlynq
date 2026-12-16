"use client";

/**
 * /feedback — the user's own feedback threads. Lists their submissions with a
 * status + an unread "New reply" flag; opening a card shows the full thread
 * (original message + replies) with a reply box. Opening a thread marks it read
 * (POST /api/feedback/[id]/read) so the "Your feedback" nav badge clears.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Paperclip, X } from "lucide-react";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { FeedbackAttachmentView } from "@/components/feedback/attachment-view";
import {
  FEEDBACK_ATTACHMENT_MAX_BYTES,
  validateFeedbackAttachment,
} from "@/lib/feedback/attachment";
import { FEEDBACK_STATUSES } from "@/lib/feedback/status";
import type {
  FeedbackMessage,
  FeedbackThread,
  FeedbackThreadSummary,
} from "@shared/types";
import { intlTag } from "@/lib/i18n/format-locale";
import { useTranslations } from "next-intl";

type FeedbackT = ReturnType<typeof useTranslations<"feedbackPage">>;

const FEEDBACK_TYPES = ["bug", "idea", "question", "other"] as const;
const ATTACHMENT_MAX_MB = Math.floor(FEEDBACK_ATTACHMENT_MAX_BYTES / (1024 * 1024));

/** Display label for a ticket type; an unknown type shows as stored. */
function typeLabel(type: string, tr: FeedbackT): string {
  return (FEEDBACK_TYPES as readonly string[]).includes(type)
    ? tr(`types.${type as (typeof FEEDBACK_TYPES)[number]}`)
    : type;
}

/** Display label for a ticket status (codes from lib/feedback/status.ts). */
function statusLabel(status: string, tr: FeedbackT): string {
  return (FEEDBACK_STATUSES as readonly string[]).includes(status)
    ? tr(`statuses.${status as (typeof FEEDBACK_STATUSES)[number]}`)
    : status;
}

function fmtBytes(n: number, tr: FeedbackT): string {
  if (n < 1024) return tr("size.b", { size: String(n) });
  if (n < 1024 * 1024) return tr("size.kb", { size: (n / 1024).toFixed(0) });
  return tr("size.mb", { size: (n / (1024 * 1024)).toFixed(1) });
}

const typeColor: Record<string, string> = {
  bug: "bg-destructive/15 text-destructive",
  idea: "bg-primary/15 text-primary",
  question: "bg-blue-500/15 text-blue-500",
  other: "bg-muted text-muted-foreground",
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString(intlTag(null), {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function Bubble({
  side,
  label,
  at,
  body,
}: {
  side: "left" | "right";
  label: string;
  at: string;
  body: string;
}) {
  return (
    <div className={cn("flex flex-col", side === "right" ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm",
          side === "right" ? "bg-primary/10 text-foreground" : "bg-muted text-foreground",
        )}
      >
        <bdi>{body}</bdi>
      </div>
      <span className="mt-1 text-[10px] text-muted-foreground">
        {label} · {fmt(at)}
      </span>
    </div>
  );
}

function ThreadDialog({
  feedbackId,
  onClose,
}: {
  feedbackId: number | null;
  onClose: () => void;
}) {
  const t = useTranslations("feedbackPage");
  const [thread, setThread] = useState<FeedbackThread | null>(null);
  const [reply, setReply] = useState("");
  const [replyFile, setReplyFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const clearReplyFile = () => {
    setReplyFile(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const onPickReplyFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const f = e.target.files?.[0] ?? null;
    if (!f) {
      clearReplyFile();
      return;
    }
    const check = validateFeedbackAttachment({ filename: f.name, mime: f.type, size: f.size });
    if ("code" in check) {
      setError(t(`attachmentErrors.${check.code}`, { mb: ATTACHMENT_MAX_MB }));
      clearReplyFile();
      return;
    }
    setReplyFile(f);
  };

  useEffect(() => {
    if (feedbackId == null) {
      setThread(null);
      setReply("");
      setReplyFile(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setThread(null);
    setError(null);
    fetch(`/api/feedback/${feedbackId}`)
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load");
        return r.json();
      })
      .then((loaded: FeedbackThread) => {
        if (!cancelled) setThread(loaded);
      })
      .catch(() => {
        if (!cancelled) setError(t("thread.loadError"));
      });
    // Mark read so the nav badge clears on the next navigation.
    fetch(`/api/feedback/${feedbackId}/read`, { method: "POST" }).catch(() => {});
    return () => {
      cancelled = true;
    };
    // `t` is left out on purpose: the thread reloads only when the id changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedbackId]);

  // Scroll to the bottom of the thread whenever it loads or a new message arrives.
  useEffect(() => {
    if (thread) {
      bottomRef.current?.scrollIntoView({ block: "end", behavior: "instant" });
    }
  }, [thread]);

  const send = async () => {
    const body = reply.trim();
    if (!body || feedbackId == null) return;
    setSending(true);
    setError(null);
    try {
      let res: Response;
      if (replyFile) {
        const form = new FormData();
        form.append("body", body);
        form.append("attachment", replyFile);
        res = await fetch(`/api/feedback/${feedbackId}/reply`, {
          method: "POST",
          body: form,
        });
      } else {
        res = await fetch(`/api/feedback/${feedbackId}/reply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body }),
        });
      }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || t("thread.sendFailed"));
      }
      const msg: FeedbackMessage = await res.json();
      setThread((prev) =>
        prev ? { ...prev, messages: [...prev.messages, msg], messageCount: prev.messageCount + 1 } : prev,
      );
      setReply("");
      clearReplyFile();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("thread.sendFailed"));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={feedbackId != null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="capitalize">
            {thread ? t("thread.titleTyped", { type: typeLabel(thread.type, t) }) : t("thread.title")}
          </DialogTitle>
          <DialogDescription>
            {t("thread.description")}
          </DialogDescription>
        </DialogHeader>

        {error && !thread && <p className="text-sm text-destructive">{error}</p>}

        {thread && (
          <>
            <div className="max-h-[50vh] space-y-3 overflow-y-auto pe-1">
              <Bubble side="right" label={t("thread.you")} at={thread.createdAt} body={thread.seed} />
              {thread.attachment && feedbackId != null && (
                <FeedbackAttachmentView
                  attachment={thread.attachment}
                  url={`/api/feedback/${feedbackId}/attachment`}
                  align="right"
                />
              )}
              {thread.messages.map((m) => (
                <div key={m.id} className="space-y-1">
                  <Bubble
                    side={m.authorRole === "user" ? "right" : "left"}
                    label={m.authorRole === "user" ? t("thread.you") : t("thread.team")}
                    at={m.createdAt}
                    body={m.body}
                  />
                  {m.attachment && feedbackId != null && (
                    <FeedbackAttachmentView
                      attachment={m.attachment}
                      url={`/api/feedback/${feedbackId}/attachment?messageId=${m.id}`}
                      align={m.authorRole === "user" ? "right" : "left"}
                    />
                  )}
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
            <div className="space-y-2">
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items ?? []);
                  const imageItem = items.find(
                    (item) => item.kind === "file" && item.type.startsWith("image/"),
                  );
                  if (!imageItem) return; // non-image paste → let browser handle normally
                  const blob = imageItem.getAsFile();
                  if (!blob) return;
                  const pasted = new File(
                    [blob],
                    `screenshot-${Date.now()}.${blob.type.split("/")[1] ?? "png"}`,
                    { type: blob.type },
                  );
                  setError(null);
                  const check = validateFeedbackAttachment({
                    filename: pasted.name,
                    mime: pasted.type,
                    size: pasted.size,
                  });
                  if ("code" in check) {
                    setError(t(`attachmentErrors.${check.code}`, { mb: ATTACHMENT_MAX_MB }));
                    clearReplyFile();
                    return;
                  }
                  setReplyFile(pasted);
                }}
                rows={3}
                maxLength={4000}
                placeholder={t("thread.replyPlaceholder")}
                className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <input
                ref={fileRef}
                type="file"
                onChange={onPickReplyFile}
                className="hidden"
              />
              <div className="flex items-center gap-2">
                {replyFile ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border px-2 py-1 text-xs">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate"><bdi>{replyFile.name}</bdi></span>
                    <span className="shrink-0 text-muted-foreground">{fmtBytes(replyFile.size, t)}</span>
                    <button
                      type="button"
                      onClick={clearReplyFile}
                      aria-label={t("thread.removeAttachment")}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileRef.current?.click()}
                  >
                    <Paperclip className="h-4 w-4" /> {t("thread.attach")}
                  </Button>
                )}
                <Button
                  className="ms-auto"
                  onClick={send}
                  disabled={sending || !reply.trim()}
                >
                  {sending ? t("thread.sending") : t("thread.send")}
                </Button>
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function FeedbackPage() {
  const t = useTranslations("feedbackPage");
  const [items, setItems] = useState<FeedbackThreadSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [sendOpen, setSendOpen] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const res = await fetch("/api/feedback");
      if (!res.ok) throw new Error("Failed to load");
      const list = await res.json();
      setItems(Array.isArray(list) ? list : []);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        <Button onClick={() => setSendOpen(true)}>{t("sendFeedback")}</Button>
      </div>

      {error && <p className="mb-4 text-sm text-destructive">{t("loadError")}</p>}

      {items && items.length === 0 && !error && (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          {t("empty")}
          <div className="mt-3">
            <Button onClick={() => setSendOpen(true)}>{t("sendFeedback")}</Button>
          </div>
        </Card>
      )}

      <div className="space-y-3">
        {items?.map((item) => (
          <Card
            key={item.id}
            onClick={() => setOpenId(item.id)}
            className="cursor-pointer p-4 transition-colors hover:bg-muted/40"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={typeColor[item.type] ?? typeColor.other}>{typeLabel(item.type, t)}</Badge>
              <Badge variant="outline" className="capitalize">
                {statusLabel(item.status, t)}
              </Badge>
              {item.unread && <Badge className="bg-primary/15 text-primary">{t("newReply")}</Badge>}
              <span className="ms-auto text-xs text-muted-foreground">
                {fmt(item.lastMessageAt)}
              </span>
            </div>
            <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
              <bdi>{item.lastMessagePreview}</bdi>
            </p>
            {item.messageCount > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("replyCount", { count: item.messageCount })}
              </p>
            )}
          </Card>
        ))}
      </div>

      <ThreadDialog
        feedbackId={openId}
        onClose={() => {
          setOpenId(null);
          load();
        }}
      />
      <FeedbackDialog
        open={sendOpen}
        onOpenChange={(v) => {
          setSendOpen(v);
          if (!v) load();
        }}
      />
    </div>
  );
}
