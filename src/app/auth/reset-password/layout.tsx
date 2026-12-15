import type { Metadata } from "next";

/**
 * `/auth/reset-password` is the target of the password-reset email
 * (`passwordResetEmail` in `lib/email.ts`). It is public (outside `(app)`)
 * but deliberately NOT a marketing page:
 *
 *   - noindex/nofollow, and left out of `STATIC_ROUTES` (sitemap/IndexNow);
 *   - NOT in middleware `isWebsite`, and the page never mounts
 *     `AnalyticsConsent`, so Google Analytics never loads here. GA records the
 *     page URL, and this URL carries a live reset token;
 *   - `referrer: no-referrer`, so the token never leaves in a Referer header.
 */
export const metadata: Metadata = {
  title: "Reset your password | Finlynq",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
