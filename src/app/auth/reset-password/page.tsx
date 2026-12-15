"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { LogoMark } from "@/components/logo-mark";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";

function ResetPasswordPageInner() {
  const router = useRouter();
  const token = useSearchParams().get("token")?.trim() ?? "";

  return (
    <div className="flex min-h-screen items-center justify-center bg-dot-pattern ambient-glow">
      <div className="mx-auto w-full max-w-md px-6 py-12">
        <Link
          href="/cloud"
          className="mb-8 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          ← Back to sign in
        </Link>

        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10">
          <span className="[&_svg]:h-9 [&_svg]:w-9">
            <LogoMark />
          </span>
        </div>

        <h1 className="mb-2 text-3xl font-bold tracking-tight text-foreground">
          Choose a new password
        </h1>

        {token ? (
          <>
            <p className="mb-8 text-muted-foreground">
              Set a new password for your Finlynq account.
            </p>
            <ResetPasswordForm
              token={token}
              onDone={() => router.replace("/cloud?reset=done")}
            />
          </>
        ) : (
          <div className="mt-6 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
            <p>
              This link is missing its reset code. Open the link from your email again, or
              request a new one.
            </p>
            <Link
              href="/cloud?tab=forgot"
              className="mt-3 inline-block font-medium text-primary underline underline-offset-2 hover:text-primary/80"
            >
              Request a new reset link
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordPageInner />
    </Suspense>
  );
}
