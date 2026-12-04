"use client";

/**
 * Two-factor authentication card on Settings → Account (GH #500).
 *
 * Off: Set up → QR code + setup key → code + current password → on, and the
 * ten recovery codes are shown once.
 * On: recovery codes left, New recovery codes, Turn off (each asks for the
 * current password and a code; a recovery code works in place of the
 * authenticator code, so a lost phone is recoverable).
 *
 * Everything goes through /api/auth/mfa/setup, which needs a live browser
 * sign-in (never an API key).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShieldCheck, Check, Copy, Download, AlertTriangle } from "lucide-react";
import { DEK_LOCKED_MESSAGE } from "@/lib/save-error";

type Status = { mfaEnabled: boolean; recoveryCodesRemaining: number };
type Mode = "idle" | "enroll" | "disable" | "regenerate";

/** SVG path for a QR code: one square per dark module. Pure. */
export function qrPath(text: string): { path: string; size: number } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let path = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
    }
  }
  return { path, size: n };
}

function QrCode({ text }: { text: string }) {
  const { path, size } = useMemo(() => qrPath(text), [text]);
  const quiet = 4;
  return (
    // Always dark on white, whatever the theme: phone cameras need it.
    <svg
      role="img"
      aria-label="QR code for your authenticator app"
      viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`}
      className="h-44 w-44 rounded-lg bg-white"
      shapeRendering="crispEdges"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/auth/mfa/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      res.status === 423 ? DEK_LOCKED_MESSAGE : data.error || "Something went wrong. Please try again.";
    throw new Error(message);
  }
  return data;
}

export function TwoFactorCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [secret, setSecret] = useState("");
  const [uri, setUri] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/mfa/setup");
      if (!res.ok) throw new Error();
      setStatus(await res.json());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function reset(next: Mode = "idle") {
    setMode(next);
    setCode("");
    setPassword("");
    setError("");
    setSecret("");
    setUri("");
  }

  async function startEnroll() {
    setError("");
    setBusy(true);
    try {
      const data = await post({ action: "generate" });
      reset("enroll");
      setSecret(data.secret);
      setUri(data.uri);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      if (mode === "enroll") {
        const data = await post({ action: "enable", secret, code: code.trim(), currentPassword: password });
        setCodes(data.recoveryCodes ?? []);
      } else if (mode === "regenerate") {
        const data = await post({ action: "regenerate_recovery_codes", code: code.trim(), currentPassword: password });
        setCodes(data.recoveryCodes ?? []);
      } else if (mode === "disable") {
        await post({ action: "disable", code: code.trim(), currentPassword: password });
      }
      reset();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard refused: the codes are still on screen and downloadable.
    }
  }

  function downloadCodes() {
    if (!codes) return;
    const text = `Finlynq recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "finlynq-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const enabled = status?.mfaEnabled === true;
  const enrolling = mode === "enroll";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-base">Two-factor authentication</CardTitle>
            <CardDescription>Ask for a code from an authenticator app when you sign in</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadFailed && (
          <p className="text-sm text-destructive">
            Could not load your two-factor status.{" "}
            <button type="button" className="underline" onClick={() => void load()}>
              Try again
            </button>
          </p>
        )}

        {status && !codes && (
          <p className="text-sm">
            Status:{" "}
            <span className={enabled ? "font-medium text-emerald-600" : "font-medium text-foreground"}>
              {enabled ? "On" : "Off"}
            </span>
            {enabled && (
              <span className="text-muted-foreground">
                {" "}
                · {status.recoveryCodesRemaining} recovery{" "}
                {status.recoveryCodesRemaining === 1 ? "code" : "codes"} left
              </span>
            )}
          </p>
        )}

        {enabled && !codes && status!.recoveryCodesRemaining <= 2 && mode === "idle" && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            You are almost out of recovery codes. Make new ones so you can still get in if you lose your authenticator.
          </p>
        )}

        {/* Recovery codes, shown once */}
        {codes && (
          <div className="space-y-3">
            <p className="text-sm font-medium">Save your recovery codes</p>
            <p className="text-xs text-muted-foreground">
              Each code signs you in once if you cannot use your authenticator. They are shown only now, and any
              earlier codes have stopped working.
            </p>
            <ul className="grid max-w-sm grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-border bg-muted/40 p-3 font-mono text-sm">
              {codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={copyCodes}>
                {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={downloadCodes}>
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Download
              </Button>
              <Button type="button" size="sm" onClick={() => setCodes(null)}>
                I have saved them
              </Button>
            </div>
          </div>
        )}

        {/* Idle actions */}
        {status && !codes && mode === "idle" && (
          <div className="flex flex-wrap gap-2">
            {!enabled && (
              <Button type="button" onClick={startEnroll} disabled={busy}>
                {busy ? "Starting…" : "Set up"}
              </Button>
            )}
            {enabled && (
              <>
                <Button type="button" variant="outline" onClick={() => reset("regenerate")}>
                  New recovery codes
                </Button>
                <Button type="button" variant="outline" onClick={() => reset("disable")}>
                  Turn off
                </Button>
              </>
            )}
          </div>
        )}
        {mode === "idle" && error && <p className="text-sm text-destructive">{error}</p>}

        {/* Enroll / disable / regenerate form */}
        {!codes && mode !== "idle" && (
          <form onSubmit={submit} className="max-w-sm space-y-3">
            {enrolling && (
              <>
                <p className="text-sm">
                  1. Scan this with your authenticator app, or type the setup key into it.
                </p>
                {uri && <QrCode text={uri} />}
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Setup key</label>
                  <p className="break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs select-all">
                    {secret}
                  </p>
                </div>
                <p className="text-sm">2. Enter the 6-digit code the app shows.</p>
              </>
            )}
            {mode === "disable" && (
              <p className="text-sm text-muted-foreground">
                Signing in will need only your password again. Your recovery codes stop working.
              </p>
            )}
            {mode === "regenerate" && (
              <p className="text-sm text-muted-foreground">
                You get ten new codes and the old ones stop working.
              </p>
            )}
            <div>
              <label htmlFor="mfa-code" className="text-xs font-medium text-muted-foreground">
                {enrolling ? "Code from the app" : "Authenticator code or a recovery code"}
              </label>
              <Input
                id="mfa-code"
                autoComplete="one-time-code"
                inputMode={enrolling ? "numeric" : "text"}
                maxLength={enrolling ? 6 : 40}
                value={code}
                onChange={(e) => setCode(enrolling ? e.target.value.replace(/\D/g, "") : e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="mfa-password" className="text-xs font-medium text-muted-foreground">
                Current password
              </label>
              <Input
                id="mfa-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || code.trim().length < 6 || !password}>
                {busy
                  ? "Saving…"
                  : enrolling
                    ? "Turn on"
                    : mode === "disable"
                      ? "Turn off"
                      : "Make new codes"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => reset()} disabled={busy}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
