import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Switch,
  Linking,
  Modal,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import Constants from "expo-constants";
import { useTheme, type DarkStyle, type ThemePreference } from "../theme";
import { LanguageSettings } from "../components/LanguageSettings";
import { useT } from "../i18n";
import { rowChevron } from "../i18n/active";
import { useAuth } from "../hooks/useAuth";
import { getServerUrl, endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { getLogs, clearLogs, type LogEntry, type LogLevel } from "../lib/logger";
import { PickerSheet } from "../components/picker-sheet";
import { CURRENCY_PICKER_OPTIONS, DISPLAY_CURRENCIES } from "../lib/constants";
import type { MoreStackParamList } from "../navigation/MoreStack";

type Nav = NativeStackNavigationProp<MoreStackParamList, "Settings">;

// Minutes; 0 = disabled. Labels are built where they render (active language).
const AUTO_LOCK_OPTIONS = [0, 1, 5, 15, 30];

const DARK_STYLE_OPTIONS: DarkStyle[] = ["black", "dim", "midnight"];

// Each value is also its catalog key under settings.theme.
const THEME_OPTIONS: ThemePreference[] = ["system", "light", "dark"];

export default function SettingsScreen() {
  const theme = useTheme();
  const t = useT("settings");
  const tc = useT("common");
  const tDark = useT("settings.darkStyle");
  const navigation = useNavigation<Nav>();
  const {
    signOut,
    saveServerUrl,
    biometricAvailable,
    biometricEnabled,
    setBiometricEnabled,
    autoLockMinutes,
    setAutoLockMinutes,
    isAdmin,
  } = useAuth();
  const [url, setUrl] = useState(getServerUrl());
  const [saved, setSaved] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [showLogs, setShowLogs] = useState(false);

  // 4a — display currency. `null` while loading; the row shows a dash until the
  // GET resolves. Picking a code PUTs it and flips `currencySaved` briefly.
  const [displayCurrency, setDisplayCurrency] = useState<string | null>(null);
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [currencySaved, setCurrencySaved] = useState(false);

  useEffect(() => {
    (async () => {
      const res = await endpoints.getDisplayCurrency();
      if (res.success) setDisplayCurrency(res.data?.displayCurrency ?? "CAD");
      else logger.warn("settings", "display-currency fetch failed", { error: res.error });
    })();
  }, []);

  const onPickCurrency = async (id: number) => {
    const code = DISPLAY_CURRENCIES[id]?.code;
    if (!code || code === displayCurrency) return;
    const prev = displayCurrency;
    setDisplayCurrency(code); // optimistic
    setCurrencySaved(false);
    const res = await endpoints.setDisplayCurrency(code);
    if (res.success) {
      setDisplayCurrency(res.data?.displayCurrency ?? code);
      setCurrencySaved(true);
      setTimeout(() => setCurrencySaved(false), 2000);
      logger.info("settings", "display currency changed", { code });
    } else {
      setDisplayCurrency(prev); // revert
      logger.warn("settings", "display-currency save failed", { error: res.error });
      Alert.alert(t("currencyChangeFailed"), res.error || tc("tryAgain"));
    }
  };

  // Destructive-data flow: which confirm is open ("wipe" = keep login, "delete"
  // = remove account), the typed password, and an in-flight guard.
  const [dataAction, setDataAction] = useState<null | "wipe" | "delete">(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // FINLYNQ-134 — enabling biometric sign-in while already logged in has no
  // password in memory to capture, so we prompt for it here before storing.
  const [bioPwModalOpen, setBioPwModalOpen] = useState(false);
  const [bioPw, setBioPw] = useState("");
  const [bioBusy, setBioBusy] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);

  const colors = theme.colors;

  // Biometric toggle. Disabling and the in-memory-creds enable path are
  // one-shot; enabling without creds in scope opens the password prompt.
  const handleBiometricToggle = async (next: boolean) => {
    if (!next) {
      await setBiometricEnabled(false);
      return;
    }
    const res = await setBiometricEnabled(true);
    if (res.ok) return;
    if ("needsPassword" in res) {
      setBioPw("");
      setBioError(null);
      setBioPwModalOpen(true);
      return;
    }
    Alert.alert(t("biometricAlertTitle"), res.error);
  };

  const confirmBiometricPassword = async () => {
    if (!bioPw) {
      setBioError(t("enterPasswordError"));
      return;
    }
    setBioBusy(true);
    setBioError(null);
    const res = await setBiometricEnabled(true, { password: bioPw });
    setBioBusy(false);
    if (res.ok) {
      setBioPwModalOpen(false);
      setBioPw("");
      return;
    }
    setBioError("error" in res ? res.error : t("bioEnableFailed"));
  };

  const closeBioModal = () => {
    if (bioBusy) return;
    setBioPwModalOpen(false);
    setBioPw("");
    setBioError(null);
  };

  const logColor = (level: LogLevel): string =>
    level === "error"
      ? colors.destructive
      : level === "warn"
        ? colors.primary
        : colors.mutedForeground;

  const refreshLogs = () => setLogs(getLogs().slice(-80).reverse());
  const toggleLogs = () => {
    if (!showLogs) refreshLogs();
    setShowLogs((v) => !v);
  };
  const handleClearLogs = () => {
    clearLogs();
    setLogs([]);
  };

  function logTime(ts: number): string {
    const d = new Date(ts);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  const handleSaveUrl = async () => {
    await saveServerUrl(url);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleSignOut = () => {
    Alert.alert(t("signOut"), t("signOutConfirm"), [
      { text: tc("cancel"), style: "cancel" },
      { text: t("signOut"), style: "destructive", onPress: signOut },
    ]);
  };

  const closeDataModal = () => {
    setDataAction(null);
    setPassword("");
  };

  const runDataAction = async () => {
    if (!password) {
      Alert.alert(t("passwordRequired"), t("passwordRequiredBody"));
      return;
    }
    const isDelete = dataAction === "delete";
    setBusy(true);
    try {
      const res = isDelete
        ? await endpoints.deleteAccount(password)
        : await endpoints.wipeData(password);
      if (res.success) {
        logger.info("settings", isDelete ? "account deleted" : "data wiped");
        closeDataModal();
        // The server evicts the session DEK (and drops the user on delete), so
        // the only valid next state is signed-out.
        Alert.alert(
          isDelete ? t("accountDeleted") : t("dataDeleted"),
          isDelete ? t("accountDeletedBody") : t("dataDeletedBody"),
          [{ text: tc("ok"), onPress: signOut }]
        );
      } else {
        logger.warn("settings", "data action rejected", { error: res.error });
        Alert.alert(t("couldNotComplete"), res.error || tc("tryAgain"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("settings", "data action threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.header, { color: colors.foreground }]}>{t("title")}</Text>

        {/* Server Connection */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.connection")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.label, { color: colors.mutedForeground }]}>{t("serverUrl")}</Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.secondary,
                color: colors.foreground,
                borderColor: colors.border,
              },
            ]}
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://finlynq.com" // i18n-ignore: URL example
            placeholderTextColor={colors.mutedForeground}
          />
          <TouchableOpacity
            style={[styles.button, { backgroundColor: colors.primary }]}
            onPress={handleSaveUrl}
          >
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
              {saved ? t("savedBang") : tc("save")}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Language — the account's language, shared with the web app. */}
        <LanguageSettings />

        {/* General — display currency. Converted screens (Dashboard / Accounts /
            Portfolio / Reports) refetch on focus, so the change is reflected on
            return without an explicit broadcast. */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.general")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => setCurrencyPickerOpen(true)}
            activeOpacity={0.7}
          >
            <View style={styles.settingLeft}>
              <Text style={[styles.settingLabel, { color: colors.foreground }]}>
                {t("displayCurrency")}
              </Text>
              <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
                {currencySaved ? t("saved") : t("displayCurrencyHint")}
              </Text>
            </View>
            <Text style={[styles.navValue, { color: colors.mutedForeground }]}>
              {displayCurrency ?? "—"} {rowChevron()}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Appearance — Light / Dark / System theme selector. */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.appearance")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.settingLabel, { color: colors.foreground }]}>{t("theme.label")}</Text>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
            {t("theme.hint")}
          </Text>
          <View style={styles.chipRow}>
            {THEME_OPTIONS.map((value) => (
              <TouchableOpacity
                key={value}
                onPress={() => theme.setPreference(value)}
                style={[
                  styles.chip,
                  {
                    backgroundColor:
                      theme.preference === value ? colors.primary : colors.secondary,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    {
                      color:
                        theme.preference === value
                          ? colors.primaryForeground
                          : colors.foreground,
                    },
                  ]}
                >
                  {t(`theme.${value}`)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Dark style — which dark palette dark mode uses (web's Black / Dim /
            Midnight). Stored on this device; light mode ignores it. */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.settingLabel, { color: colors.foreground }]}>{tDark("label")}</Text>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
            {tDark("description")}
          </Text>
          <View style={styles.chipRow}>
            {DARK_STYLE_OPTIONS.map((style) => {
              const selected = (theme.darkStyle ?? "black") === style;
              return (
                <TouchableOpacity
                  key={style}
                  onPress={() => theme.setDarkStyle?.(style)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected ? colors.primary : colors.secondary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: selected ? colors.primaryForeground : colors.foreground },
                    ]}
                  >
                    {tDark(style)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Reconciliation — link to the fuzzy-match threshold editor. */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.reconciliation")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate("ReconcileThresholds")}
            activeOpacity={0.7}
          >
            <View style={styles.settingLeft}>
              <Text style={[styles.settingLabel, { color: colors.foreground }]}>
                {t("matchThresholds")}
              </Text>
              <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
                {t("matchThresholdsHint")}
              </Text>
            </View>
            <Text style={[styles.navValue, { color: colors.mutedForeground }]}>{rowChevron()}</Text>
          </TouchableOpacity>
        </View>

        {/* Investments — how cost basis and gains are worked out. */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.investments")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={styles.navRow}
            onPress={() => navigation.navigate("CostBasis")}
            activeOpacity={0.7}
          >
            <View style={styles.settingLeft}>
              <Text style={[styles.settingLabel, { color: colors.foreground }]}>
                {t("costBasis")}
              </Text>
              <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
                {t("costBasisHint")}
              </Text>
            </View>
            <Text style={[styles.navValue, { color: colors.mutedForeground }]}>{rowChevron()}</Text>
          </TouchableOpacity>
        </View>

        {/* Security */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.security")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {/* Biometric */}
          {biometricAvailable && (
            <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
              <View style={styles.settingLeft}>
                <Text style={[styles.settingLabel, { color: colors.foreground }]}>
                  {t("biometricSignIn")}
                </Text>
                <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
                  {t("biometricSignInHint")}
                </Text>
              </View>
              <Switch
                value={biometricEnabled}
                onValueChange={handleBiometricToggle}
                trackColor={{ false: colors.secondary, true: colors.primary + "80" }}
                thumbColor={biometricEnabled ? colors.primary : colors.mutedForeground}
              />
            </View>
          )}

          {/* Auto-lock */}
          <View style={styles.settingSection}>
            <Text style={[styles.settingLabel, { color: colors.foreground }]}>
              {t("autoLock.label")}
            </Text>
            <Text style={[styles.settingDesc, { color: colors.mutedForeground }]}>
              {biometricEnabled ? t("autoLock.hintOn") : t("autoLock.hintOff")}
            </Text>
            <View style={styles.chipRow}>
              {AUTO_LOCK_OPTIONS.map((minutes) => (
                <TouchableOpacity
                  key={minutes}
                  onPress={() => setAutoLockMinutes(minutes)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor:
                        autoLockMinutes === minutes ? colors.primary : colors.secondary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      {
                        color:
                          autoLockMinutes === minutes
                            ? colors.primaryForeground
                            : colors.foreground,
                      },
                    ]}
                  >
                    {minutes === 0 ? t("autoLock.disabled") : t("autoLock.minutes", { count: minutes })}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Sign Out button */}
          <TouchableOpacity
            style={[styles.button, { backgroundColor: colors.destructive, marginTop: 12 }]}
            onPress={handleSignOut}
          >
            <Text style={[styles.buttonText, { color: colors.destructiveForeground }]}>
              {t("signOut")}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Data — destructive. Mirrors web Settings → Data (password-gated). */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.data")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground, marginBottom: 12 }]}>
            {t("deletePermanent")}
          </Text>
          <TouchableOpacity
            style={[styles.dangerOutlineBtn, { borderColor: colors.destructive }]}
            onPress={() => {
              setPassword("");
              setDataAction("wipe");
            }}
          >
            <Text style={[styles.dangerOutlineText, { color: colors.destructive }]}>
              {t("deleteAllData")}
            </Text>
          </TouchableOpacity>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground, marginTop: 6 }]}>
            {t("deleteAllDataHint")}
          </Text>
          <TouchableOpacity
            style={[styles.button, { backgroundColor: colors.destructive, marginTop: 14 }]}
            onPress={() => {
              setPassword("");
              setDataAction("delete");
            }}
          >
            <Text style={[styles.buttonText, { color: colors.destructiveForeground }]}>
              {t("deleteAccount")}
            </Text>
          </TouchableOpacity>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground, marginTop: 6 }]}>
            {t("deleteAccountHint")}
          </Text>
        </View>

        {/* Diagnostics — on-device view of the app log (no adb needed).
            Admin-only: hidden for regular accounts (incl. the public demo). */}
        {isAdmin && (
          <>
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.diagnostics")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.settingDesc, { color: colors.mutedForeground, marginBottom: 10 }]}>
            {t("diagnostics.description")}
          </Text>
          <View style={styles.diagBtnRow}>
            <TouchableOpacity
              style={[styles.diagBtn, { backgroundColor: colors.secondary, borderColor: colors.border }]}
              onPress={toggleLogs}
            >
              <Text style={[styles.diagBtnText, { color: colors.foreground }]}>
                {showLogs ? t("diagnostics.hideLog") : t("diagnostics.showLog")}
              </Text>
            </TouchableOpacity>
            {showLogs && (
              <>
                <TouchableOpacity
                  style={[styles.diagBtn, { backgroundColor: colors.secondary, borderColor: colors.border }]}
                  onPress={refreshLogs}
                >
                  <Text style={[styles.diagBtnText, { color: colors.foreground }]}>{t("diagnostics.refresh")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.diagBtn, { backgroundColor: colors.secondary, borderColor: colors.border }]}
                  onPress={handleClearLogs}
                >
                  <Text style={[styles.diagBtnText, { color: colors.destructive }]}>{t("diagnostics.clear")}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {showLogs && (
            <View style={[styles.logBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
              {logs.length === 0 ? (
                <Text style={[styles.logEmpty, { color: colors.mutedForeground }]}>
                  {t("diagnostics.empty")}
                </Text>
              ) : (
                logs.map((e, i) => (
                  <Text key={i} style={[styles.logLine, { color: logColor(e.level) }]}>
                    {logTime(e.ts)} {e.level.toUpperCase()} {e.tag}: {e.msg}
                  </Text>
                ))
              )}
            </View>
          )}
        </View>
          </>
        )}

        {/* About */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.about")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.aboutRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.aboutLabel, { color: colors.mutedForeground }]}>{t("about.app")}</Text>
            <Text style={[styles.aboutValue, { color: colors.foreground }]}>Finlynq</Text>
          </View>
          <View style={[styles.aboutRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.aboutLabel, { color: colors.mutedForeground }]}>{t("about.version")}</Text>
            <Text style={[styles.aboutValue, { color: colors.foreground }]}>
              {Constants.expoConfig?.version ?? "—"}
            </Text>
          </View>
          <View style={[styles.aboutRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.aboutLabel, { color: colors.mutedForeground }]}>{t("about.platform")}</Text>
            <Text style={[styles.aboutValue, { color: colors.foreground }]}>
              {"React Native + Expo" /* i18n-ignore: product names */}
            </Text>
          </View>
          <View style={styles.aboutRow}>
            <Text style={[styles.aboutLabel, { color: colors.mutedForeground }]}>{t("about.server")}</Text>
            <Text style={[styles.aboutValue, { color: colors.foreground }]} numberOfLines={1}>
              {getServerUrl()}
            </Text>
          </View>
        </View>

        {/* Legal — required for the Play listing + Data Safety form. */}
        <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>{t("sections.legal")}</Text>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <TouchableOpacity
            style={[styles.aboutRow, { borderBottomColor: colors.border }]}
            onPress={() => Linking.openURL("https://finlynq.com/privacy")}
          >
            <Text style={[styles.aboutLabel, { color: colors.foreground }]}>{t("privacyPolicy")}</Text>
            <Text style={[styles.aboutValue, { color: colors.primary }]}>↗</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.aboutRow}
            onPress={() => Linking.openURL("https://finlynq.com/terms")}
          >
            <Text style={[styles.aboutLabel, { color: colors.foreground }]}>{t("termsOfService")}</Text>
            <Text style={[styles.aboutValue, { color: colors.primary }]}>↗</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: colors.mutedForeground }]}>
            {t("footer")}
          </Text>
        </View>
      </ScrollView>

      {/* Password-gated confirmation for delete-data / delete-account. */}
      <Modal
        visible={dataAction !== null}
        transparent
        animationType="fade"
        onRequestClose={closeDataModal}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>
              {dataAction === "delete" ? t("deleteAccountTitle") : t("deleteDataTitle")}
            </Text>
            <Text style={[styles.modalDesc, { color: colors.mutedForeground }]}>
              {dataAction === "delete" ? t("deleteAccountBody") : t("deleteDataBody")}
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.secondary, color: colors.foreground, borderColor: colors.border, marginTop: 4 },
              ]}
              value={password}
              onChangeText={setPassword}
              placeholder={t("passwordPlaceholder")}
              placeholderTextColor={colors.mutedForeground}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Text style={[styles.modalNote, { color: colors.mutedForeground }]}>
              {t("twoFactorNote")}
            </Text>
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.secondary }]}
                onPress={closeDataModal}
                disabled={busy}
              >
                <Text style={[styles.modalBtnText, { color: colors.foreground }]}>{tc("cancel")}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.destructive }]}
                onPress={runDataAction}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={colors.destructiveForeground} />
                ) : (
                  <Text style={[styles.modalBtnText, { color: colors.destructiveForeground }]}>
                    {dataAction === "delete" ? t("deleteAccount") : t("deleteData")}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* FINLYNQ-134 — password prompt shown when enabling biometric sign-in
          while already logged in (no credentials in memory to capture). */}
      <Modal
        visible={bioPwModalOpen}
        transparent
        animationType="fade"
        onRequestClose={closeBioModal}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>
              {t("enableBioTitle")}
            </Text>
            <Text style={[styles.modalDesc, { color: colors.mutedForeground }]}>
              {t("enableBioBody")}
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.secondary, color: colors.foreground, borderColor: colors.border, marginTop: 4 },
              ]}
              value={bioPw}
              onChangeText={setBioPw}
              placeholder={t("passwordPlaceholder")}
              placeholderTextColor={colors.mutedForeground}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            {bioError && (
              <Text style={[styles.modalNote, { color: colors.destructive }]}>{bioError}</Text>
            )}
            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.secondary }]}
                onPress={closeBioModal}
                disabled={bioBusy}
              >
                <Text style={[styles.modalBtnText, { color: colors.foreground }]}>{tc("cancel")}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: colors.primary }]}
                onPress={confirmBiometricPassword}
                disabled={bioBusy}
              >
                {bioBusy ? (
                  <ActivityIndicator size="small" color={colors.primaryForeground} />
                ) : (
                  <Text style={[styles.modalBtnText, { color: colors.primaryForeground }]}>{t("enable")}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Display-currency picker (4a). */}
      <PickerSheet
        visible={currencyPickerOpen}
        title={t("displayCurrency")}
        options={CURRENCY_PICKER_OPTIONS}
        selectedId={
          displayCurrency
            ? DISPLAY_CURRENCIES.findIndex((c) => c.code === displayCurrency)
            : null
        }
        onSelect={onPickCurrency}
        onClose={() => setCurrencyPickerOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: 16, paddingBottom: 32 },
  header: { fontSize: 28, fontWeight: "800", marginBottom: 16 },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "600",
    marginBottom: 8,
    marginTop: 4,
    letterSpacing: 0.5,
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 16,
  },
  label: { fontSize: 13, fontWeight: "600", marginBottom: 8 },
  input: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
    marginBottom: 12,
  },
  button: {
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontSize: 15, fontWeight: "600" },
  dangerOutlineBtn: {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dangerOutlineText: { fontSize: 15, fontWeight: "600" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    width: "100%",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
  },
  modalTitle: { fontSize: 18, fontWeight: "700", marginBottom: 8 },
  modalDesc: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  modalNote: { fontSize: 12, marginTop: 8, marginBottom: 4 },
  modalBtnRow: { flexDirection: "row", gap: 10, marginTop: 12 },
  modalBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  modalBtnText: { fontSize: 15, fontWeight: "700" },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  settingLeft: { flex: 1, marginEnd: 12 },
  settingLabel: { fontSize: 15, fontWeight: "500" },
  settingDesc: { fontSize: 12, marginTop: 2 },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  navValue: { fontSize: 15, fontWeight: "600" },
  settingSection: { paddingVertical: 12 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
  diagBtnRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  diagBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  diagBtnText: { fontSize: 13, fontWeight: "600" },
  logBox: {
    marginTop: 12,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
  },
  logEmpty: { fontSize: 12 },
  logLine: { fontSize: 11, fontFamily: "monospace", marginBottom: 3, lineHeight: 15 },
  aboutRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  aboutLabel: { fontSize: 14 },
  aboutValue: { fontSize: 14, fontWeight: "500" },
  footer: { alignItems: "center", paddingVertical: 24 },
  footerText: { fontSize: 13 },
});
