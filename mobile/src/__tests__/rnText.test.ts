/**
 * src/i18n/rn-text.js: in right-to-left every Text starts at the start of its
 * line (a Latin payee in an Arabic screen otherwise aligns left, by its own
 * script); in left-to-right the app gets React Native's own module untouched.
 */
import path from "path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { appReactNative, RN_TEXT } = require("../../scripts/i18n/app-react-native");

const ROOT = path.join(__dirname, "..", "..");

function load(rtl: boolean) {
  let mod: Record<string, unknown> = {};
  let RN: { Text: unknown; I18nManager: { isRTL: boolean } } = { Text: null, I18nManager: { isRTL: false } };
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    RN = require("react-native");
    RN.I18nManager.isRTL = rtl;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("../i18n/rn-text");
    RN.I18nManager.isRTL = false;
  });
  return { mod, RN };
}

describe("the app's react-native", () => {
  it("is React Native's own module in left-to-right", () => {
    const { mod, RN } = load(false);
    expect(mod).toBe(RN);
    expect(mod.Text).toBe(RN.Text);
  });

  it("starts every Text at the start of its line in right-to-left, explicit alignment winning", () => {
    const { mod, RN } = load(true);
    const Text = mod.Text as (p: Record<string, unknown>) => { type: unknown; props: { style: unknown } };
    expect(Text).not.toBe(RN.Text);
    expect(mod.View).toBe((RN as unknown as Record<string, unknown>).View);
    expect(Text({ children: "GH518" }).props.style).toEqual({ textAlign: "left" });
    const own = { textAlign: "center" };
    const el = Text({ style: own, children: "x" });
    expect(el.type).toBe(RN.Text);
    expect(el.props.style).toEqual([{ textAlign: "left" }, own]);
  });

  it("is what Metro gives the app's own code, and only that", () => {
    expect(appReactNative(path.join(ROOT, "src", "screens", "HomeScreen.tsx"), "react-native")).toBe(true);
    expect(appReactNative(path.join(ROOT, "src", "screens", "HomeScreen.tsx"), "react-native-svg")).toBe(false);
    expect(appReactNative(RN_TEXT, "react-native")).toBe(false);
    expect(appReactNative(path.join(ROOT, "node_modules", "lib", "index.js"), "react-native")).toBe(false);
    expect(RN_TEXT).toBe(path.join(ROOT, "src", "i18n", "rn-text.js"));
  });
});
