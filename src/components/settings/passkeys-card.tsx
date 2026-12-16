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
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Fingerprint, Pencil, Trash2, Check } from "lucide-react";
import { DEK_LOCKED_MESSAGE } from "@/lib/save-error";
import { DEMO_PASSKEY_MESSAGE } from "@/lib/auth/demo-accounts";
import {
  enablePasskeyUnlock,
  isPasskeyCancel,
  passkeysSupported,
  registerPasskey,
  type UnlockOutcome,
} from "@/lib/auth/passkey-client";
import { intlTag } from "@/lib/i18n/format-locale";

type Passkey = {
  id: number;
  name: string;
  backedUp: boolean;
  unlocksEverywhere: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

function shortDate(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleDateString(intlTag(null), { year: "numeric", month: "short", day: "numeric" });
}

function unlockMessage(outcome: UnlockOutcome | null): string {
  if (outcome === "everywhere") return "Signing in with this passkey now unlocks your data on any device it syncs to.";
  if (outcome === "this-device")
    return "This passkey can't carry an unlock key, so signing in with it unlocks your data on this browser only. On another device you'll enter your password once.";
  return "Passkey added. Signing in with it will ask for your password once to unlock your data.";
}

function friendlyError(err: unknown, fallback: string): string {
  if (isPasskeyCancel(err)) return "The passkey prompt was cancelled.";
  const msg = err instanceof Error ? err.message : "";
  if (/session_locked|423/.test(msg)) return DEK_LOCKED_MESSAGE;
  return msg || fallback;
}

export function PasskeysCard() {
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
      setNotice(unlockMessage(outcome.unlock));
      setAdding(false);
      setName("");
      setPassword("");
      await load();
    } catch (err) {
      setError(friendlyError(err, "Could not add the passkey."));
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
      setNotice(unlockMessage(await enablePasskeyUnlock()));
      await load();
    } catch (err) {
      setError(friendlyError(err, "Could not turn on unlock."));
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
      if (!res.ok) throw new Error("Could not turn off unlock for this browser.");
      setNotice("This browser no longer unlocks your data with a passkey.");
      await load();
    } catch (err) {
      setError(friendlyError(err, "Could not turn off unlock for this browser."));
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
      if (!res.ok) throw new Error(data.error || "Could not rename the passkey.");
      setRenameId(null);
      await load();
    } catch (err) {
      setError(friendlyError(err, "Could not rename the passkey."));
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
      if (!res.ok) throw new Error(data.error || "Could not remove the passkey.");
      setRemoveTarget(null);
      await load();
    } catch (err) {
      setError(friendlyError(err, "Could not remove the passkey."));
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
            <CardTitle className="text-base">Passkeys</CardTitle>
            <CardDescription>Sign in with your fingerprint, face or device PIN instead of your password</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!supported && (
          <p className="text-sm text-muted-foreground">This browser does not support passkeys.</p>
        )}
        {loadFailed && (
          <p className="text-sm text-destructive">
            Could not load your passkeys.{" "}
            <button type="button" className="underline" onClick={() => void load()}>
              Try again
            </button>
          </p>
        )}

        {passkeys && !canAdd && <p className="text-sm text-muted-foreground">{DEMO_PASSKEY_MESSAGE}</p>}

        {passkeys && passkeys.length === 0 && !adding && canAdd && (
          <p className="text-sm text-muted-foreground">No passkeys yet.</p>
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
                        aria-label="Passkey name"
                      />
                      <Button type="submit" size="sm" disabled={busy || !renameText.trim()}>
                        Save
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setRenameId(null)}>
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <>
                      <p className="truncate text-sm font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Added {shortDate(p.createdAt)} · last used {shortDate(p.lastUsedAt)}
                        {p.unlocksEverywhere ? " · unlocks your data on any device" : ""}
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
                      aria-label={`Rename ${p.name}`}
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
                      aria-label={`Remove ${p.name}`}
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
            Passkey sign-in unlocks your data on this browser.
          </p>
        )}

        {adding && (
          <form onSubmit={add} className="max-w-sm space-y-3">
            <div>
              <label htmlFor="passkey-name" className="mb-1 block text-sm font-medium">
                Name
              </label>
              <Input
                id="passkey-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. My phone"
                maxLength={60}
              />
            </div>
            <div>
              <label htmlFor="passkey-password" className="mb-1 block text-sm font-medium">
                Current password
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
                {busy ? "Waiting for your device…" : "Continue"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
                Cancel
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
              Add a passkey
            </Button>
            {hasPasskeys && (
              <Button type="button" variant="outline" onClick={unlockHere} disabled={busy}>
                Unlock with a passkey here
              </Button>
            )}
            {thisDevice && (
              <Button type="button" variant="ghost" onClick={forgetDevice} disabled={busy}>
                Stop unlocking on this browser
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
        title="Remove this passkey?"
        description={`"${removeTarget?.name ?? ""}" will no longer sign you in. Remove it from your device's password manager too. Your password still works.`}
        confirmLabel="Remove"
        busyLabel="Removing…"
        busy={busy}
        onConfirm={remove}
      />
    </Card>
  );
}
