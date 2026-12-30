/**
 * Finlynq has been in Claude's own connector list since 2026-12-17. That entry
 * connects to finlynq.com only, so a self-hosted server (and dev) is still added
 * to Claude by its URL. Client-safe.
 */
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";

/** True when picking Finlynq from Claude's list connects to THIS site. */
export function claudeListConnectsHere(hostname: string): boolean {
  return hostname === "finlynq.com" || hostname === "www.finlynq.com";
}
