"use client";

/**
 * /settings/account — API Key + Privacy & Backup (issue #57).
 * Extracted from the monolith /settings/page.tsx.
 */

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TwoFactorCard } from "@/components/settings/two-factor-card";
import { PasskeysCard } from "@/components/settings/passkeys-card";
import { Key, RefreshCw, Eye, EyeOff, FileText, Check, Shield, Lock, Mail, Download, Upload, AlertTriangle } from "lucide-react";

export default function AccountSettingsPage() {
  const t = useTranslations("settings.account");
  const tc = useTranslations("common");
  // API Key — the raw key is only held in memory on first creation or
  // after a regenerate. On subsequent page loads, `apiKey` stays null
  // because only a hash is stored server-side; the UI shows a "regenerate
  // to view" state in that case.
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [apiKeyLoaded, setApiKeyLoaded] = useState(false);
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [apiKeyCopied, setApiKeyCopied] = useState(false);
  const [apiKeyRegenerating, setApiKeyRegenerating] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState("");

  // Backup / restore
  const [backupStatus, setBackupStatus] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePreview, setRestorePreview] = useState<Record<string, number> | null>(null);
  // Names and notes saved under another account's key (older files only).
  const [restoreUnreadable, setRestoreUnreadable] = useState(0);
  const [restoreBackup, setRestoreBackup] = useState<unknown>(null);
  const [restoreConfirm, setRestoreConfirm] = useState("");
  const [restoreStep, setRestoreStep] = useState(0); // 0=idle, 1=preview, 2=type RESTORE
  const [restoreStatus, setRestoreStatus] = useState("");

  // Current profile — drives the credential cards. `username` is non-null only
  // in managed mode; self-hosted (passphrase) accounts have no user row, so we
  // hide the change-password / change-email forms there.
  const [me, setMe] = useState<{ username: string | null; email: string | null } | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);

  // Change password
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwStatus, setPwStatus] = useState("");
  const [pwError, setPwError] = useState("");
  const [pwSaving, setPwSaving] = useState(false);

  // Change email
  const [newEmail, setNewEmail] = useState("");
  const [emailPw, setEmailPw] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [emailError, setEmailError] = useState("");
  const [emailSaving, setEmailSaving] = useState(false);

  // Load current profile (email + managed-mode gate)
  useEffect(() => {
    fetch("/api/user/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data) setMe({ username: data.username ?? null, email: data.email ?? null }); })
      .catch(() => {})
      .finally(() => setMeLoaded(true));
  }, []);

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError("");
    setPwStatus("");
    if (newPw.length < 12) {
      setPwError(t("pwTooShort"));
      return;
    }
    if (newPw !== confirmPw) {
      setPwError(t("pwMismatch"));
      return;
    }
    setPwSaving(true);
    try {
      const res = await fetch("/api/settings/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: curPw, newPassword: newPw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwError(data.error || t("pwChangeFailed"));
        return;
      }
      setPwStatus(t("pwUpdated"));
      setCurPw("");
      setNewPw("");
      setConfirmPw("");
    } catch {
      setPwError(t("pwChangeFailed"));
    } finally {
      setPwSaving(false);
    }
  }

  async function handleChangeEmail(e: React.FormEvent) {
    e.preventDefault();
    setEmailError("");
    setEmailStatus("");
    setEmailSaving(true);
    try {
      const res = await fetch("/api/settings/change-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail, currentPassword: emailPw }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEmailError(data.error || t("emailChangeFailed"));
        return;
      }
      const saved = data.email ?? newEmail;
      setMe((m) => (m ? { ...m, email: saved } : m));
      setEmailStatus(t("emailVerificationSent", { email: saved }));
      setNewEmail("");
      setEmailPw("");
    } catch {
      setEmailError(t("emailChangeFailed"));
    } finally {
      setEmailSaving(false);
    }
  }

  // Load API key
  useEffect(() => {
    fetch("/api/settings/api-key")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { if (data?.apiKey) setApiKey(data.apiKey); })
      .catch(() => {})
      .finally(() => setApiKeyLoaded(true));
  }, []);

  async function handleRegenerateApiKey() {
    setApiKeyRegenerating(true);
    setApiKeyStatus("");
    try {
      const res = await fetch("/api/settings/api-key", { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        setApiKey(data.apiKey);
        setApiKeyVisible(true);
        setApiKeyStatus(t("apiKeyGenerated"));
      } else {
        setApiKeyStatus(data.error || t("apiKeyRegenFailed"));
      }
    } catch {
      setApiKeyStatus(t("apiKeyRegenKeyFailed"));
    }
    setApiKeyRegenerating(false);
  }

  function handleCopyApiKey() {
    if (!apiKey) return;
    navigator.clipboard.writeText(apiKey);
    setApiKeyCopied(true);
    setTimeout(() => setApiKeyCopied(false), 2000);
  }

  async function handleDownloadBackup() {
    setBackupStatus(t("backupPreparing"));
    try {
      const res = await fetch("/api/data/export");
      if (!res.ok) throw new Error(await res.text());
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const date = new Date().toISOString().slice(0, 10);
      a.download = `finlynq-backup-${date}.json`;
      a.click();
      URL.revokeObjectURL(url);
      // Pictures and saved forecast results give way when the file would be too
      // large to restore (`lib/backup/limits.ts`).
      setBackupStatus(t(res.headers.get("X-Backup-Left-Out") ? "backupDownloadedPartial" : "backupDownloaded"));
    } catch {
      setBackupStatus(t("backupFailed"));
    }
  }

  async function handleRestoreFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setRestoreFile(file);
    setRestorePreview(null);
    setRestoreBackup(null);
    setRestoreStep(0);
    setRestoreStatus("");
    setRestoreConfirm("");
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      setRestoreBackup(parsed);
      // Get preview from server
      const res = await fetch("/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup: parsed, confirm: false }),
      });
      if (!res.ok) {
        const err = await res.json();
        setRestoreStatus(err.error ?? t("restoreInvalidFile"));
        return;
      }
      const data = await res.json();
      setRestorePreview(data.preview);
      setRestoreUnreadable((data.unreadable?.names ?? 0) + (data.unreadable?.texts ?? 0));
      setRestoreStep(1);
    } catch {
      setRestoreStatus(t("restoreParseFailed"));
    }
  }

  async function handleRestoreConfirm() {
    if (restoreConfirm !== "RESTORE") {
      setRestoreStatus(t("restoreTypeToConfirm"));
      return;
    }
    setRestoreStatus(t("restoring"));
    try {
      const res = await fetch("/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup: restoreBackup, confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRestoreStatus(data.error ?? t("restoreFailedShort"));
        return;
      }
      setRestoreStatus(t("restoreComplete"));
      setTimeout(() => window.location.reload(), 1500);
    } catch {
      setRestoreStatus(t("restoreFailed"));
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">{t("subtitle")}</p>
      </div>

      {/* Change Password — managed mode only. */}
      {meLoaded && me?.username && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base">{t("changePasswordTitle")}</CardTitle>
                <CardDescription>{t("changePasswordDescription")}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePassword} className="space-y-3 max-w-sm">
              <div>
                <label className="text-xs font-medium text-muted-foreground">{t("currentPassword")}</label>
                <Input type="password" autoComplete="current-password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">{t("newPassword")}</label>
                <Input type="password" autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
                <p className="text-[11px] text-muted-foreground mt-1">{t("pwHint")}</p>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">{t("confirmNewPassword")}</label>
                <Input type="password" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
              </div>
              {pwError && <p className="text-sm text-destructive">{pwError}</p>}
              {pwStatus && (
                <p className="text-sm text-emerald-600 flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" /> {pwStatus}
                </p>
              )}
              <Button type="submit" disabled={pwSaving || !curPw || !newPw || !confirmPw}>
                {pwSaving ? tc("saving") : t("updatePassword")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Change Email — managed mode only. */}
      {meLoaded && me?.username && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-600">
                <Mail className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base">{t("changeEmailTitle")}</CardTitle>
                <CardDescription>{t("changeEmailDescription")}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              {t.rich("currentEmail", {
                email: me?.email || t("noneSet"),
                b: (chunks) => <span className="font-medium text-foreground"><bdi>{chunks}</bdi></span>,
              })}
            </p>
            <form onSubmit={handleChangeEmail} className="space-y-3 max-w-sm">
              <div>
                <label className="text-xs font-medium text-muted-foreground">{t("newEmail")}</label>
                <Input type="email" autoComplete="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder={t("emailPlaceholder")} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">{t("currentPassword")}</label>
                <Input type="password" autoComplete="current-password" value={emailPw} onChange={(e) => setEmailPw(e.target.value)} />
              </div>
              {emailError && <p className="text-sm text-destructive">{emailError}</p>}
              {emailStatus && (
                <p className="text-sm text-emerald-600 flex items-center gap-1">
                  <Check className="h-3.5 w-3.5" /> {emailStatus}
                </p>
              )}
              <Button type="submit" disabled={emailSaving || !newEmail || !emailPw}>
                {emailSaving ? tc("saving") : t("updateEmail")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Two-factor authentication (GH #500) — managed mode only. */}
      {meLoaded && me?.username && <TwoFactorCard />}

      {/* Passkeys (GH #501) — managed mode only. */}
      {meLoaded && me?.username && <PasskeysCard />}

      {/* API Key */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-600">
              <Key className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{t("apiKeyTitle")}</CardTitle>
              <CardDescription>{t("apiKeyDescription")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={
                !apiKeyLoaded
                  ? tc("loading")
                  : apiKey
                    ? (apiKeyVisible ? apiKey : `${apiKey.slice(0, 6)}${"•".repeat(20)}${apiKey.slice(-4)}`)
                    : "•".repeat(40)
              }
              className="font-mono text-sm flex-1"
            />
            <Button
              variant="outline"
              size="icon"
              onClick={() => setApiKeyVisible(!apiKeyVisible)}
              title={apiKeyVisible ? t("hideKey") : t("showKey")}
              disabled={!apiKey}
            >
              {apiKeyVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={handleCopyApiKey}
              title={t("copyKey")}
              disabled={!apiKey}
            >
              {apiKeyCopied ? <Check className="h-4 w-4 text-emerald-500" /> : <FileText className="h-4 w-4" />}
            </Button>
          </div>
          {apiKey && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {t.rich("apiKeySaveNow", { strong: (chunks) => <strong>{chunks}</strong> })}
            </div>
          )}
          {apiKeyLoaded && !apiKey && (
            <p className="text-xs text-muted-foreground">
              {t("apiKeyOnFile")}
            </p>
          )}
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRegenerateApiKey}
              disabled={apiKeyRegenerating}
            >
              <RefreshCw className={`h-4 w-4 me-1.5 ${apiKeyRegenerating ? "animate-spin" : ""}`} />
              {apiKeyRegenerating ? t("regenerating") : t("regenerateKey")}
            </Button>
            {apiKeyStatus && (
              <p className="text-xs text-muted-foreground">{apiKeyStatus}</p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("apiKeyWarning")}
          </p>
        </CardContent>
      </Card>

      {/* Privacy & Backup */}
      <Card className="border-indigo-200 dark:border-indigo-500/30">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-base">{t("privacyTitle")}</CardTitle>
              <CardDescription>{t("privacyDescription")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* AES-256 reminder */}
          <div className="rounded-xl border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50 dark:bg-indigo-500/8 px-4 py-3 text-sm text-indigo-800 dark:text-indigo-300 flex items-start gap-2.5">
            <Lock className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{t("encryptionNote")}</span>
          </div>

          {/* Download backup */}
          <div>
            <p className="text-sm font-medium text-foreground mb-1.5">{t("downloadTitle")}</p>
            <p className="text-xs text-muted-foreground mb-3">
              {t("downloadHelp")}
            </p>
            <Button variant="outline" onClick={handleDownloadBackup} className="gap-2">
              <Download className="h-4 w-4" />
              {t("downloadButton")}
            </Button>
            {backupStatus && (
              <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
                <Check className="h-3 w-3 text-emerald-500" /> {backupStatus}
              </p>
            )}
          </div>

          <div className="border-t border-border/50" />

          {/* Restore from backup */}
          <div>
            <p className="text-sm font-medium text-foreground mb-1.5">{t("restoreTitle")}</p>
            <p className="text-xs text-muted-foreground mb-3">
              {t("restoreHelp")}
            </p>
            <label className="inline-flex items-center gap-2 cursor-pointer rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted/50 transition-colors">
              <Upload className="h-4 w-4" />
              {t("chooseFile")}
              <input
                type="file"
                accept=".json"
                className="sr-only"
                onChange={handleRestoreFileChange}
              />
            </label>
            {restoreFile && <span className="ms-3 text-xs text-muted-foreground"><bdi>{restoreFile.name}</bdi></span>}

            {/* Preview */}
            {restoreStep >= 1 && restorePreview && (
              <div className="mt-4 rounded-xl border border-border bg-muted/30 p-4 space-y-3">
                <p className="text-sm font-medium text-foreground">{t("backupContents")}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(restorePreview)
                    .filter(([, v]) => v > 0)
                    .map(([key, count]) => (
                      <div key={key} className="flex items-center justify-between rounded-lg bg-background border border-border/60 px-3 py-2">
                        <span className="text-xs text-muted-foreground capitalize">{key.replace(/([A-Z])/g, " $1").trim()}</span>
                        <span className="text-xs font-semibold text-foreground">{count}</span>
                      </div>
                    ))}
                </div>

                {restoreUnreadable > 0 && (
                  <div role="alert" className="rounded-lg border border-rose-300/60 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/8 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-300">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>{t("restoreUnreadable", { count: restoreUnreadable })}</span>
                  </div>
                )}

                <div className="rounded-lg border border-amber-300/60 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/8 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>{t.rich("restoreWarning", { strong: (chunks) => <strong>{chunks}</strong> })}</span>
                </div>

                <div className="flex items-center gap-2">
                  <Input
                    value={restoreConfirm}
                    onChange={(e) => setRestoreConfirm(e.target.value)}
                    placeholder={t("restoreTypeToConfirm")}
                    className="max-w-52 text-sm"
                  />
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={restoreConfirm !== "RESTORE"}
                    onClick={handleRestoreConfirm}
                  >
                    {t("restore")}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { setRestoreStep(0); setRestoreFile(null); setRestoreConfirm(""); setRestoreStatus(""); setRestorePreview(null); }}>
                    {tc("cancel")}
                  </Button>
                </div>
              </div>
            )}

            {restoreStatus && (
              <p className={`text-xs mt-2 flex items-center gap-1 ${restoreStatus === t("restoreComplete") ? "text-emerald-600" : "text-muted-foreground"}`}>
                {restoreStatus === t("restoreComplete") ? <Check className="h-3 w-3 text-emerald-500" /> : <AlertTriangle className="h-3 w-3 text-amber-500" />}
                {restoreStatus}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
