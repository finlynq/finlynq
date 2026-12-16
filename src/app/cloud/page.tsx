"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, useRef, Suspense } from "react";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { LogoMark } from "@/components/logo-mark";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { isSafeNext } from "@/lib/auth/safe-redirect";
import {
  enableDeviceUnlock,
  isPasskeyCancel,
  passkeysSupported,
  signInWithPasskey,
} from "@/lib/auth/passkey-client";

type Tab = "login" | "register" | "forgot";

// Live availability check is debounced; this is the wait period.
const USERNAME_CHECK_DEBOUNCE_MS = 350;

type AvailabilityState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "available" }
  | { status: "unavailable"; reason: string };

function CloudAuthPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const initialTab: Tab =
    tabParam === "register" ? "register" : tabParam === "forgot" ? "forgot" : "login";
  // Set by /auth/reset-password after a successful reset (GH discussion #520).
  const resetDone = searchParams.get("reset") === "done";
  // Same-origin paths only — the raw param used to go straight into
  // router.push, so `?redirect=https://evil.example` was an open redirect.
  const redirectParam = searchParams.get("redirect");
  const redirectTo = isSafeNext(redirectParam) ? redirectParam : "/dashboard";
  // Set by UnlockGate when the session is valid but its data key expired.
  const sessionLocked = searchParams.get("locked") === "1";
  // ?demo=1 pre-fills the login form with the published demo credentials so
  // a marketing link can drop users one click away from Sign In. Reuses the
  // normal /api/auth/login path (no auto-submit) so the user explicitly
  // consents to the action. For zero-click full auto-login + redirect, see
  // the /try-demo route.
  const demoPrefill = searchParams.get("demo") === "1";
  const [tab, setTab] = useState<Tab>(initialTab);
  // GH #435: a self-hosted server can turn sign-up off (ALLOW_REGISTRATION=false).
  // Read at runtime; until it answers, the page shows sign-up as before.
  const [registrationOpen, setRegistrationOpen] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/registration")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || d?.open !== false) return;
        setRegistrationOpen(false);
        setTab((t) => (t === "register" ? "login" : t));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Login form: single 'identifier' field accepts username OR email.
  const [identifier, setIdentifier] = useState(
    demoPrefill ? "demo@finlynq.com" : "",
  );

  // Register form: username (required), email (optional), display name.
  const [username, setUsername] = useState("");
  const [registerEmail, setRegisterEmail] = useState("");
  const [acknowledgeNoRecovery, setAcknowledgeNoRecovery] = useState(false);

  const [password, setPassword] = useState(demoPrefill ? "finlynq-demo" : "");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaPendingToken, setMfaPendingToken] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false);
  // GH #501: passkey sign-in. When the passkey can't unlock the data on this
  // browser, the password is asked once and this browser's unlock turned on.
  const [canUsePasskey, setCanUsePasskey] = useState(false);
  const [passkeyNotice, setPasskeyNotice] = useState("");
  const rememberDeviceRef = useRef(false);
  useEffect(() => {
    setCanUsePasskey(passkeysSupported());
  }, []);

  const [availability, setAvailability] = useState<AvailabilityState>({
    status: "idle",
  });
  const checkSeqRef = useRef(0);

  // Debounced live check against /api/auth/username-check. We bump a
  // sequence number on each fire so a slow earlier response can't overwrite
  // the result of a later input.
  useEffect(() => {
    if (tab !== "register") {
      setAvailability({ status: "idle" });
      return;
    }
    const value = username.trim();
    if (value.length === 0) {
      setAvailability({ status: "idle" });
      return;
    }
    setAvailability({ status: "checking" });
    const seq = ++checkSeqRef.current;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(
          `/api/auth/username-check?u=${encodeURIComponent(value)}`
        );
        const data = await r.json();
        if (seq !== checkSeqRef.current) return;
        if (data.available) {
          setAvailability({ status: "available" });
        } else {
          setAvailability({
            status: "unavailable",
            reason: data.error ?? "Unavailable",
          });
        }
      } catch {
        if (seq !== checkSeqRef.current) return;
        setAvailability({ status: "idle" });
      }
    }, USERNAME_CHECK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [username, tab]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Login failed");
        return;
      }
      if (data.mfaRequired) {
        setMfaRequired(true);
        setMfaPendingToken(data.mfaPendingToken);
        return;
      }
      await afterPasswordSignIn();
      router.push(redirectTo);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  /** After a password sign-in that a passkey started, let this browser unlock next time. */
  const afterPasswordSignIn = async () => {
    if (!rememberDeviceRef.current) return;
    rememberDeviceRef.current = false;
    try {
      await enableDeviceUnlock();
    } catch {
      // Not fatal: the next passkey sign-in here just asks for the password again.
    }
  };

  const handlePasskeySignIn = async () => {
    if (loading) return;
    setError("");
    setPasskeyNotice("");
    setLoading(true);
    try {
      const result = await signInWithPasskey();
      if (result.kind === "signed-in") {
        router.push(redirectTo);
        router.refresh();
        return;
      }
      if (result.kind === "needs-password") {
        rememberDeviceRef.current = true;
        setIdentifier(result.identifier);
        setPassword("");
        setPasskeyNotice(
          "Your passkey checked out. Enter your password once to unlock your data on this browser; after that, the passkey alone is enough here.",
        );
        return;
      }
      setError(result.message);
    } catch (err) {
      setError(
        isPasskeyCancel(err)
          ? "The passkey prompt was cancelled."
          : "Passkey sign-in did not work. Try again, or sign in with your password.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mfaPendingToken, code: mfaCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Verification failed");
        return;
      }
      await afterPasswordSignIn();
      router.push(redirectTo);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    // Last-mile guard. The server enforces this too, but failing fast in the
    // UI avoids a roundtrip and keeps the message inline.
    if (!registerEmail.trim() && !acknowledgeNoRecovery) {
      setError(
        "Without an email you have no way to recover a forgotten password. Tick the acknowledgement box to proceed."
      );
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          email: registerEmail.trim() || undefined,
          password,
          displayName: displayName || undefined,
          acknowledgeNoRecovery: !registerEmail.trim() ? true : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Registration failed");
        return;
      }
      router.push(redirectTo);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const usernameHelpId = "username-help";
  const showAck = tab === "register" && registerEmail.trim().length === 0;
  const submitDisabled =
    loading ||
    (tab === "register" &&
      (availability.status === "checking" ||
        availability.status === "unavailable" ||
        username.trim().length === 0 ||
        (showAck && !acknowledgeNoRecovery)));

  return (
    <div className="flex min-h-screen items-center justify-center bg-dot-pattern ambient-glow">
      <div className="mx-auto w-full max-w-md px-6 py-12">
        <Link
          href="/"
          className="mb-8 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          ← Back
        </Link>

        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
          <span className="[&_svg]:h-9 [&_svg]:w-9">
            <LogoMark />
          </span>
        </div>

        <h1 className="mb-2 text-3xl font-bold tracking-tight text-foreground">
          {tab === "register"
            ? "Create your free Finlynq account"
            : tab === "forgot"
              ? "Reset your password"
              : "Welcome back"}
        </h1>
        <p className="mb-8 text-muted-foreground">
          {tab === "register"
            ? "Sign up to track your money here and analyze it anywhere. Your data follows you to any device."
            : tab === "forgot"
              ? "Enter the email on your account and we'll send you a link to set a new password."
              : "Sign in to your account. Your data follows you to any device."}
        </p>
        {tab === "register" && (
          <p className="mb-8 -mt-6 text-xs text-muted-foreground/80">
            Free forever. AGPL v3. Encrypted with your password.
          </p>
        )}
        {!registrationOpen && initialTab === "register" && (
          <p className="mb-6 -mt-4 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            Sign-up is turned off on this server. Ask its administrator for an account.
          </p>
        )}
        {tab === "login" && resetDone && (
          <p
            role="status"
            className="mb-6 -mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-foreground/90"
          >
            Your password was reset. Sign in with your new password to start again.
          </p>
        )}
        {tab === "login" && sessionLocked && (
          <p className="mb-6 -mt-4 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
            Your session was locked after a period of inactivity. Sign in again to unlock your data.
          </p>
        )}

        {mfaRequired ? (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-5">
              <h2 className="mb-3 text-base font-semibold text-foreground">
                Two-Factor Authentication
              </h2>
              <p className="mb-4 text-sm text-muted-foreground">
                {mfaUseRecovery
                  ? "Enter one of your recovery codes. Each code works once."
                  : "Enter the 6-digit code from your authenticator app."}
              </p>
              {mfaUseRecovery ? (
                <input
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={40}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="abcd-efgh-jkmn"
                  aria-label="Recovery code"
                  className="w-full rounded-lg border border-border bg-background px-4 py-3 text-center text-lg font-mono text-foreground placeholder:text-muted-foreground/40 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  autoFocus
                />
              ) : (
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  aria-label="Authenticator code"
                  className="w-full rounded-lg border border-border bg-background px-4 py-3 text-center text-2xl font-mono tracking-[0.5em] text-foreground placeholder:text-muted-foreground/40 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  autoFocus
                />
              )}
              <button
                type="button"
                onClick={() => {
                  setMfaUseRecovery((v) => !v);
                  setMfaCode("");
                  setError("");
                }}
                className="mt-3 text-xs text-muted-foreground underline hover:text-foreground"
              >
                {mfaUseRecovery ? "Use an authenticator code" : "Use a recovery code instead"}
              </button>
            </div>
            {error && (
              <p className="text-sm text-destructive">{error}</p>
            )}
            <button
              type="submit"
              disabled={loading || (mfaUseRecovery ? mfaCode.replace(/[\s-]/g, "").length !== 12 : mfaCode.length !== 6)}
              className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {loading ? "Verifying..." : "Verify"}
            </button>
          </form>
        ) : tab === "forgot" ? (
          <ForgotPasswordForm
            onBack={() => {
              setTab("login");
              setError("");
            }}
          />
        ) : (
          <>
            {demoPrefill && tab === "login" && (
              <div className="mb-6 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs text-foreground/90">
                Demo credentials are pre-filled. Just click <strong>Sign In</strong> to
                enter the public demo. Data resets nightly.
              </div>
            )}

            {/* Tab switcher (hidden when this server has sign-up turned off) */}
            {registrationOpen && (
            <div className="mb-6 flex rounded-xl border border-border bg-muted p-1">
              <button
                onClick={() => { setTab("login"); setError(""); }}
                className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                  tab === "login"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Sign In
              </button>
              <button
                onClick={() => { setTab("register"); setError(""); }}
                className={`flex-1 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                  tab === "register"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Create Account
              </button>
            </div>
            )}

            <form
              onSubmit={tab === "login" ? handleLogin : handleRegister}
              className="space-y-4"
            >
              {tab === "register" && (
                <>
                  <div>
                    <label htmlFor="displayName" className="mb-1.5 block text-sm font-medium text-foreground">
                      Display Name
                    </label>
                    <input
                      id="displayName"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your name (optional)"
                      className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>

                  <div>
                    <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-foreground">
                      Username
                    </label>
                    <input
                      id="username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="e.g. cool-dragon-99 or anon@madeup.fake"
                      required
                      autoComplete="username"
                      aria-describedby={usernameHelpId}
                      className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                      autoFocus
                    />
                    <p
                      id={usernameHelpId}
                      className="mt-1.5 text-xs text-muted-foreground/80"
                    >
                      3 to 254 chars. Letters, digits, and{" "}
                      <span className="font-mono">. @ + _ -</span>. Pick something that hides your
                      identity if your data ever leaks.
                    </p>
                    {availability.status === "checking" && (
                      <p className="mt-1 text-xs text-muted-foreground">Checking…</p>
                    )}
                    {availability.status === "available" && (
                      <p className="mt-1 text-xs text-emerald-500">Available</p>
                    )}
                    {availability.status === "unavailable" && (
                      <p className="mt-1 text-xs text-destructive">{availability.reason}</p>
                    )}
                  </div>
                </>
              )}

              {tab === "login" && (
                <div>
                  <label htmlFor="identifier" className="mb-1.5 block text-sm font-medium text-foreground">
                    Username or email
                  </label>
                  <input
                    id="identifier"
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="username or you@example.com"
                    required
                    autoComplete="username"
                    className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                    autoFocus
                  />
                </div>
              )}

              {tab === "register" && (
                <div>
                  <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-foreground">
                    Email <span className="text-muted-foreground/70 font-normal">(optional)</span>
                  </label>
                  <input
                    id="email"
                    type="email"
                    value={registerEmail}
                    onChange={(e) => setRegisterEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                    className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <p className="mt-1.5 text-xs text-muted-foreground/80">
                    Used only for password reset. Leave it blank for full zero-knowledge, but then you{`’`}ll
                    have no way to recover a forgotten password.
                  </p>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <label htmlFor="password" className="block text-sm font-medium text-foreground">
                    Password
                  </label>
                  {tab === "login" && (
                    <button
                      type="button"
                      onClick={() => {
                        setTab("forgot");
                        setError("");
                      }}
                      className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={tab === "register" ? "At least 12 characters" : "Your password"}
                  required
                  minLength={tab === "register" ? 12 : 1}
                  autoComplete={tab === "register" ? "new-password" : "current-password"}
                  className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              {showAck && (
                <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-amber-200/90">
                  <input
                    type="checkbox"
                    checked={acknowledgeNoRecovery}
                    onChange={(e) => setAcknowledgeNoRecovery(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-border bg-background accent-primary"
                  />
                  <span>
                    I understand. Finlynq encrypts everything with my password, and there{`’`}s
                    no recovery key. Forgetting it means losing all my data. Without an
                    email I also can{`’`}t reset the password at all.
                  </span>
                </label>
              )}

              {passkeyNotice && tab === "login" && (
                <p className="text-sm text-emerald-600">{passkeyNotice}</p>
              )}

              {error && (
                <p className="text-sm text-destructive">{error}</p>
              )}

              <button
                type="submit"
                disabled={submitDisabled}
                className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {loading
                  ? tab === "login" ? "Signing in..." : "Creating account..."
                  : tab === "login" ? "Sign In" : "Create Account"
                }
              </button>

              {tab === "login" && canUsePasskey && !passkeyNotice && (
                <button
                  type="button"
                  onClick={() => void handlePasskeySignIn()}
                  disabled={loading}
                  className="w-full rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  Sign in with a passkey
                </button>
              )}
            </form>

            {registrationOpen && (
            <p className="mt-6 text-center text-sm text-muted-foreground">
              Just looking?{" "}
              <Link
                href="/try-demo?next=/dashboard"
                prefetch={false}
                className="font-medium text-primary underline underline-offset-2 hover:text-primary/80"
              >
                One-click demo
              </Link>
              . No signup, resets nightly.
            </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function CloudAuthPage() {
  return (
    <Suspense>
      <AnalyticsConsent />
      <CloudAuthPageInner />
    </Suspense>
  );
}
