/**
 * A tool that hits data its connection's key cannot decrypt used to answer
 * with Node's raw AES-GCM text, "Unsupported state or unable to authenticate
 * data", which tells neither the user nor the assistant what is wrong. The
 * HTTP MCP route rewrites that one error into this message.
 */

const AES_GCM_AUTH_FAILURE = "unable to authenticate data";

export const MCP_DECRYPT_FAILURE_MESSAGE =
  "Some of this account's data could not be decrypted with the key this connection carries. " +
  "Reconnect Finlynq (or create a new API key) after signing in to the web app. " +
  "If names show as blank in the web app too, part of the data was encrypted under an older key; contact support.";

export function isDecryptAuthFailure(text: unknown): boolean {
  return typeof text === "string" && text.toLowerCase().includes(AES_GCM_AUTH_FAILURE);
}

type ToolResult = { isError?: boolean; content?: Array<{ type: string; text?: string }> };

/** Replace a raw decrypt-failure error result with the readable message. */
export function rewriteDecryptFailure<T>(result: T): T {
  const r = result as ToolResult | null | undefined;
  if (!r || !r.isError || !Array.isArray(r.content)) return result;
  if (!r.content.some((c) => c.type === "text" && isDecryptAuthFailure(c.text))) return result;
  return {
    ...r,
    content: [{ type: "text", text: `Error: ${MCP_DECRYPT_FAILURE_MESSAGE}` }],
  } as T;
}
