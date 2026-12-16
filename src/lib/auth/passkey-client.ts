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

type PrfResults = { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } };

function prfExtension(saltB64url: string) {
  return { prf: { eval: { first: new Uint8Array(base64URLStringToBuffer(saltB64url)) } } };
}

/**
 * Pull the PRF result out of a credential's extension results (and delete it
 * there, so the secret isn't also serialized into the response body).
 */
function isArrayBufferLike(value: unknown): value is ArrayBuffer {
  return (
    value instanceof ArrayBuffer ||
    Object.prototype.toString.call(value) === "[object ArrayBuffer]"
  );
}

function toArrayBuffer(value: unknown): ArrayBuffer | null {
  if (!value || typeof value !== "object") return null;
  if (isArrayBufferLike(value)) {
    const src = new Uint8Array(value);
    const copy = new Uint8Array(src.byteLength);
    copy.set(src);
    return copy.buffer;
  }
  if (ArrayBuffer.isView(value) && isArrayBufferLike(value.buffer)) {
    const src = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const copy = new Uint8Array(src.byteLength);
    copy.set(src);
    return copy.buffer;
  }
  return null;
}

export function takePrf(clientExtensionResults: unknown): { output: string | null; enabled: boolean } {
  const ext = (clientExtensionResults ?? {}) as { prf?: PrfResults };
  const prf = ext.prf;
  if (!prf) return { output: null, enabled: false };
  delete ext.prf;
  const buf = toArrayBuffer(prf.results?.first);
  if (!buf) return { output: null, enabled: prf.enabled === true };
  return { output: bufferToBase64URLString(buf), enabled: true };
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
