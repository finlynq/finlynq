/**
 * Error texts the sign-in, sign-up and password-reset routes answer with, mapped to
 * `site.signIn.errors.*`, so the translated sign-in pages can show them in the
 * visitor's language. English pages show the server's own text. Client-safe.
 *
 * Matched on the exact English text: tests/sign-in-errors.test.ts fails when a
 * route's wording changes without this list. A text that isn't listed is shown
 * as the server sent it.
 */
import type en from "../../../messages/en.json";

export type SignInErrorKey = keyof typeof en.site.signIn.errors;

export const SIGN_IN_ERRORS: Record<string, SignInErrorKey> = {
  "Invalid username or password.": "badCredentials",
  "Too many login attempts. Please try again later.": "tooManyAttempts",
  "Too many registration attempts. Please try again later.": "tooManyAttempts",
  "Too many sign-in attempts. Please try again later.": "tooManyAttempts",
  "Too many MFA attempts. Please try again later.": "tooManyAttempts",
  "Too many requests. Please try again later.": "tooManyAttempts",
  "Unable to unlock your encrypted data. Please contact support.": "unlockFailed",
  "Login failed": "loginFailed",
  "Invalid verification code.": "badCode",
  "Too many incorrect verification codes. Please log in again.": "tooManyCodes",
  "Invalid or expired pending token. Please log in again.": "signInExpired",
  "Invalid pending token. Please log in again.": "signInExpired",
  "Pending session has no DEK. Please sign in again.": "signInExpired",
  "MFA verification failed": "verificationFailed",
  "Registration failed": "registrationFailed",
  "Without an email you have no way to recover a forgotten password. Confirm the acknowledgement to proceed.":
    "needAcknowledge",
  "Username must be 3–254 characters and contain only lowercase letters, digits, '.', '@', '+', '_', or '-'.":
    "usernameFormat",
  "This username is reserved.": "usernameReserved",
  "That username is already taken.": "usernameTaken",
  "An account with this email already exists.": "emailTaken",
  "Password must be at least 12 characters": "passwordShort",
  "Password is too weak — see strength requirements": "passwordWeak",
  "Invalid email address": "invalidEmail",
  "That passkey could not be used to sign in. Try again, or sign in with your password.": "passkeyFailed",
  "Passkey sign-in failed": "passkeyFailed",
  "Passkey sign-in failed.": "passkeyFailed",
  "Passkey sign-in is not available.": "passkeyFailed",
  "Failed to process password reset request.": "resetFailed",
};

/**
 * The server's error in the page's language. `validateBody` joins several
 * problems with "; ", so each part is looked up on its own.
 */
export function signInErrorText(
  serverText: unknown,
  fallback: SignInErrorKey,
  locale: string,
  translate: (key: SignInErrorKey) => string,
): string {
  if (typeof serverText !== "string" || !serverText) return translate(fallback);
  if (locale === "en") return serverText;
  const known = (text: string) => (Object.hasOwn(SIGN_IN_ERRORS, text) ? translate(SIGN_IN_ERRORS[text]) : null);
  return known(serverText) ?? serverText.split("; ").map((part) => known(part) ?? part).join(" ");
}
