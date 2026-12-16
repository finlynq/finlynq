/**
 * The public fixture accounts: the demo (`/try-demo`, password published on
 * /cloud) and demo2 (`/try-demo2`). Anyone can sign in to them, so features
 * that change how the account signs in are refused there (GH #501: passkeys).
 *
 * Matched by email, which is unique; the zero-click routes and the seed
 * scripts hardcode the same addresses.
 */

export const DEMO_ACCOUNT_EMAILS: readonly string[] = ["demo@finlynq.com", "demo2@finlynq.com"];

export function isDemoAccount(user: { email?: string | null } | null | undefined): boolean {
  const email = user?.email?.trim().toLowerCase();
  return !!email && DEMO_ACCOUNT_EMAILS.includes(email);
}

export const DEMO_PASSKEY_MESSAGE =
  "Passkeys can't be added to the shared demo account. Create your own account to use them.";
