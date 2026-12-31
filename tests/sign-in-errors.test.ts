/**
 * The translated sign-in pages match the server's English error texts exactly
 * (src/lib/auth/sign-in-errors.ts). Each listed text must still exist in the
 * code that sends it, or the page would quietly fall back to English.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SIGN_IN_ERRORS, signInErrorText } from "@/lib/auth/sign-in-errors";

const SOURCES = [
  "src/app/api/auth/login/route.ts",
  "src/app/api/auth/register/route.ts",
  "src/app/api/auth/mfa/verify/route.ts",
  "src/app/api/auth/passkey/login/route.ts",
  "src/app/api/auth/password-reset/request/route.ts",
  "src/lib/auth/username.ts",
  "src/lib/auth/passkey-client.ts",
]
  .map((p) => readFileSync(path.resolve(__dirname, "..", p), "utf8"))
  .join("\n");

const t = (key: string) => `[${key}]`;

describe("sign-in errors", () => {
  it("every mapped text is one the server still sends", () => {
    expect(Object.keys(SIGN_IN_ERRORS).filter((text) => !SOURCES.includes(`"${text}"`))).toEqual([]);
  });

  it("English shows the server's text; other languages the translation", () => {
    const text = "Invalid username or password.";
    expect(signInErrorText(text, "loginFailed", "en", t)).toBe(text);
    expect(signInErrorText(text, "loginFailed", "es", t)).toBe("[badCredentials]");
  });

  it("translates each of several joined problems", () => {
    const joined = "Invalid email address; Password must be at least 12 characters";
    expect(signInErrorText(joined, "registrationFailed", "es", t)).toBe("[invalidEmail] [passwordShort]");
  });

  it("an unknown text is shown as sent; none at all uses the fallback", () => {
    expect(signInErrorText("Disk full", "loginFailed", "es", t)).toBe("Disk full");
    expect(signInErrorText("constructor", "loginFailed", "es", t)).toBe("constructor");
    expect(signInErrorText(undefined, "loginFailed", "es", t)).toBe("[loginFailed]");
  });
});
