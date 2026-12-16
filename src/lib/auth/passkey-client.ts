/**
 * Browser side of passkeys (GH #501). Client-only: imported by the sign-in
 * page and the Settings › Security card.
 *
 * The PRF extension input must be bytes, so it is injected through the
 * library's override hooks; its result comes back as an ArrayBuffer inside
 * clientExtensionResults, so it is pulled out as base64url and sent on its own
 * (`prfOutput`) instead of riding inside the JSON response.
 */

import {
  base64URLStringToBuffer,
  browserSupportsWebAuthn,
  bufferToBase64URLString,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && browserSupportsWebAuthn();
}

type PrfResults = { enabled?: boolean; results?: { first?: unknown } };

function prfExtension(saltB64url: string) {
  return { prf: { eval: { first: new Uint8Array(base64URLStringToBuffer(saltB64url)) } } };
}

/** PRF gives 32 bytes; keep inside what the server's `isPrfOutput` accepts. */
const MIN_PRF_BYTES = 32;
const MAX_PRF_BYTES = 64;

/**
 * The PRF result as base64url, whatever shape it arrives in, or null.
 *
 * GH #526: a passkey made by a password-manager extension (1Password) comes
 * back from the extension's own JavaScript realm, so its ArrayBuffer fails
 * `instanceof ArrayBuffer` here, and the old fallback (`first.buffer.slice`)
 * threw "Cannot read properties of undefined (reading 'slice')" before the
 * passkey was saved. Realm-independent checks only, and never throws: an
 * unusable value just means "no PRF", so sign-in falls back to this browser.
 */
export function prfOutputFrom(first: unknown): string | null {
  try {
    if (first == null) return null;
    let bytes: Uint8Array | null = null;
    if (typeof first === "string") {
      // Some wrappers hand back base64 / base64url text.
      const b64url = first.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      if (!/^[A-Za-z0-9_-]+$/.test(b64url)) return null;
      bytes = new Uint8Array(base64URLStringToBuffer(b64url));
    } else if (Object.prototype.toString.call(first) === "[object ArrayBuffer]") {
      bytes = new Uint8Array(first as ArrayBuffer);
    } else if (ArrayBuffer.isView(first)) {
      bytes = new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
    } else if (Array.isArray(first) && first.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) {
      bytes = Uint8Array.from(first as number[]);
    }
    if (!bytes || bytes.byteLength < MIN_PRF_BYTES || bytes.byteLength > MAX_PRF_BYTES) return null;
    return bufferToBase64URLString(bytes.slice().buffer);
  } catch {
    return null;
  }
}

/**
 * Pull the PRF result out of a credential's extension results (and delete it
 * there, so the secret isn't also serialized into the response body).
 */
export function takePrf(clientExtensionResults: unknown): { output: string | null; enabled: boolean } {
  const ext = (clientExtensionResults ?? {}) as { prf?: PrfResults };
  const prf = ext.prf;
  if (!prf || typeof prf !== "object") return { output: null, enabled: false };
  delete ext.prf;
  const first = prf.results?.first;
  if (first == null) return { output: null, enabled: prf.enabled === true };
  const output = prfOutputFrom(first);
  // A result came back, so the authenticator does PRF even if its shape was
  // unusable: report enabled so registration tries a PRF sign-in next.
  return { output, enabled: true };
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function errorText(data: Record<string, unknown>, fallback: string): string {
  return typeof data.error === "string" && data.error ? data.error : fallback;
}

/** A cancelled or timed-out browser prompt: say nothing alarming. */
export function isPasskeyCancel(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "AbortError";
}

// ─── sign-in ─────────────────────────────────────────────────────────────────

export type PasskeySignInResult =
  | { kind: "signed-in" }
  | { kind: "needs-password"; identifier: string }
  | { kind: "error"; message: string };

export async function signInWithPasskey(): Promise<PasskeySignInResult> {
  const optRes = await fetch("/api/auth/passkey/login");
  const opt = await readJson(optRes);
  if (!optRes.ok) return { kind: "error", message: errorText(opt, "Passkey sign-in is not available.") };

  const credential = await startAuthentication({
    optionsJSON: opt.options as Parameters<typeof startAuthentication>[0]["optionsJSON"],
    overrideGetOptions: (o) => ({
      ...o,
      publicKey: {
        ...o.publicKey!,
        extensions: { ...(o.publicKey?.extensions ?? {}), ...prfExtension(String(opt.prfSalt)) } as AuthenticationExtensionsClientInputs,
      },
    }),
  });
  const { output } = takePrf(credential.clientExtensionResults);

  const res = await fetch("/api/auth/passkey/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ response: credential, prfOutput: output ?? undefined }),
  });
  const data = await readJson(res);
  if (!res.ok) return { kind: "error", message: errorText(data, "Passkey sign-in failed.") };
  if (data.needsPassword) return { kind: "needs-password", identifier: String(data.identifier ?? "") };
  return { kind: "signed-in" };
}

