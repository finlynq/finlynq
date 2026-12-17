// Settings → Language: the account's language (shared with the web app), with
// the same Beta marking and "suggest a correction" note as the web picker.
import React, { useState } from "react";
import {
  Alert,
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { endpoints } from "../api/client";
import { LOCALES, useLocale, useT, type LocaleCode } from "../i18n";
import { rowChevron } from "../i18n/active";
import { switchLocale } from "../i18n/LocaleSync";
import { useTheme } from "../theme";
import { Icon } from "./icon";

/** The GitHub form for a translation fix (same link as the web picker's). */
export const TRANSLATION_ISSUE_URL =
  "https://github.com/finlynq/finlynq/issues/new?template=translation.yml";

export function LanguageSettings() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT("settings.language");
  const tMore = useT("more");
  const { locale, setLocale } = useLocale();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const choose = async (code: LocaleCode) => {
    setOpen(false);
    if (code === locale.code || saving) return;
    setSaving(true);
    try {
      const res = await endpoints.setLocale(code);
      if (!res.success) {
        Alert.alert(t("label"), t("saveFailed"));
        return;
      }
      await switchLocale(locale.code as LocaleCode, code, setLocale);
    } catch {
      Alert.alert(t("label"), t("saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <TouchableOpacity
        style={styles.navRow}
        onPress={() => setOpen(true)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={t("label")}
      >
        <View style={styles.left}>
          <Text style={[styles.label, { color: colors.foreground }]}>{t("label")}</Text>
          <Text style={[styles.desc, { color: colors.mutedForeground }]}>{t("description")}</Text>
        </View>
        <Text style={[styles.value, { color: colors.mutedForeground }]} numberOfLines={1}>
          {locale.nativeName} {rowChevron()}
        </Text>
      </TouchableOpacity>

      {locale.beta ? (
        <View style={[styles.note, { borderColor: colors.border, backgroundColor: colors.muted }]}>
          <Text style={[styles.noteText, { color: colors.mutedForeground }]}>
            {t("betaNote", { feedback: tMore("sendFeedback") })}
          </Text>
          <TouchableOpacity
            onPress={() => Linking.openURL(TRANSLATION_ISSUE_URL).catch(() => {})}
            accessibilityRole="link"
          >
            <Text style={[styles.link, { color: colors.primary }]}>{t("reportLink")}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable
            style={[
              styles.sheet,
              { backgroundColor: colors.card, borderColor: colors.border, paddingBottom: insets.bottom + 12 },
            ]}
            onPress={() => {}}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: colors.foreground }]}>{t("label")}</Text>
              <TouchableOpacity onPress={() => setOpen(false)} accessibilityLabel={t("close")}>
                <Icon name="close" color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
            <FlatList
              data={LOCALES}
              keyExtractor={(l) => l.code}
              renderItem={({ item }) => {
                const selected = item.code === locale.code;
                return (
                  <TouchableOpacity
                    style={[styles.option, { borderBottomColor: colors.border }]}
                    onPress={() => choose(item.code)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <View style={styles.left}>
                      <Text style={[styles.optionName, { color: colors.foreground }]}>{item.nativeName}</Text>
                      <Text style={[styles.optionSub, { color: colors.mutedForeground }]}>{item.englishName}</Text>
                    </View>
                    {item.beta ? (
                      <View style={[styles.badge, { borderColor: colors.border }]}>
                        <Text style={[styles.badgeText, { color: colors.mutedForeground }]}>{t("beta")}</Text>
                      </View>
                    ) : null}
                    {selected ? <Icon name="check" color={colors.primary} /> : <View style={styles.checkSpace} />}
                  </TouchableOpacity>
                );
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 16 },
  navRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  left: { flex: 1, marginEnd: 12 },
  label: { fontSize: 15, fontWeight: "500" },
  desc: { fontSize: 12, marginTop: 2 },
  value: { fontSize: 15, fontWeight: "600", maxWidth: "45%" },
  note: { marginTop: 12, padding: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  noteText: { fontSize: 12, lineHeight: 17 },
  link: { fontSize: 13, fontWeight: "600", marginTop: 6 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "80%",
    borderTopStartRadius: 16,
    borderTopEndRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 8 },
  sheetTitle: { fontSize: 17, fontWeight: "700" },
  option: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  optionName: { fontSize: 16, fontWeight: "500" },
  optionSub: { fontSize: 12, marginTop: 2 },
  badge: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { fontSize: 11, fontWeight: "600" },
  checkSpace: { width: 18 },
});
