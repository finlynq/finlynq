"use client";

/**
 * "Forgot password?" request form on the /cloud sign-in screen (GH discussion
 * #520). Posts the email to `/api/auth/password-reset/request`, which always
 * answers the same message whether or not the email belongs to an account
 * (anti-enumeration), so this form shows that message as-is.
 *
 * The emailed link opens `/auth/reset-password`, where the user confirms the
 * wipe: a password reset ERASES all data, because every row is encrypted
 * under a key wrapped by the old password. This form says so up front.
 */

import { useState } from "react";

const INPUT_CLASS =
  "w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

export function ForgotPasswordForm({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sentMessage, setSentMessage] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setError("");
    setSending(true);
    try {
      const res = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Couldn't send the reset email. Please try again.");
        return;
      }
      setSentMessage(
        data.message ||
          "If an account with that email exists, a password reset link has been sent.",
      );
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setSending(false);
    }
  };

  if (sentMessage) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          className="rounded-xl border border-border bg-card p-5 text-sm text-foreground"
        >
          <p className="font-medium">Check your email</p>
          <p className="mt-2 text-muted-foreground">{sentMessage}</p>
          <p className="mt-2 text-muted-foreground">
            The link works for one hour. If nothing arrives, check your spam folder or
            request a new link.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-foreground/90">
        Finlynq encrypts your data with your password, so no one (not even us) can
        recover it. Resetting the password <strong>erases everything in your account</strong>{" "}
        and you start again with the same username and email. If you can still sign in,
        change your password in Settings instead.
      </div>

      <div>
        <label htmlFor="reset-email" className="mb-1.5 block text-sm font-medium text-foreground">
          Email
        </label>
        <input
          id="reset-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
          autoComplete="email"
          className={INPUT_CLASS}
          autoFocus
        />
        <p className="mt-1.5 text-xs text-muted-foreground/80">
          The email you gave when you signed up. Accounts created with a username only and
          no email can{`’`}t be reset or recovered; create a new account instead.
        </p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <button
        type="submit"
        disabled={sending || email.trim().length === 0}
        className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {sending ? "Sending..." : "Send reset link"}
      </button>

      <button
        type="button"
        onClick={onBack}
        className="w-full text-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        Back to sign in
      </button>
    </form>
  );
}