// ─── unlock ──────────────────────────────────────────────────────────────────

/** Turn on the device fallback for this browser (needs an unlocked session). */
export async function enableDeviceUnlock(): Promise<void> {
  const res = await fetch("/api/auth/passkey/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "device" }),
  });
  if (!res.ok) throw new Error(errorText(await readJson(res), "Could not turn on unlock for this device."));
}

export type UnlockOutcome = "everywhere" | "this-device";

/**
 * Make passkey sign-in unlock the data: ask the passkey for its PRF secret;
 * if it has none, fall back to this browser's device unlock.
 */
export async function enablePasskeyUnlock(): Promise<UnlockOutcome> {
  const optRes = await fetch("/api/auth/passkey/unlock");
  const opt = await readJson(optRes);
  if (!optRes.ok) throw new Error(errorText(opt, "Could not start the passkey check."));

  const credential = await startAuthentication({
    optionsJSON: opt.options as Parameters<typeof startAuthentication>[0]["optionsJSON"],
    overrideGetOptions: (o) => ({
      ...o,
      publicKey: {
        ...o.publicKey!,
        extensions: { ...(o.publicKey?.extensions ?? {}), ...prfExtension(String(opt.prfSalt)) } as AuthenticationExtensionsClientInputs,
      },
    }),
  });
  const { output } = takePrf(credential.clientExtensionResults);
  if (!output) {
    await enableDeviceUnlock();
    return "this-device";
  }
  const res = await fetch("/api/auth/passkey/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "prf", response: credential, prfOutput: output }),
  });
  if (!res.ok) throw new Error(errorText(await readJson(res), "Could not save the passkey unlock."));
  return "everywhere";
}

// ─── registration ────────────────────────────────────────────────────────────

export interface RegisterOutcome {
  /** How sign-in with this passkey unlocks the data, or null if that step failed. */
  unlock: UnlockOutcome | null;
}

/**
 * Register a new passkey, then make it unlock the data: with the PRF result
 * from creation when the authenticator gives one; else with one more passkey
 * check when it supports PRF; else with this browser's device unlock.
 */
export async function registerPasskey(currentPassword: string, name: string): Promise<RegisterOutcome> {
  const optRes = await fetch("/api/auth/passkey/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ step: "options", currentPassword }),
  });
  const opt = await readJson(optRes);
  if (!optRes.ok) throw new Error(errorText(opt, "Could not start passkey setup."));

  const credential = await startRegistration({
    optionsJSON: opt.options as Parameters<typeof startRegistration>[0]["optionsJSON"],
    overrideCreateOptions: (o) => ({
      ...o,
      publicKey: {
        ...o.publicKey!,
        extensions: { ...(o.publicKey?.extensions ?? {}), ...prfExtension(String(opt.prfSalt)) } as AuthenticationExtensionsClientInputs,
      },
    }),
  });
  const prf = takePrf(credential.clientExtensionResults);

  const res = await fetch("/api/auth/passkey/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ step: "verify", response: credential, name, prfOutput: prf.output ?? undefined }),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(errorText(data, "Could not save the passkey."));
  const saved = data.passkey as { unlocksEverywhere?: boolean } | undefined;
  if (saved?.unlocksEverywhere) return { unlock: "everywhere" };

  try {
    if (prf.enabled) return { unlock: await enablePasskeyUnlock() };
    await enableDeviceUnlock();
    return { unlock: "this-device" };
  } catch {
    return { unlock: null };
  }
}
