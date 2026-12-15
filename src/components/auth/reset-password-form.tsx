"use client";

/**
 * The page behind the emailed password-reset link (`/auth/reset-password`,
 * GH discussion #520). Sends `{ token, newPassword, confirmation: "WIPE" }` to
 * `/api/auth/password-reset/confirm`.
 *
 * A reset ERASES all of the user's data: every row is encrypted under a data
 * key wrapped by the old password, and there is no recovery key, so the
 * server wipes the account and provisions a fresh key under the new password
 * (`wipeUserDataAndRewrap`). The form makes the user type WIPE before it will
 * send, mirroring the API's own `confirmation: "WIPE"` literal.
 *
 * Password checks reuse `validatePasswordStrength`, the same policy the
 * server enforces, so a weak password is caught before the request.
 */

import { useState } from "react";
import Link from "next/link";
import { validatePasswordStrength } from "@/lib/auth/password-policy";

export const RESET_CONFIRM_PHRASE = "WIPE";

const INPUT_CLASS =
  "w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

/** First problem with the form, or null when it can be sent. Pure, for tests. */
export function resetFormProblem(input: {
  password: string;
  confirm: string;
  phrase: string;
}): string | null {
  const strength = validatePasswordStrength(input.password);
  if (strength) return strength;
  if (input.password !== input.confirm) return "The two passwords don't match.";
  if (input.phrase.trim() !== RESET_CONFIRM_PHRASE) {
    return `Type ${RESET_CONFIRM_PHRASE} to confirm that all your data will be erased.`;
  }
  return null;
}

export function ResetPasswordForm({
  token,
  onDone,
}: {
  token: string;
  onDone: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [phrase, setPhrase] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const strengthMessage = password.length > 0 ? validatePasswordStrength(password) : null;
  const mismatch = confirm.length > 0 && password !== confirm;
  const problem = resetFormProblem({ password, confirm, phrase });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSaving(true);
    try {
      const res = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          newPassword: password,
          confirmation: RESET_CONFIRM_PHRASE,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Password reset failed. Please try again.");
        return;
      }
      onDone();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div
        role="alert"
        className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-foreground"
      >
        <p className="font-semibold text-destructive">This erases all of your Finlynq data</p>
        <p className="mt-2 text-foreground/90">
          Your data is encrypted with your old password and there is no recovery key, so a
          reset can{`’`}t bring it back. Accounts, transactions, budgets, investments, rules,
          imports and connected apps are all deleted, and two-factor sign-in is turned off.
          Your username and email stay the same. This can{`’`}t be undone.
        </p>
        <p className="mt-2 text-foreground/90">
          Remembered your password?{" "}
          <Link
            href="/cloud"
            className="font-medium text-primary underline underline-offset-2 hover:text-primary/80"
          >
            Sign in instead
          </Link>
          .
        </p>
      </div>

      <div>
        <label htmlFor="new-password" className="mb-1.5 block text-sm font-medium text-foreground">
          New password
        </label>
        <input
          id="new-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="At least 12 characters"
          required
          minLength={12}
          maxLength={256}
          autoComplete="new-password"
          className={INPUT_CLASS}
          autoFocus
        />
        {strengthMessage ? (
          <p className="mt-1.5 text-xs text-destructive">{strengthMessage}</p>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground/80">
            12 or more characters mixing letters, digits and symbols, or a passphrase of 16 or
            more. Save it in your password manager: it is the only key to your data.
          </p>
        )}
      </div>

      <div>
        <label
          htmlFor="confirm-password"
          className="mb-1.5 block text-sm font-medium text-foreground"
        >
          Confirm new password
        </label>
        <input
          id="confirm-password"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          autoComplete="new-password"
          className={INPUT_CLASS}
        />
        {mismatch && (
          <p className="mt-1.5 text-xs text-destructive">The two passwords don{`’`}t match.</p>
        )}
      </div>

      <div>
        <label htmlFor="wipe-phrase" className="mb-1.5 block text-sm font-medium text-foreground">
          Type <span className="font-mono">{RESET_CONFIRM_PHRASE}</span> to confirm
        </label>
        <input
          id="wipe-phrase"
          type="text"
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className={`${INPUT_CLASS} font-mono`}
        />
      </div>

      {error && (
        <p className="text-sm text-destructive">
          {error}{" "}
          <Link
            href="/cloud?tab=forgot"
            className="font-medium underline underline-offset-2 hover:text-destructive/80"
          >
            Request a new link
          </Link>
        </p>
      )}

      <button
        type="submit"
        disabled={saving || problem !== null}
        className="w-full rounded-xl border border-destructive/40 bg-destructive/15 px-4 py-3 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/25 disabled:opacity-50"
      >
        {saving ? "Resetting..." : "Erase my data and set new password"}
      </button>
    </form>
  );
}
