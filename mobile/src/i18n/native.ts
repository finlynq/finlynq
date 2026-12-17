/**
 * The native side of the language switch: what languages the device prefers,
 * and the right-to-left layout flag React Native reads at start-up.
 *
 * No new dependency: the device languages come from React Native itself
 * (iOS `AppleLanguages` through `Settings`, Android's `localeIdentifier`
 * through `I18nManager`), and the restart uses `expo-updates`' reload, which
 * works with over-the-air updates turned off (it only relaunches the bundle
 * the app shipped with). In development it falls back to `DevSettings.reload`.
 */

import { DevSettings, I18nManager, Platform, Settings } from "react-native";

/** The device's preferred language tags, most preferred first. */
export function deviceLanguageTags(): string[] {
  const tags: string[] = [];
  try {
    if (Platform.OS === "ios") {
      const list = Settings.get("AppleLanguages");
      if (Array.isArray(list)) tags.push(...list.filter((x): x is string => typeof x === "string"));
    }
  } catch {
    // Settings is iOS-only; ignore elsewhere
  }
  try {
    const id = I18nManager.getConstants().localeIdentifier;
    if (typeof id === "string" && id) tags.push(id);
  } catch {
    // older runtimes
  }
  try {
    tags.push(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    // no Intl
  }
  return tags;
}

/**
 * Make React Native lay out right to left (or not) and, when that differs from
 * how this launch was laid out, restart the app so it takes effect. The flag
 * is stored natively, so the next start is already in the right direction.
 * Returns true when a restart was started (or, with `restart` false, is
 * needed and was started anyway at start-up).
 */
export function applyDirection(rtl: boolean, _fromUser: boolean): boolean {
  try {
    I18nManager.allowRTL(rtl);
    I18nManager.forceRTL(rtl);
    // Right to left must swap left/right styles too (React Native's default).
    I18nManager.swapLeftAndRightInRTL(true);
  } catch {
    return false;
  }
  if (I18nManager.isRTL === rtl) return false;
  restartApp();
  return true;
}

/** Relaunch the JavaScript bundle (a fresh React Native start, same app version). */
export function restartApp(): void {
  // A short delay lets the language be cached and the alert close first.
  setTimeout(() => {
    if (__DEV__) {
      DevSettings.reload();
      return;
    }
    // Required lazily: the module is native and absent from unit tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Updates = require("expo-updates") as { reloadAsync: () => Promise<void> };
    Updates.reloadAsync().catch(() => {
      // Could not relaunch (should not happen in a release build): the new
      // direction applies the next time the app is opened.
    });
  }, 300);
}
