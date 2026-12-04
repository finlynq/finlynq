/**
 * GH #502: MFA sign-in must leave the session with a working data key.
 * GH #498: server redirects are relative paths, never built from request.url.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  putDEK,
  getDEK,
  promoteDEK,
  clearAllDEKs,
} from "@/lib/crypto/dek-cache";
import { relativeRedirect } from "@/lib/auth/relative-redirect";

const TTL = 60_000;
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const code = (p: string) =>
  read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("promoteDEK (GH #502)", () => {
  beforeEach(() => clearAllDEKs());

  it("the new session keeps a working key after the pending one is dropped", () => {
    putDEK("pending", Buffer.alloc(32, 0xab), TTL, "u1");
    const returned = promoteDEK("pending", "session", TTL, "u1");
    expect(getDEK("pending", "u1")).toBeNull();
    const cached = getDEK("session", "u1");
    expect(cached?.equals(Buffer.alloc(32, 0xab))).toBe(true);
    expect(returned?.equals(Buffer.alloc(32, 0xab))).toBe(true);
  });

  it("zeroes the pending entry's own buffer", () => {
    const pending = Buffer.alloc(32, 0xcd);
    putDEK("pending", pending, TTL, "u1");
    promoteDEK("pending", "session", TTL, "u1");
    expect(pending.every((b) => b === 0)).toBe(true);
  });

  it("returns null and creates nothing without a pending key or for another user", () => {
    expect(promoteDEK("nope", "session", TTL, "u1")).toBeNull();
    putDEK("pending", Buffer.alloc(32, 1), TTL, "u1");
    expect(promoteDEK("pending", "session", TTL, "u2")).toBeNull();
    expect(getDEK("session", "u1")).toBeNull();
    expect(getDEK("session", "u2")).toBeNull();
  });

  it("the verify route moves the key with promoteDEK and never reuses the pending buffer", () => {
    const src = code("src/app/api/auth/mfa/verify/route.ts");
    expect(src).toMatch(/promoteDEK\(pendingJti, jti,/);
    expect(src).not.toMatch(/putDEK\(/);
    const after = src.slice(src.indexOf("promoteDEK(pendingJti"));
    expect(after).not.toMatch(/pendingDek/);
  });
});

describe("relative redirects (GH #498)", () => {
  it("sends a path, not an absolute URL", () => {
    const res = relativeRedirect("/cloud");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/cloud");
  });

  it("refuses anything that is not a same-site path", () => {
    expect(() => relativeRedirect("//evil.example")).toThrow();
    expect(() => relativeRedirect("https://evil.example")).toThrow();
  });

  it("no auth redirect is built from the request's own address", () => {
    for (const p of [
      "src/lib/auth/zero-click-login.ts",
      "src/app/api/auth/verify-email/route.ts",
    ]) {
      const src = code(p);
      expect(src, p).not.toMatch(/NextResponse\.redirect\(/);
      expect(src, p).not.toMatch(/x-forwarded-host/);
      expect(src, p).toMatch(/relativeRedirect\(/);
    }
  });
});
