import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { useTheme } from "../theme";
import { Icon } from "../components/icon";
import { logger } from "../lib/logger";
import { parseSnapshot } from "../lib/widgets/snapshot";
import { syncWidgets, type WidgetSyncResult } from "../lib/widgets/sync";
import {
  canPinWidgets,
  getHideAmounts,
  pinWidget,
  readSnapshot,
  setHideAmounts,
  type WidgetKindKey,
} from "../../modules/finlynq-widgets";
import { tr, useT } from "../i18n";
import { formatDateLocale } from "../i18n/format";

// Each kind's title and description: widgets.kinds.<kind>.title / .description.
const WIDGETS: WidgetKindKey[] = ["leftToSpend", "upcoming", "netWorth", "quickAdd"];

/** How to add a widget by hand on this platform, in the active language. */
export function widgetsHowToAdd(): string {
  return tr(Platform.OS === "ios" ? "widgets.howToAddIos" : "widgets.howToAddAndroid");
}

function updatedLabel(ms: number | null | undefined): string {
  if (!ms) return tr("widgets.notUpdated");
  const when = formatDateLocale(
    ms,
    { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" },
    (d) => d.toLocaleString(),
  );
  return tr("widgets.updated", { time: when });
}

function refreshMessage(result: WidgetSyncResult): string | null {
  switch (result) {
    case "no-widgets":
      return tr("widgets.refreshNoWidgets");
    case "locked":
      return tr("widgets.refreshLocked");
    case "failed":
      return tr("widgets.refreshFailed");
    default:
      return null;
  }
}

export default function WidgetsScreen() {
  const { colors } = useTheme();
  const t = useT("widgets");
  const navigation = useNavigation();
  const [hide, setHide] = useState(() => getHideAmounts());
  const [updatedAtMs, setUpdatedAtMs] = useState(() => parseSnapshot(readSnapshot())?.updatedAtMs ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const canPin = canPinWidgets();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const toggleHide = useCallback((value: boolean) => {
    setHide(value);
    void setHideAmounts(value);
  }, []);

  const pin = useCallback((kind: WidgetKindKey) => {
    if (!pinWidget(kind)) setNote(widgetsHowToAdd());
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setNote(null);
    let result: WidgetSyncResult = "failed";
    try {
      result = await syncWidgets({ force: true });
    } catch (e) {
      logger.warn("widgets", "refresh failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    if (!alive.current) return;
    setRefreshing(false);
    setNote(refreshMessage(result));
    setUpdatedAtMs(parseSnapshot(readSnapshot())?.updatedAtMs ?? null);
  }, []);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          style={styles.back}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t("back")}
        >
          <Icon name="back" size={20} color={colors.primary} />
          <Text style={[styles.backText, { color: colors.primary }]}>{t("back")}</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
          {t("title")}
        </Text>
        <View style={{ width: 70 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {WIDGETS.map((kind) => (
          <View key={kind} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t(`kinds.${kind}.title`)}</Text>
            <Text style={[styles.body, { color: colors.mutedForeground }]}>{t(`kinds.${kind}.description`)}</Text>
            {canPin ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("addToHomeLabel", { widget: t(`kinds.${kind}.title`) })}
                activeOpacity={0.7}
                onPress={() => pin(kind)}
                style={styles.linkBtn}
              >
                <Text style={[styles.linkText, { color: colors.primary }]}>{t("addToHome")}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ))}
        {!canPin ? <Text style={[styles.footer, { color: colors.mutedForeground }]}>{widgetsHowToAdd()}</Text> : null}

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t("hideAmounts")}</Text>
              <Text style={[styles.body, { color: colors.mutedForeground }]}>
                {t("hideAmountsHint")}
              </Text>
            </View>
            <Switch accessibilityLabel={t("hideAmounts")} value={hide} onValueChange={toggleHide} />
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>{updatedLabel(updatedAtMs)}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={t("refreshLabel")}
            accessibilityState={{ disabled: refreshing, busy: refreshing }}
            disabled={refreshing}
            activeOpacity={0.7}
            onPress={refreshing ? undefined : refresh}
            style={[styles.refreshBtn, { backgroundColor: colors.primary, opacity: refreshing ? 0.6 : 1 }]}
          >
            {refreshing ? (
              <ActivityIndicator size="small" color={colors.primaryForeground} />
            ) : (
              <Icon name="refresh" size={16} color={colors.primaryForeground} />
            )}
            <Text style={[styles.refreshText, { color: colors.primaryForeground }]}>
              {refreshing ? t("refreshing") : t("refreshNow")}
            </Text>
          </TouchableOpacity>
          {note ? <Text style={[styles.note, { color: colors.destructive }]}>{note}</Text> : null}
        </View>

        <Text style={[styles.footer, { color: colors.mutedForeground }]}>{t("refreshNote")}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  back: { flexDirection: "row", alignItems: "center", gap: 2, width: 70 },
  backText: { fontSize: 15, fontWeight: "600" },
  title: { fontSize: 17, fontWeight: "700", flex: 1, textAlign: "center" },
  scroll: { padding: 16, paddingBottom: 32 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 12 },
  cardTitle: { fontSize: 15, fontWeight: "700", marginBottom: 4 },
  body: { fontSize: 13, lineHeight: 19 },
  linkBtn: { marginTop: 6, alignSelf: "flex-start", paddingVertical: 6 },
  linkText: { fontSize: 14, fontWeight: "700" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  switchText: { flex: 1 },
  refreshBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 10,
    paddingVertical: 11,
    marginTop: 10,
  },
  refreshText: { fontSize: 15, fontWeight: "700" },
  note: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  footer: { fontSize: 12, lineHeight: 17, marginBottom: 12 },
});
