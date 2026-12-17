import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from "react-native";
import { useTheme } from "../theme";
import { getServerUrl } from "../api/client";
import { FinlynqLogo } from "../components/FinlynqLogo";
import type { RegisterPayload } from "../../../shared/types";
import { canSubmitMfaCode } from "../lib/mfa";
import { useT } from "../i18n";
import { ltrIsolate } from "../i18n/active";

interface Props {
  onLogin: (
    identifier: string,
    password: string,
    opts?: { enableBiometric?: boolean }
  ) => Promise<boolean>;
  onRegister: (payload: RegisterPayload) => Promise<boolean>;
  onServerUrlChange: (url: string) => void | Promise<void>;
  error: string | null;
  isLoading: boolean;
  /** Device has biometric hardware — gates the "Enable biometric sign-in" opt-in. */
  biometricAvailable?: boolean;
  /** GH #506 — the password was accepted; ask for the two-factor code. */
  mfaRequired?: boolean;
  onVerifyMfa?: (code: string) => Promise<boolean>;
  onCancelMfa?: () => void;
}

export default function LoginScreen({
  onLogin,
  onRegister,
  onServerUrlChange,
  error,
  isLoading,
  biometricAvailable,
  mfaRequired,
  onVerifyMfa,
  onCancelMfa,
}: Props) {
  const theme = useTheme();
  const colors = theme.colors;
  const t = useT("login");
  const [isRegisterMode, setIsRegisterMode] = useState(false);

  // Login uses a single identifier (username OR email); register splits them.
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [acknowledgeNoRecovery, setAcknowledgeNoRecovery] = useState(false);
  // FINLYNQ-134 — opt into biometric sign-in at login (login mode only). Checking
  // it captures the password during login, so the feature can never be "enabled
  // but nothing stored", and it's discoverable instead of buried in Settings.
  const [enableBiometric, setEnableBiometric] = useState(false);

  // GH #506 — the two-factor step.
  const [mfaCode, setMfaCode] = useState("");
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false);

  const [serverUrl, setServerUrl] = useState(getServerUrl());
  const [showServer, setShowServer] = useState(false);

  // When registering without an email there is no password-recovery path —
  // the backend requires an explicit acknowledgement.
  const needsAck = isRegisterMode && email.trim().length === 0;

  const canSubmit = isRegisterMode
    ? !!username.trim() && !!password && (!needsAck || acknowledgeNoRecovery)
    : !!identifier.trim() && !!password;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    // Apply + persist the server URL before authenticating so the request
    // hits the right backend (important on first run).
    await onServerUrlChange(serverUrl);
    if (isRegisterMode) {
      onRegister({
        username: username.trim(),
        email: email.trim() || undefined,
        password,
        displayName: displayName.trim() || undefined,
        acknowledgeNoRecovery: email.trim() ? undefined : true,
      });
    } else {
      onLogin(identifier.trim(), password, { enableBiometric });
    }
  };

  if (mfaRequired) {
    const canVerify = !isLoading && canSubmitMfaCode(mfaCode, mfaUseRecovery);
    const submitCode = async () => {
      if (!canVerify) return;
      const ok = await onVerifyMfa?.(mfaCode);
      if (!ok) setMfaCode("");
    };
    return (
      <KeyboardAvoidingView
        style={[styles.container, { backgroundColor: colors.background }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"} // i18n-ignore: prop value, not text
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <View style={[styles.logoBadge, { backgroundColor: colors.sidebar }]}>
              <FinlynqLogo size={38} color={colors.primary} />
            </View>
            <Text style={[styles.title, { color: colors.foreground }]}>{t("mfaTitle")}</Text>
            <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
              {mfaUseRecovery ? t("mfaRecoveryHint") : t("mfaCodeHint")}
            </Text>
            <View style={styles.inputRow}>
              <TextInput
                testID="mfa-code-input"
                style={[
                  styles.input,
                  styles.mfaInput,
                  {
                    backgroundColor: colors.card,
                    color: colors.foreground,
                    borderColor: error ? colors.destructive : colors.border,
                  },
                ]}
                value={mfaCode}
                onChangeText={(v) => setMfaCode(mfaUseRecovery ? v : v.replace(/\D/g, "").slice(0, 6))}
                placeholder={mfaUseRecovery ? "abcd-efgh-jkmn" : "000000"} // i18n-ignore: code format example
                placeholderTextColor={colors.mutedForeground}
                keyboardType={mfaUseRecovery ? "default" : "number-pad"} // i18n-ignore: prop value, not text
                textContentType={mfaUseRecovery ? "none" : "oneTimeCode"} // i18n-ignore: prop value, not text
                autoComplete={mfaUseRecovery ? "off" : "one-time-code"} // i18n-ignore: prop value, not text
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                maxLength={mfaUseRecovery ? 40 : 6}
                onSubmitEditing={submitCode}
                returnKeyType="done"
              />
            </View>
            {error && (
              <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>
            )}
            <TouchableOpacity
              testID="mfa-verify"
              style={[styles.button, { backgroundColor: colors.primary, opacity: canVerify ? 1 : 0.6 }]}
              onPress={canVerify ? submitCode : undefined}
              disabled={!canVerify}
            >
              {isLoading ? (
                <ActivityIndicator color={colors.primaryForeground} />
              ) : (
                <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>{t("verify")}</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.switchRow}
              onPress={() => {
                setMfaUseRecovery((v) => !v);
                setMfaCode("");
              }}
            >
              <Text style={[styles.switchText, { color: colors.primary }]}>
                {mfaUseRecovery ? t("useAuthenticator") : t("useRecovery")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.switchRow}
              onPress={() => {
                setMfaCode("");
                setMfaUseRecovery(false);
                onCancelMfa?.();
              }}
            >
              <Text style={[styles.switchText, { color: colors.mutedForeground }]}>{t("backToSignIn")}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"} // i18n-ignore: prop value, not text
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.content}>
          {/* Logo — mirrors the launcher icon (amber mark on the dark brand tile) */}
          <View style={[styles.logoBadge, { backgroundColor: colors.sidebar }]}>
            <FinlynqLogo size={38} color={colors.primary} />
          </View>

          <Text style={[styles.title, { color: colors.foreground }]}>
            {isRegisterMode ? t("createAccount") : t("signIn")}
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            {isRegisterMode ? t("registerSubtitle") : t("signInSubtitle")}
          </Text>

          {/* Display Name (register only) */}
          {isRegisterMode && (
            <View style={styles.inputRow}>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.secondary,
                    color: colors.foreground,
                    borderColor: colors.border,
                  },
                ]}
                placeholder={t("displayNamePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                value={displayName}
                onChangeText={setDisplayName}
                autoCapitalize="words"
                returnKeyType="next"
              />
            </View>
          )}

          {/* Username (register) */}
          {isRegisterMode && (
            <View style={styles.inputRow}>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.secondary,
                    color: colors.foreground,
                    borderColor: error ? colors.destructive : colors.border,
                  },
                ]}
                placeholder={t("usernamePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                value={username}
                onChangeText={setUsername}
                autoComplete="username-new"
                textContentType="username"
                importantForAutofill="yes"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
              />
            </View>
          )}

          {/* Identifier (login) */}
          {!isRegisterMode && (
            <View style={styles.inputRow}>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.secondary,
                    color: colors.foreground,
                    borderColor: error ? colors.destructive : colors.border,
                  },
                ]}
                placeholder={t("identifierPlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                value={identifier}
                onChangeText={setIdentifier}
                autoComplete="username"
                textContentType="username"
                importantForAutofill="yes"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
              />
            </View>
          )}

          {/* Email (register only, optional) */}
          {isRegisterMode && (
            <View style={styles.inputRow}>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.secondary,
                    color: colors.foreground,
                    borderColor: colors.border,
                  },
                ]}
                placeholder={t("emailPlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                value={email}
                onChangeText={setEmail}
                autoComplete="email"
                textContentType="emailAddress"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
              />
            </View>
          )}

          {/* Password */}
          <View style={styles.inputRow}>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.secondary,
                  color: colors.foreground,
                  borderColor: error ? colors.destructive : colors.border,
                },
              ]}
              placeholder={
                isRegisterMode ? t("newPasswordPlaceholder") : t("passwordPlaceholder")
              }
              placeholderTextColor={colors.mutedForeground}
              secureTextEntry={!showPass}
              value={password}
              onChangeText={setPassword}
              autoComplete={isRegisterMode ? "new-password" : "current-password"} // i18n-ignore: prop value, not text
              textContentType={isRegisterMode ? "newPassword" : "password"} // i18n-ignore: prop value, not text
              importantForAutofill="yes"
              onSubmitEditing={handleSubmit}
              returnKeyType="go"
            />
            <TouchableOpacity
              style={styles.toggleBtn}
              onPress={() => setShowPass(!showPass)}
            >
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {showPass ? t("hidePassword") : t("showPassword")}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Biometric opt-in (login only, when the device supports it) */}
          {!isRegisterMode && biometricAvailable && (
            <TouchableOpacity
              style={[
                styles.ackRow,
                { borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
              onPress={() => setEnableBiometric((v) => !v)}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    borderColor: enableBiometric ? colors.primary : colors.border,
                    backgroundColor: enableBiometric ? colors.primary : "transparent",
                  },
                ]}
              >
                {enableBiometric && (
                  <Text style={{ color: colors.primaryForeground, fontSize: 13 }}>
                    ✓
                  </Text>
                )}
              </View>
              <Text style={[styles.ackText, { color: colors.mutedForeground }]}>
                {t("enableBiometric")}
              </Text>
            </TouchableOpacity>
          )}

          {/* No-recovery acknowledgement (register without an email) */}
          {needsAck && (
            <TouchableOpacity
              style={[
                styles.ackRow,
                { borderColor: colors.border, backgroundColor: colors.secondary },
              ]}
              onPress={() => setAcknowledgeNoRecovery((v) => !v)}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.checkbox,
                  {
                    borderColor: acknowledgeNoRecovery
                      ? colors.primary
                      : colors.border,
                    backgroundColor: acknowledgeNoRecovery
                      ? colors.primary
                      : "transparent",
                  },
                ]}
              >
                {acknowledgeNoRecovery && (
                  <Text style={{ color: colors.primaryForeground, fontSize: 13 }}>
                    ✓
                  </Text>
                )}
              </View>
              <Text style={[styles.ackText, { color: colors.mutedForeground }]}>
                {t("noRecoveryAck")}
              </Text>
            </TouchableOpacity>
          )}

          {error && (
            <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>
          )}

          <TouchableOpacity
            style={[
              styles.button,
              {
                backgroundColor: colors.primary,
                opacity: isLoading || !canSubmit ? 0.6 : 1,
              },
            ]}
            onPress={handleSubmit}
            disabled={isLoading || !canSubmit}
          >
            {isLoading ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
                {isRegisterMode ? t("createAccount") : t("signIn")}
              </Text>
            )}
          </TouchableOpacity>

          {/* Toggle login/register */}
          <TouchableOpacity
            style={styles.switchRow}
            onPress={() => setIsRegisterMode(!isRegisterMode)}
          >
            <Text style={[styles.switchText, { color: colors.mutedForeground }]}>
              {isRegisterMode ? t("haveAccount") : t("noAccount")}
            </Text>
            <Text style={[styles.switchLink, { color: colors.primary }]}>
              {isRegisterMode ? t("signIn") : t("createAccount")}
            </Text>
          </TouchableOpacity>

          {/* Server URL — collapsed by default; needed by self-hosters. */}
          <TouchableOpacity
            style={styles.serverToggle}
            onPress={() => setShowServer((v) => !v)}
          >
            <Text style={[styles.serverToggleText, { color: colors.mutedForeground }]}>
              {showServer ? t("hideServer") : t("serverLabel", { url: ltrIsolate(serverUrl) })}
            </Text>
          </TouchableOpacity>

          {showServer && (
            <View style={styles.inputRow}>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.secondary,
                    color: colors.foreground,
                    borderColor: colors.border,
                    paddingEnd: 16,
                  },
                ]}
                placeholder="https://finlynq.com" // i18n-ignore: URL example
                placeholderTextColor={colors.mutedForeground}
                value={serverUrl}
                onChangeText={setServerUrl}
                onEndEditing={() => onServerUrlChange(serverUrl)}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="done"
              />
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  content: {
    paddingHorizontal: 32,
    paddingVertical: 32,
    alignItems: "center",
  },
  logoBadge: {
    width: 64,
    height: 64,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 15,
    marginBottom: 24,
    textAlign: "center",
  },
  inputRow: {
    width: "100%",
    position: "relative",
    marginBottom: 12,
  },
  input: {
    width: "100%",
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingEnd: 60,
    fontSize: 16,
  },
  toggleBtn: {
    position: "absolute",
    end: 16,
    top: 14,
  },
  ackRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 12,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  mfaInput: {
    // GH #522: `input` reserves paddingEnd 60 for the password show/hide
    // button, which pushed the centered code off center. This field has no
    // button, so both sides get the same padding (explicit start AND end: an
    // edge value beats paddingHorizontal on iOS and Android alike).
    paddingStart: 16,
    paddingEnd: 16,
    textAlign: "center",
    fontSize: 20,
    letterSpacing: 2,
  },
  ackText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  error: {
    fontSize: 13,
    marginBottom: 12,
    textAlign: "center",
  },
  button: {
    width: "100%",
    height: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  buttonText: {
    fontSize: 16,
    fontWeight: "600",
  },
  switchRow: {
    flexDirection: "row",
    marginTop: 20,
  },
  switchText: {
    fontSize: 14,
  },
  switchLink: {
    fontSize: 14,
    fontWeight: "600",
  },
  serverToggle: {
    marginTop: 24,
    marginBottom: 8,
  },
  serverToggleText: {
    fontSize: 13,
  },
});
