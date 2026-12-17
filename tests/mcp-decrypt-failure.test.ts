/**
 * An MCP call that meets data its key cannot decrypt: names come back null
 * (not a thrown AES-GCM error that fails the whole call), and any other
 * decrypt failure is reported in plain words.
 */
import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { encryptField } from "@/lib/crypto/envelope";
import { decryptNameish, decryptTxRowFields } from "../mcp-server/tools/_shared";
import { MCP_DECRYPT_FAILURE_MESSAGE, isDecryptAuthFailure, rewriteDecryptFailure } from "@/lib/mcp/decrypt-failure";

const keyA = randomBytes(32);
const keyB = randomBytes(32);

describe("MCP names under the wrong key", () => {
  it("returns null for an unreadable name and keeps the readable ones", () => {
    const rows = decryptNameish(
      [
        { id: 1, name_ct: encryptField(keyA, "Groceries") },
        { id: 2, name_ct: encryptField(keyB, "Rent") },
      ],
      keyA,
    );
    expect(rows[0].name).toBe("Groceries");
    expect(rows[1].name).toBeNull();
  });

  it("nulls an unreadable payee instead of throwing", () => {
    const row = decryptTxRowFields(keyA, { payee: encryptField(keyB, "Shop"), note: encryptField(keyA, "hi"), tags: "" });
    expect(row.payee).toBeNull();
    expect(row.note).toBe("hi");
  });
});

describe("readable decrypt-failure message", () => {
  it("rewrites only the AES-GCM auth failure", () => {
    const raw = { isError: true, content: [{ type: "text", text: "Unsupported state or unable to authenticate data" }] };
    const out = rewriteDecryptFailure(raw);
    expect(out.content[0].text).toBe(`Error: ${MCP_DECRYPT_FAILURE_MESSAGE}`);
    const other = { isError: true, content: [{ type: "text", text: "Error: account not found" }] };
    expect(rewriteDecryptFailure(other)).toBe(other);
    const ok = { content: [{ type: "text", text: "unable to authenticate data" }] };
    expect(rewriteDecryptFailure(ok)).toBe(ok);
    expect(isDecryptAuthFailure(undefined)).toBe(false);
  });

  it("is wired into the HTTP MCP route's tools/call handler", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/app/api/mcp/route.ts"), "utf8");
    expect(src).toMatch(/CallToolRequestSchema\.shape\.method\.value,\s*async \(req: unknown, extra: unknown\) => rewriteDecryptFailure\(/);
  });
});
