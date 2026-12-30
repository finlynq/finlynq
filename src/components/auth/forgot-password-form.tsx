"use client";

/**
 * "Forgot password?" request form on the /cloud sign-in screen (GH discussion
 * #520). Posts the email to `/api/auth/password-reset/request`, which always
 * answers the same message whether or not the email belongs to an account
 * (anti-enumeration); this form shows that message, in the page's language.
 *
 * The emailed link opens `/auth/reset-password`, where the user confirms the
 * wipe: a password reset ERASES all data, because every row is encrypted
 * under a key wrapped by the old password. This form says so up front.
 */

import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { signInErrorText } from "@/lib/auth/sign-in-errors";

const INPUT_CLASS =
  "w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

export function ForgotPasswordForm({ onBack }: { onBack: () => void }) {
  const t = useTranslations("site.signIn");
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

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
        setError(signInErrorText(data.error, "resetFailed", locale, (key) => t(`errors.${key}`)));
        return;
      }
      setSent(true);
    } catch {
      setError(t("errors.generic"));
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="space-y-4">
        <div
          role="status"
          className="rounded-xl border border-border bg-card p-5 text-sm text-foreground"
        >
          <p className="font-medium">{t("forgotForm.sentTitle")}</p>
          <p className="mt-2 text-muted-foreground">{t("forgotForm.sentMessage")}</p>
          <p className="mt-2 text-muted-foreground">
            {t("forgotForm.sentHelp")}
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t("forgotForm.back")}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-foreground/90">
        {t.rich("forgotForm.warning", { b: (chunks: ReactNode) => <strong>{chunks}</strong> })}
      </div>

      <div>
        <label htmlFor="reset-email" className="mb-1.5 block text-sm font-medium text-foreground">
          {t("email")}
        </label>
        <input
          id="reset-email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com" // i18n-ignore
          required
          autoComplete="email"
          className={INPUT_CLASS}
          autoFocus
        />
        <p className="mt-1.5 text-xs text-muted-foreground/80">
          {t("forgotForm.emailHelp")}
        </p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <button
        type="submit"
        disabled={sending || email.trim().length === 0}
        className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {sending ? t("forgotForm.sending") : t("forgotForm.send")}
      </button>

      <button
        type="button"
        onClick={onBack}
        className="w-full text-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {t("forgotForm.back")}
      </button>
    </form>
  );
}
