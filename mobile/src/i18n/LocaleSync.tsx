/**
 * Keeps the phone's language in step with the account (`settings.locale`, the
 * setting the web's language picker writes). Runs whenever the app is
 * unlocked: a language chosen on the web shows on the phone at the next open,
 * and the reverse goes through Settings → Language (PUT on the same route).
 * An account that never chose keeps the device's language and writes nothing.
 */

import { useEffect, useRef } from "react";
import { Alert } from "react-native";
import { endpoints } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { tr, useLocale } from "./index";
import { getLocaleDef, isLocaleCode, type LocaleCode } from "./locales";

/** Switch to `next`, telling the person first when the app must restart for it. */
export async function switchLocale(
  current: LocaleCode,
  next: LocaleCode,
  setLocale: (code: LocaleCode) => Promise<"ok" | "restart">,
): Promise<void> {
  const flips = getLocaleDef(current).dir !== getLocaleDef(next).dir;
  if (!flips) {
    await setLocale(next);
    return;
  }
  const def = getLocaleDef(next);
  await new Promise<void>((resolve) => {
    Alert.alert(
      tr("settings.language.restartTitle"),
      tr("settings.language.restartBody", { language: def.nativeName }),
      [{ text: tr("common.ok"), onPress: () => resolve() }],
      { cancelable: false },
    );
  });
  await setLocale(next);
}

export function LocaleSync() {
  const { isUnlocked } = useAuth();
  const { locale, setLocale } = useLocale();
  const current = useRef(locale.code as LocaleCode);
  current.current = locale.code as LocaleCode;

  useEffect(() => {
    if (!isUnlocked) return;
    let cancelled = false;
    endpoints
      .getLocale()
      .then((res) => {
        if (cancelled || !res.success) return;
        const saved = res.data?.locale;
        if (isLocaleCode(saved) && saved !== current.current) {
          return switchLocale(current.current, saved, setLocale);
        }
      })
      .catch(() => {
        // Offline: keep the cached language.
      });
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, setLocale]);

  return null;
}
