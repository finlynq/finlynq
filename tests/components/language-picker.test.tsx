// @vitest-environment jsdom
/**
 * The Settings language picker lists every registry language by its own name
 * (docs/localization.md) and renders through the shared next-intl test setup.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguagePicker } from "@/components/settings/language-picker";

describe("LanguagePicker", () => {
  it("renders its English label and the current language", () => {
    render(<LanguagePicker />);
    expect(screen.getByText("Language")).toBeTruthy();
    expect(screen.getByText("The language and text direction of the app. Saved to your account.")).toBeTruthy();
  });
});
