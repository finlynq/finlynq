"use client";

/**
 * Passkeys card on Settings → Account (GH #501).
 *
 * Add a passkey (asks for the current password, then the device prompt), then
 * it is set up to unlock the data: everywhere the passkey syncs when the
 * authenticator supports PRF, otherwise on this browser only. Each passkey can
 * be renamed or removed, and this browser's unlock can be turned on or off.
 */

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Fingerprint, Pencil, Trash2, Check } from "lucide-react";
import { dekLockedMessage } from "@/lib/save-error";
import { DEMO_PASSKEY_MESSAGE } from "@/lib/auth/demo-accounts";
import {
  enablePasskeyUnlock,
  isPasskeyCancel,
  passkeysSupported,
  registerPasskey,
  type UnlockOutcome,
} from "@/lib/auth/passkey-client";
import { intlTag } from "@/lib/i18n/format-locale";
import { localizedServerText } from "@/lib/i18n/server-message";

type Passkey = {
  id: number;
  name: string;
  backedUp: boolean;
  unlocksEverywhere: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

type PasskeyMsg = (key: "never" | "unlockEverywhere" | "unlockThisDevice" | "unlockAskPassword" | "promptCancelled") => string;

function shortDate(iso: string | null, msg: PasskeyMsg): string {
  if (!iso) return msg("never");
  return new Date(iso).toLocaleDateString(intlTag(null), { year: "numeric", month: "short", day: "numeric" });
}

function unlockMessage(outcome: UnlockOutcome | null, msg: PasskeyMsg): string {
  if (outcome === "everywhere") return msg("unlockEverywhere");
  if (outcome === "this-device") return msg("unlockThisDevice");
  return msg("unlockAskPassword");
}

function friendlyError(err: unknown, fallback: string, m: PasskeyMsg, demoMessage?: string): string {
  if (isPasskeyCancel(err)) return m("promptCancelled");
  const msg = err instanceof Error ? err.message : "";
  // The register route refuses the demo accounts with DEMO_PASSKEY_MESSAGE.
  if (demoMessage && msg === DEMO_PASSKEY_MESSAGE) return demoMessage;
  if (/session_locked|423/.test(msg)) return dekLockedMessage();
  return msg || fallback;
}

export function PasskeysCard() {
  const t = useTranslations("settings.passkeys");
  const tc = useTranslations("common");
  const tsm = useTranslations("serverMessages");
  const demoMessage = localizedServerText(tsm, useLocale() === "en", DEMO_PASSKEY_MESSAGE, "demoPasskey");
  const msg: PasskeyMsg = (key) => t(key);
  const [supported, setSupported] = useState(true);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [thisDevice, setThisDevice] = useState(false);
  const [canAdd, setCanAdd] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [renameId, setRenameId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [removeTarget, setRemoveTarget] = useState<Passkey | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const res = await fetch("/api/auth/passkey");
      if (!res.ok) throw new Error();
      const data = await res.json();
      setPasskeys(data.passkeys);
      setThisDevice(Boolean(data.thisDevice));
      setCanAdd(data.canAdd !== false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    setSupported(passkeysSupported());
    void load();
  }, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const outcome = await registerPasskey(password, name);
      setNotice(unlockMessage(outcome.unlock, msg));
      setAdding(false);
      setName("");
      setPassword("");
      await load();
    } catch (err) {
      setError(friendlyError(err, t("addFailed"), msg, demoMessage));
    } finally {
      setBusy(false);
    }
  };

  const unlockHere = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(unlockMessage(await enablePasskeyUnlock(), msg));
      await load();
    } catch (err) {
      setError(friendlyError(err, t("unlockOnFailed"), msg));
    } finally {
      setBusy(false);
    }
  };

  const forgetDevice = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/auth/passkey/unlock", { method: "DELETE" });
      if (!res.ok) throw new Error(t("unlockOffFailed"));
      setNotice(t("unlockOffDone"));
      await load();
    } catch (err) {
      setError(friendlyError(err, t("unlockOffFailed"), msg));
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async (id: number) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/passkey", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name: renameText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("renameFailed"));
      setRenameId(null);
      await load();
    } catch (err) {
      setError(friendlyError(err, t("renameFailed"), msg));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removeTarget || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/auth/passkey?id=${removeTarget.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("removeFailed"));
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(friendlyError(err, t("removeFailed"), msg));
    } finally {
      setBusy(false);
    }
  };

  const hasPasskeys = (passkeys?.length ?? 0) > 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-600">
            <Fingerprint className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-base">{t("title")}</CardTitle>
            <CardDescription>{t("description")}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!supported && (
          <p className="text-sm text-muted-foreground">{t("unsupported")}</p>
        )}
        {loadFailed && (
          <p className="text-sm text-destructive">
            {t("loadFailed")}{" "}
            <button type="button" className="underline" onClick={() => void load()}>
              {tc("retry")}
            </button>
          </p>
        )}

        {passkeys && !canAdd && <p className="text-sm text-muted-foreground">{demoMessage}</p>}

        {passkeys && passkeys.length === 0 && !adding && canAdd && (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}

        {passkeys && passkeys.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {passkeys.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  {renameId === p.id ? (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveRename(p.id);
                      }}
                    >
                      <Input
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        maxLength={60}
                        className="h-8"
                        aria-label={t("nameLabel")}
                      />
                      <Button type="submit" size="sm" disabled={busy || !renameText.trim()}>
                        {tc("save")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setRenameId(null)}>
                        {tc("cancel")}
                      </Button>
                    </form>
                  ) : (
                    <>
                      <p className="truncate text-sm font-medium"><bdi>{p.name}</bdi></p>
                      <p className="text-xs text-muted-foreground">
                        {t("addedLastUsed", { added: shortDate(p.createdAt, msg), lastUsed: shortDate(p.lastUsedAt, msg) })}
                        {p.unlocksEverywhere ? ` · ${t("unlocksAnyDevice")}` : ""}
                      </p>
                    </>
                  )}
                </div>
                {renameId !== p.id && (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("renameName", { name: p.name })}
                      onClick={() => {
                        setRenameId(p.id);
                        setRenameText(p.name);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("removeName", { name: p.name })}
                      onClick={() => setRemoveTarget(p)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {thisDevice && (
          <p className="flex items-center gap-1.5 text-sm text-emerald-600">
            <Check className="h-3.5 w-3.5" />
            {t("thisBrowserUnlocks")}
          </p>
        )}

        {adding && (
          <form onSubmit={add} className="max-w-sm space-y-3">
            <div>
              <label htmlFor="passkey-name" className="mb-1 block text-sm font-medium">
                {t("name")}
              </label>
              <Input
                id="passkey-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("namePlaceholder")}
                maxLength={60}
              />
            </div>
            <div>
              <label htmlFor="passkey-password" className="mb-1 block text-sm font-medium">
                {t("currentPassword")}
              </label>
              <Input
                id="passkey-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || !password}>
                {busy ? t("waitingForDevice") : t("continue")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
                {tc("cancel")}
              </Button>
            </div>
          </form>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
        {notice && <p className="text-sm text-emerald-600">{notice}</p>}

        {supported && passkeys && canAdd && !adding && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                setAdding(true);
                setError("");
                setNotice("");
              }}
              disabled={busy}
            >
              {t("add")}
            </Button>
            {hasPasskeys && (
              <Button type="button" variant="outline" onClick={unlockHere} disabled={busy}>
                {t("unlockHere")}
              </Button>
            )}
            {thisDevice && (
              <Button type="button" variant="ghost" onClick={forgetDevice} disabled={busy}>
                {t("stopUnlocking")}
              </Button>
            )}
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={t("removeTitle")}
        description={t("removeBody", { name: removeTarget?.name ?? "" })}
        confirmLabel={t("remove")}
        busyLabel={t("removing")}
        busy={busy}
        onConfirm={remove}
      />
    </Card>
  );
}
