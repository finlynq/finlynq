/**
 * GH #501 — passkeys: sign in without the password, and unlock the data with
 * the passkey's PRF secret (or this browser's device secret).
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import crypto from "node:crypto";
import {
  PRF_SALT_B64URL,
  challengeFromClientData,
  cleanPasskeyName,
  deviceSecret,
  isPrfOutput,
  prfSecret,
  rememberChallenge,
  takeChallenge,
} from "@/lib/auth/passkeys";
import { prfOutputFrom, takePrf } from "@/lib/auth/passkey-client";
import vm from "node:vm";
import { unwrapDEKForSecret, wrapDEKForSecret } from "@/lib/api-auth";
import { isDemoAccount } from "@/lib/auth/demo-accounts";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

afterEach(() => {
  vi.useRealTimers();
});

describe("challenges", () => {
  it("are single use and bound to purpose and user", () => {
    rememberChallenge("c-1", "unlock", "user-a");
    expect(takeChallenge("c-1", "unlock", "user-b")).toBe(false);
    // A failed check still consumes it: no second try.
    expect(takeChallenge("c-1", "unlock", "user-a")).toBe(false);

    rememberChallenge("c-2", "login", null);
    expect(takeChallenge("c-2", "register", null)).toBe(false);

    rememberChallenge("c-3", "login", null);
    expect(takeChallenge("c-3", "login", null)).toBe(true);
    expect(takeChallenge("c-3", "login", null)).toBe(false);
    expect(takeChallenge("never-issued", "login", null)).toBe(false);
  });

  it("expire after five minutes", () => {
    vi.useFakeTimers();
    rememberChallenge("c-old", "register", "user-a");
    vi.advanceTimersByTime(5 * 60_000 + 1);
    expect(takeChallenge("c-old", "register", "user-a")).toBe(false);
  });

  it("are read from clientDataJSON", () => {
    const cd = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: "abc_123" })).toString("base64url");
    expect(challengeFromClientData(cd)).toBe("abc_123");
    expect(challengeFromClientData("not json")).toBeNull();
  });
});

describe("unlock secrets", () => {
  const dek = crypto.randomBytes(32);
  const out = crypto.randomBytes(32).toString("base64url");

  it("the PRF salt is fixed (changing it would orphan every PRF wrap)", () => {
    expect(PRF_SALT_B64URL).toBe(
      crypto.createHash("sha256").update("finlynq:passkey-prf:v1").digest("base64url"),
    );
  });

  it("wrap round-trips and the two kinds of secret never open each other", () => {
    const wrapped = wrapDEKForSecret(dek, prfSecret(out));
    expect(unwrapDEKForSecret(wrapped, prfSecret(out)).equals(dek)).toBe(true);
    expect(() => unwrapDEKForSecret(wrapped, deviceSecret(out))).toThrow();
    expect(() => unwrapDEKForSecret(wrapped, prfSecret(crypto.randomBytes(32).toString("base64url")))).toThrow();
  });

  it("only accepts a PRF output of the right shape", () => {
    expect(isPrfOutput(out)).toBe(true);
    expect(isPrfOutput("short")).toBe(false);
    expect(isPrfOutput(out + "!")).toBe(false);
    expect(isPrfOutput(undefined)).toBe(false);
  });

  it("takePrf pulls the secret out of the extension results", () => {
    const bytes = new Uint8Array(32).fill(7);
    const ext: Record<string, unknown> = { prf: { enabled: true, results: { first: bytes.buffer } } };
    const got = takePrf(ext);
    expect(got.enabled).toBe(true);
    expect(got.output).toBe(Buffer.from(bytes).toString("base64url"));
    // Removed, so it is not also serialized into the response body.
    expect(ext.prf).toBeUndefined();

    expect(takePrf({ prf: { enabled: true } })).toEqual({ output: null, enabled: true });
    expect(takePrf({})).toEqual({ output: null, enabled: false });
  });
});

describe("names", () => {
  it("are trimmed, collapsed, capped and never empty", () => {
    expect(cleanPasskeyName("  My   phone ")).toBe("My phone");
    expect(cleanPasskeyName("")).toBe("Passkey");
    expect(cleanPasskeyName(null)).toBe("Passkey");
    expect(cleanPasskeyName("x".repeat(100))).toHaveLength(60);
  });
});

describe("wiring", () => {
  it("passkey sign-in is pre-auth and on the CSRF bypass list", () => {
    expect(read("src/middleware.ts")).toMatch(/"\/api\/auth\/passkey\/login"/);
  });

  it("sign-in starts no session when nothing can unlock the data", () => {
    const src = read("src/app/api/auth/passkey/login/route.ts");
    expect(src).toMatch(/if \(!unlocked\) \{[\s\S]*needsPassword: true[\s\S]*\}\s*\n\s*const \{ token \} = await startSession\(user\.id, unlocked\.dek\)/);
  });

  it("password and passkey sign-in share one session starter", () => {
    expect(read("src/app/api/auth/login/route.ts")).toMatch(/startSession\(user\.id, dek\)/);
    expect(read("src/lib/auth/finish-login.ts")).toMatch(/putDEK\(jti, dek, SESSION_TTL_MS, userId\)/);
  });

  it("adding a passkey asks for the current password", () => {
    const src = read("src/app/api/auth/passkey/register/route.ts");
    expect(src).toMatch(/currentPassword: z\.string\(\)\.min\(1/);
    expect(src).toMatch(/verifyPassword\(body\.currentPassword, user\.passwordHash\)/);
    expect(src).toMatch(/requireUserVerification: true/);
  });

  it("the device cookie is HttpOnly, SameSite=Strict and scoped to the passkey routes", () => {
    const src = read("src/app/api/auth/passkey/unlock/route.ts");
    expect(src).toMatch(/httpOnly: true/);
    expect(src).toMatch(/sameSite: "strict"/);
    expect(src).toMatch(/path: PASSKEY_DEVICE_COOKIE_PATH/);
    expect(read("src/lib/auth/passkeys.ts")).toMatch(/PASSKEY_DEVICE_COOKIE_PATH = "\/api\/auth\/passkey"/);
  });

  it("every wipe deletes both passkey tables (their wraps die with the data key)", () => {
    const src = read("src/lib/auth/queries.ts");
    expect(src).toMatch(/tx\.delete\(s\.passkeyDevices\)/);
    expect(src).toMatch(/tx\.delete\(s\.userPasskeys\)/);
  });
});

describe("public demo accounts", () => {
  it("are recognised by email, case-insensitively", () => {
    expect(isDemoAccount({ email: "demo@finlynq.com" })).toBe(true);
    expect(isDemoAccount({ email: " Demo2@Finlynq.com " })).toBe(true);
    expect(isDemoAccount({ email: "someone@example.com" })).toBe(false);
    expect(isDemoAccount({ email: null })).toBe(false);
    expect(isDemoAccount(null)).toBe(false);
  });

  it("can't get a passkey: refused before either registration step", () => {
    const src = read("src/app/api/auth/passkey/register/route.ts");
    const guard = src.indexOf("if (isDemoAccount(user))");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf('if (body.step === "options")'));
    expect(read("src/app/api/auth/passkey/route.ts")).toMatch(/canAdd: !isDemoAccount\(user\)/);
  });

  it("the nightly demo reset clears passkeys and device unlocks", () => {
    const src = read("scripts/seed-demo.ts");
    expect(src).toMatch(/"passkey_devices",\s*\n\s*"user_passkeys",/);
  });
});

describe("PRF results from password-manager extensions (GH #526)", () => {
  const bytes = new Uint8Array(32).map((_, i) => i + 1);
  const expected = Buffer.from(bytes).toString("base64url");

  it("reads an ArrayBuffer made in another JavaScript realm (1Password's extension)", () => {
    const foreign = vm.runInNewContext("new Uint8Array(32).map((_, i) => i + 1).buffer") as ArrayBuffer;
    expect(foreign instanceof ArrayBuffer).toBe(false); // the old check's blind spot
    expect(prfOutputFrom(foreign)).toBe(expected);
    expect(takePrf({ prf: { results: { first: foreign } } })).toEqual({ output: expected, enabled: true });
  });

  it("only produces outputs the server accepts", () => {
    for (const n of [32, 64]) {
      expect(isPrfOutput(prfOutputFrom(new Uint8Array(n).fill(7)))).toBe(true);
    }
    expect(prfOutputFrom(new Uint8Array(31))).toBeNull();
    expect(prfOutputFrom(new Uint8Array(65))).toBeNull();
  });

  it("reads typed-array views (same or other realm) and respects their offset", () => {
    expect(prfOutputFrom(bytes)).toBe(expected);
    const foreignView = vm.runInNewContext("new Uint8Array(40).map((_, i) => i - 3).subarray(4, 36)") as Uint8Array;
    expect(prfOutputFrom(foreignView)).toBe(expected);
    expect(prfOutputFrom(new DataView(bytes.buffer))).toBe(expected);
  });

  it("reads base64url or base64 text and plain byte arrays", () => {
    expect(prfOutputFrom(expected)).toBe(expected);
    expect(prfOutputFrom(Buffer.from(bytes).toString("base64"))).toBe(expected);
    expect(prfOutputFrom(Array.from(bytes))).toBe(expected);
  });

  it("treats anything unusable as no PRF output, without throwing", () => {
    for (const v of [{}, { buffer: undefined }, "not base64!", [1, 2, 300], new Uint8Array(4), null, 42]) {
      expect(() => prfOutputFrom(v)).not.toThrow();
      expect(prfOutputFrom(v)).toBeNull();
    }
    // A result came back, so the authenticator does PRF: registration then
    // tries a PRF sign-in, and falls back to this browser if that fails too.
    expect(takePrf({ prf: { results: { first: {} } } })).toEqual({ output: null, enabled: true });
    expect(() => takePrf({ prf: "weird" })).not.toThrow();
  });
});
