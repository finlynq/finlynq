import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import type { FeedbackType } from "../../../shared/types";
import type { MoreStackParamList } from "../navigation/MoreStack";
import { useT } from "../i18n";
import { feedbackTypeLabel } from "../lib/feedback";

const TYPES: FeedbackType[] = ["bug", "idea", "question", "other"];

export default function FeedbackScreen() {
  const { colors } = useTheme();
  const t = useT("feedback");
  const tc = useT("common");
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList, "Feedback">>();

  const [type, setType] = useState<FeedbackType>("bug");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSend = async () => {
    if (!message.trim()) {
      Alert.alert(tc("error"), t("enterMessage"));
      return;
    }
    setSaving(true);
    try {
      const res = await endpoints.submitFeedback({ type, message: message.trim() });
      if (res.success) {
        logger.info("feedback", "submitted", { type });
        Alert.alert(t("thanks"), t("sent"), [
          { text: tc("ok"), onPress: () => navigation.goBack() },
        ]);
      } else {
        logger.warn("feedback", "submit rejected", { error: res.error });
        Alert.alert(tc("error"), "error" in res ? res.error : t("sendFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("feedback", "submit threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined} // i18n-ignore: prop value, not text
      >
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>{t("title")}</Text>
          <TouchableOpacity onPress={handleSend} disabled={saving}>
            {saving ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[styles.saveBtn, { color: colors.primary }]}>{t("send")}</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {/* Type */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("typeLabel")}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={fieldStyles.chipRow}>
                {TYPES.map((value) => {
                  const active = value === type;
                  return (
                    <TouchableOpacity
                      key={value}
                      onPress={() => setType(value)}
                      style={[
                        fieldStyles.chip,
                        {
                          backgroundColor: active ? colors.primary : colors.secondary,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          fieldStyles.chipText,
                          { color: active ? colors.primaryForeground : colors.foreground },
                        ]}
                      >
                        {feedbackTypeLabel(value)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Message */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("messageLabel")}</Text>
              <TextInput
                style={[
                  fieldStyles.input,
                  {
                    color: colors.foreground,
                    backgroundColor: colors.secondary,
                    borderColor: colors.border,
                    minHeight: 120,
                    textAlignVertical: "top",
                  },
                ]}
                value={message}
                onChangeText={setMessage}
                placeholder={t("messagePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                maxLength={4000}
                multiline
                autoFocus
              />
            </View>

            <Text style={[fieldStyles.hint, { color: colors.mutedForeground }]}>
              {t("sensitiveHint")}
            </Text>
          </View>

          {/* popTo, not navigate: this screen is a modal, and a card pushed from a
              modal lands behind it on iOS. popTo closes the modal first, and goes
              back to the list when that is where the modal was opened from. */}
          <TouchableOpacity
            accessibilityRole="link"
            onPress={() => navigation.popTo("FeedbackThreads")}
            style={styles.threadsLink}
          >
            <Text style={[styles.threadsLinkText, { color: colors.primary }]}>
              {t("seeThreads")}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { fontSize: 15, fontWeight: "600" },
  title: { fontSize: 17, fontWeight: "700" },
  saveBtn: { fontSize: 15, fontWeight: "700" },
  scroll: { padding: 16, paddingBottom: 32 },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 12,
  },
  threadsLink: { alignSelf: "center", paddingVertical: 8 },
  threadsLinkText: { fontSize: 14, fontWeight: "700" },
});

const fieldStyles = StyleSheet.create({
  container: { marginBottom: 16 },
  label: { fontSize: 12, fontWeight: "600", marginBottom: 6 },
  input: {
    fontSize: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chipRow: { flexDirection: "row" },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginEnd: 8,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
  hint: { fontSize: 12, lineHeight: 16 },
});
