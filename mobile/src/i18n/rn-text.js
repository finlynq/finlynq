/**
 * The app's `react-native`, with one change in right-to-left: `Text` starts
 * aligned to the start of its line.
 *
 * Without a `textAlign`, iOS (natural alignment) and Android (no gravity) align
 * each text by its OWN script, so a Latin payee, account or category name in an
 * Arabic or Urdu screen sits on the left of its row, glued to the amount.
 * `textAlign: "left"` is flipped to the right by React Native in RTL on both
 * platforms, so putting it FIRST in every `Text`'s style aligns user data with
 * the rest of the screen while any explicit `textAlign` still wins.
 *
 * metro.config.js resolves `react-native` to this file for everything under
 * src/ (except this file). `I18nManager.isRTL` is fixed for the life of the
 * process (a direction change restarts the app), so in left-to-right, and so
 * in English, this is React Native's own module and `Text`, untouched.
 * Pinned by src/__tests__/rnText.test.ts.
 */
const React = require("react");
const RN = require("react-native");

// react-native-web (the render harness only) marks every text dir="auto" and
// does not flip "left", so it needs the physical side.
const START = { textAlign: RN.Platform.OS === "web" ? "right" : "left" };

function StartText(props) {
  const style = props.style == null ? START : [START, props.style];
  return React.createElement(RN.Text, { ...props, style });
}
StartText.displayName = "Text";

module.exports = RN.I18nManager.isRTL
  ? new Proxy(RN, { get: (target, key) => (key === "Text" ? StartText : Reflect.get(target, key)) })
  : RN;
