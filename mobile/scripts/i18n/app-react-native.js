// Which `react-native` imports go through src/i18n/rn-text.js (see that file):
// the app's own code under src/, never libraries and never the module itself.
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SRC = path.join(ROOT, "src") + path.sep;
const RN_TEXT = path.join(ROOT, "src", "i18n", "rn-text.js");

const appReactNative = (originModulePath, moduleName) =>
  moduleName === "react-native" && originModulePath.startsWith(SRC) && originModulePath !== RN_TEXT;

module.exports = { appReactNative, RN_TEXT };
