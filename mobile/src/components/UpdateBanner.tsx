import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useAppUpdate } from "../hooks/useAppUpdate";
import { useTheme } from "../theme";
import { useT } from "../i18n";

/** Shown on Home when the store has a newer release. "Not now" lasts until the next one. */
export function UpdateBanner() {
  const { colors } = useTheme();
  const t = useT("updateBanner");
  const { update, dismiss, openStore } = useAppUpdate();
  if (!update) return null;

  return (
    <View style={[styles.banner, { backgroundColor: colors.card, borderColor: colors.primary }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>{t("title")}</Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        {t("body", { store: update.store })}
      </Text>
      <View style={styles.actions}>
        <TouchableOpacity style={styles.button} onPress={dismiss} accessibilityRole="button">
          <Text style={[styles.buttonText, { color: colors.mutedForeground }]}>{t("notNow")}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: colors.primary }]}
          onPress={openStore}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>{t("update")}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: 12, borderWidth: 1, padding: 12, marginBottom: 12 },
  title: { fontSize: 14, fontWeight: "700", marginBottom: 2 },
  body: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 10 },
  button: { borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 13, fontWeight: "700" },
});
