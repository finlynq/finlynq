/**
 * GH #500: recovery codes for two-factor sign-in, and the settings card's QR.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  generateRecoveryCodes,
  normalizeRecoveryCode,
  hashRecoveryCode,
  isTotpCode,
  RECOVERY_CODE_COUNT,
} from "@/lib/auth/recovery-codes";
import { qrPath } from "@/components/settings/two-factor-card";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("recovery code rules", () => {
  it("issues ten distinct codes shaped xxxx-xxxx-xxxx with no look-alike letters", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const c of codes) {
      expect(c).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    }
  });

  it("reads a code however it is typed", () => {
    expect(normalizeRecoveryCode("ABCD-efgh-JKMN")).toBe("abcdefghjkmn");
    expect(normalizeRecoveryCode(" abcd efgh jkmn ")).toBe("abcdefghjkmn");
    expect(normalizeRecoveryCode("abcdefghjkmn")).toBe("abcdefghjkmn");
  });

  it("rejects what cannot be a code", () => {
    expect(normalizeRecoveryCode("123456")).toBeNull();
    expect(normalizeRecoveryCode("abcd-efgh-jkm")).toBeNull();
    expect(normalizeRecoveryCode("abcd-efgh-jkm0")).toBeNull(); // 0 is not in the alphabet
    expect(normalizeRecoveryCode("abcd-efgh-jkml")).toBeNull(); // nor is l
    expect(normalizeRecoveryCode("")).toBeNull();
  });

  it("tells an authenticator code from a recovery code", () => {
    expect(isTotpCode("123456")).toBe(true);
    expect(isTotpCode(" 123456 ")).toBe(true);
    expect(isTotpCode("abcd-efgh-jkmn")).toBe(false);
    expect(isTotpCode("1234567")).toBe(false);
  });

  it("hashes per user, so one user's code is not another's", () => {
    const a = hashRecoveryCode("user-a", "abcdefghjkmn");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(hashRecoveryCode("user-a", "abcdefghjkmn"));
    expect(a).not.toBe(hashRecoveryCode("user-b", "abcdefghjkmn"));
    expect(a).not.toContain("abcdefghjkmn");
  });
});

describe("wiring", () => {
  it("both MFA routes take recovery codes through the store, and enabling issues them", () => {
    const verify = read("src/app/api/auth/mfa/verify/route.ts");
    expect(verify).toMatch(/consumeRecoveryCode\(user\.id, code\)/);
    const setup = read("src/app/api/auth/mfa/setup/route.ts");
    expect(setup).toMatch(/replaceRecoveryCodes\(userId\)/);
    expect(setup).toMatch(/deleteRecoveryCodes\(userId\)/);
    expect(setup).toMatch(/regenerate_recovery_codes/);
  });

  it("only the store touches the table, and it never stores a code as typed", () => {
    const store = read("src/lib/auth/recovery-codes-store.ts");
    expect(store).toMatch(/codeHash: hashRecoveryCode\(/);
    expect(store).toMatch(/isNull\(mfaRecoveryCodes\.usedAt\)/);
  });

  it("clearing all data removes the codes", () => {
    expect(read("src/lib/auth/queries.ts")).toMatch(/tx\.delete\(s\.mfaRecoveryCodes\)/);
  });
});

describe("qrPath", () => {
  it("draws a square code with the three finder corners", () => {
    const { path, size } = qrPath("otpauth://totp/Finlynq:demo?secret=JBSWY3DPEHPK3PXP&issuer=Finlynq");
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 21) % 4).toBe(0);
    // Top-left, top-right and bottom-left modules are always dark.
    expect(path).toContain("M0 0h1v1h-1z");
    expect(path).toContain(`M${size - 1} 0h1v1h-1z`);
    expect(path).toContain(`M0 ${size - 1}h1v1h-1z`);
  });
});
