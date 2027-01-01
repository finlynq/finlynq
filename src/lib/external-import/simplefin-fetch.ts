/**
 * The fetch the SimpleFIN client uses. Its addresses come from the user's setup
 * token, and from whatever that server answers, so every request (claim, sync
 * and each redirect) goes through `publicFetch`: public https addresses only.
 *
 * A self-hosted server whose SimpleFIN server is on its own network can set
 * `PF_SIMPLEFIN_ALLOW_PRIVATE=true`. Ignored on the hosted service.
 */
import { simplefin } from "@finlynq/import-connectors";
import { isFinlynqCloud } from "@/lib/deployment";
import { isPublicHttpsUrl, publicFetch } from "@/lib/net/public-fetch";

export function simplefinPrivateAllowed(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PF_SIMPLEFIN_ALLOW_PRIVATE ?? "").trim().toLowerCase();
  return (v === "true" || v === "1" || v === "yes" || v === "on") && !isFinlynqCloud(env);
}

/** Refuse an address we would never ask. Status 0 = "reconnect the bank feed". */
export function assertSimplefinUrl(url: string): void {
  if (simplefinPrivateAllowed() || isPublicHttpsUrl(url)) return;
  throw new simplefin.SimpleFinApiError("The SimpleFIN address must be a public https address.", 0);
}

export async function simplefinFetch(url: string, init?: RequestInit): Promise<Response> {
  if (simplefinPrivateAllowed()) return fetch(url, init);
  assertSimplefinUrl(url);
  return publicFetch(url, init);
}
