import React, { useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider, useTheme } from "./src/theme";
import { AuthProvider } from "./src/hooks/useAuth";
import RootNavigator from "./src/navigation/RootNavigator";
import { I18nProvider, initialLocale, type LocaleCode } from "./src/i18n";
import { LocaleSync } from "./src/i18n/LocaleSync";

// The status-bar style follows the resolved theme mode, so it must read the
// context from INSIDE the provider (the old static value never updated).
function ThemedStatusBar() {
  const { mode } = useTheme();
  return <StatusBar style={mode === "dark" ? "light" : "dark"} />;
}

export default function App() {
  // The language is read from the device cache before the first screen, so
  // the app never flashes English (or the wrong direction) on start.
  const [locale, setLocale] = useState<LocaleCode | null>(null);
  useEffect(() => {
    initialLocale().then(setLocale, () => setLocale("en"));
  }, []);
  if (!locale) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <I18nProvider initial={locale}>
        <ThemeProvider>
          <AuthProvider>
            <LocaleSync />
            <SafeAreaProvider>
              <ThemedStatusBar />
              <RootNavigator />
            </SafeAreaProvider>
          </AuthProvider>
        </ThemeProvider>
      </I18nProvider>
    </GestureHandlerRootView>
  );
}
