// Standard Expo Metro config. Extending expo/metro-config silences the
// expo-doctor "custom metro config" check and ensures Expo's transformer/resolver.
const { getDefaultConfig } = require("expo/metro-config");
const { appReactNative, RN_TEXT } = require("./scripts/i18n/app-react-native");

const config = getDefaultConfig(__dirname);

// The app's own code gets `react-native` through src/i18n/rn-text.js, which in
// right-to-left starts every Text at the start of its line (see that file).
config.resolver.resolveRequest = (context, moduleName, platform) =>
  appReactNative(context.originModulePath, moduleName)
    ? { type: "sourceFile", filePath: RN_TEXT }
    : context.resolveRequest(context, moduleName, platform);

module.exports = config;
