/**
 * Translated files stay translated (docs/localization.md, Phase 4): no
 * hardcoded English JSX text or read-aloud props in the files listed in
 * scripts/i18n-converted-files.ts.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { findLiteralText } from "../scripts/i18n-literal-text";
import { I18N_CONVERTED_FILES } from "../scripts/i18n-converted-files";

const ROOT = path.resolve(__dirname, "..");

describe("translated files have no hardcoded English", () => {
  it("lists only files that exist, once each", () => {
    expect(new Set(I18N_CONVERTED_FILES).size).toBe(I18N_CONVERTED_FILES.length);
    for (const f of I18N_CONVERTED_FILES) expect(existsSync(path.join(ROOT, f)), f).toBe(true);
  });

  for (const file of I18N_CONVERTED_FILES) {
    it(file, () => {
      const found = findLiteralText(readFileSync(path.join(ROOT, file), "utf8"), file);
      expect(found.map((f) => `${file}:${f.line}: "${f.text}"`)).toEqual([]);
    });
  }

  it("the detector catches text and read props, and skips codes and symbols", () => {
    const src = `const a = <div title="Close dialog" aria-label={"Open"}>Hello there <b>USD</b> · {x} — 50%</div>;
const b = <p>{t("ok")}</p>; // fine
const c = <span>Skip me</span>; // i18n-ignore`;
    const found = findLiteralText(src).map((f) => f.text);
    expect(found).toEqual(expect.arrayContaining(["Close dialog", "Open", "Hello there"]));
    expect(found).not.toContain("USD");
    expect(found).not.toContain("Skip me");
  });
});
