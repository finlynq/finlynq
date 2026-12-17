// One emailed transaction. The email itself comes first (owner feedback
// 2026-10-15: "I need to see the email, same as on the web, to know what it is
// for"), then what was read from it and why it may need a closer look, then the
// record form: pick the account, then a category or a transfer destination; the
// amount, date and payee can be corrected first. An amount whose sign is
// unusual for the category (a refund in an expense category) is recorded with a
// warning, never refused. An email already recorded (or one with no amount in
// it) opens read-only.
//
// When an email rule matched the email but it is still waiting (2026-10-16,
// the web Email tab's notice): say why, and record it with the rule in one tap.
// The usual reason is the duplicate check, which compares only the amount and a
// date within 4 days, so a different purchase of the same amount is held too;
// "Record anyway" books it with the rule regardless.

import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { formatCurrency, safeAccountName, safeName } from "../lib/format";
import { PickerSheet, type PickerOption } from "../components/picker-sheet";
import { DateField } from "../components/DateField";
import {
  buildEmailRecordBody,
  emailBodyText,
  emailFormInit,
  emailStatus,
  emailStatusLabel,
  flipAmountSign,
  reviewReasons,
  ruleHoldNotice,
  ruleRecordError,
  type EmailRecordForm,
} from "../lib/email-imports";
import type { Category, EmailInboxDetail, EmailRecordResult, InboxAccount } from "../../../shared/types";
import type { MoreStackParamList } from "../navigation/MoreStack";
import { useT } from "../i18n";
import { ltrIsolate } from "../i18n/active";

type Picker = "account" | "category" | "dest" | null;

export default function EmailRecordScreen() {
  const { colors } = useTheme();
  const t = useT("emailRecord");
  const navigation = useNavigation();
  const { item } = useRoute<RouteProp<MoreStackParamList, "EmailRecord">>().params;
  const candidate = item.candidate;
  // Only a bank-alert email still under review, with an amount read from it,
  // can be recorded; anything else opens read-only.
  const recordable = item.action === "needs_review" && item.sourceKind === "body" && candidate != null;
  const canDiscard =
    item.sourceKind === "body" && !["auto_recorded", "manually_recorded", "duplicate_skipped", "discarded"].includes(item.action);
  const [form, setForm] = useState<EmailRecordForm>(() =>
    emailFormInit(candidate ?? { date: "", amount: 0, currency: "USD", payee: "" }),
  );
  const [detail, setDetail] = useState<EmailInboxDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [wholeEmail, setWholeEmail] = useState(false);
  const [accounts, setAccounts] = useState<InboxAccount[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [picker, setPicker] = useState<Picker>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the server held it back as a possible duplicate.
  const [duplicateOf, setDuplicateOf] = useState<number | null | undefined>(undefined);
  // Why "Record with this rule" / "Record anyway" did not record it.
  const [ruleError, setRuleError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([endpoints.getInboxAccounts(), endpoints.getCategories()])
      .then(([a, c]) => {
        if (!alive) return;
        if (a.success) setAccounts(Array.isArray(a.data) ? a.data : []);
        if (c.success) setCategories(Array.isArray(c.data) ? c.data : []);
      })
      .catch((e) => logger.error("email-record", "lookups threw", { detail: String(e) }));
    return () => {
      alive = false;
    };
  }, []);

  // The email itself (subject, sender, body) and what the parser read from it.
  useEffect(() => {
    let alive = true;
    endpoints
      .getEmailInboxItem(item.id)
      .then((res) => {
        if (!alive) return;
        if (res.success) setDetail(res.data);
        else setDetailError(res.error);
      })
      .catch((e) => {
        logger.error("email-record", "detail threw", { detail: String(e) });
        if (alive) setDetailError(t("networkError"));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  // An email records into a plain account; the body surface has no holding.
  const accountOptions: PickerOption[] = useMemo(
    () =>
      accounts
        .filter((a) => !a.archived && a.isInvestment !== true)
        .map((a) => ({ id: a.id, label: safeAccountName(a), sublabel: a.currency })),
    [accounts],
  );
  const categoryOptions: PickerOption[] = useMemo(
    () =>
      // Every category, as on the web tab.
      categories.map((c) => ({
        id: c.id,
        label: safeName(c.name),
        sublabel: `${c.type === "I" ? t("typeIncome") : c.type === "R" ? t("typeTransfer") : t("typeExpense")} · ${c.group}`,
      })),
    [categories, t],
  );
  const labelOf = (opts: PickerOption[], id: number | null) => opts.find((o) => o.id === id)?.label ?? null;
  const set = (patch: Partial<EmailRecordForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
    setDuplicateOf(undefined);
  };

  const record = async (force = false) => {
    if (!recordable || !candidate) return;
    const built = buildEmailRecordBody(candidate, form, { force });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await endpoints.recordEmail(item.id, built.body);
      if (!res.success) {
        setError(res.error);
        return;
      }
      const r = res.data;
      if (r.action === "possible_duplicate") {
        setDuplicateOf(r.duplicateOfTransactionId ?? null);
        return;
      }
      recorded(r);
    } catch (e) {
      logger.error("email-record", "record threw", { detail: String(e) });
      setError(t("networkError"));
    } finally {
      setSaving(false);
    }
  };

  // Booked (or found already booked): say so when there is something to say, and leave.
  const recorded = (r: EmailRecordResult) => {
    if (r.action === "duplicate_skipped") {
      Alert.alert(t("alreadyRecordedTitle"), t("alreadyRecordedBody"));
    } else if (r.warning) {
      Alert.alert(t("recordedTitle"), r.warning);
    }
    navigation.goBack();
  };

  // Record with the rule that matched the email; `force` books it over a
  // possible-duplicate hold ("Record anyway").
  const recordWithRule = async (force: boolean) => {
    if (!recordable || saving) return;
    setSaving(true);
    setRuleError(null);
    try {
      const res = await endpoints.recordEmailWithRule(item.id, force);
      if (!res.success) {
        setRuleError(ruleRecordError(res.error, res.code));
        return;
      }
      const r = res.data;
      if (r.action === "possible_duplicate") {
        // Held after all: reload the email so the hold and its Record anyway show.
        const again = await endpoints.getEmailInboxItem(item.id);
        if (again.success) setDetail(again.data);
        if (!again.success || !again.data.heldByRule?.duplicate) {
          setRuleError(
            r.duplicateOfTransactionId != null
              ? t("looksDuplicateId", { id: r.duplicateOfTransactionId })
              : t("looksDuplicate"),
          );
        }
        return;
      }
      recorded(r);
    } catch (e) {
      logger.error("email-record", "record with rule threw", { detail: String(e) });
      setRuleError(t("networkError"));
    } finally {
      setSaving(false);
    }
  };

  const hold = recordable ? detail?.heldByRule ?? null : null;
  const notice = useMemo(() => {
    if (!hold || !candidate) return null;
    const acct = accounts.find((a) => a.id === hold.accountId);
    return ruleHoldNotice(hold, {
      account: acct ? { name: safeAccountName(acct), currency: acct.currency } : null,
      fallbackCurrency: candidate.currency,
      money: (v, c) => formatCurrency(v, c),
    });
  }, [hold, accounts, candidate]);

  const discard = () => {
    Alert.alert(t("discardTitle"), t("discardBody"), [
      { text: t("keep"), style: "cancel" },
      {
        text: t("discard"),
        style: "destructive",
        onPress: async () => {
          const res = await endpoints.discardEmail(item.id);
          if (res.success) navigation.goBack();
          else setError(res.error);
        },
      },
    ]);
  };

  const select = (label: string, value: string | null, onPress: () => void, placeholder: string) => (
    <View style={fieldStyles.container}>
      <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{label}</Text>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={t("selectA11y", { label, value: value ?? t("noneValue") })}
        onPress={onPress}
        style={[fieldStyles.input, { backgroundColor: colors.secondary, borderColor: colors.border }]}
      >
        <Text style={{ color: value ? colors.foreground : colors.mutedForeground, fontSize: 15 }}>{value ?? placeholder}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      {/* i18n-ignore: a platform name and a layout mode, not text */}
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{recordable ? t("cancel") : t("close")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>{recordable ? t("titleRecord") : t("titleEmail")}</Text>
          {recordable ? (
            <TouchableOpacity onPress={() => record(false)} disabled={saving} accessibilityRole="button" accessibilityLabel={t("record")}>
              {saving ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={[styles.saveBtn, { color: colors.primary }]}>{t("record")}</Text>
              )}
            </TouchableOpacity>
          ) : (
            <View style={styles.topBarSpacer} />
          )}
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* The email, as it arrived. */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.subject, { color: colors.foreground }]} selectable>
              {safeName(item.subject, t("noSubject"))}
            </Text>
            <Text style={[styles.from, { color: colors.mutedForeground }]} selectable>
              {safeName(item.fromAddress, t("unknownSender"))} · {ltrIsolate(item.receivedAt.slice(0, 10))}
            </Text>
            {!recordable && (
              <Text style={[styles.status, { color: colors.mutedForeground }]}>
                {item.recordedTransactionId
                  ? t("statusWithTx", {
                      status: emailStatusLabel(emailStatus(item, new Set()) ?? "recorded"),
                      id: item.recordedTransactionId,
                    })
                  : emailStatusLabel(emailStatus(item, new Set()) ?? "recorded")}
              </Text>
            )}
            <View style={[styles.bodyBox, { backgroundColor: colors.secondary, borderColor: colors.border }]}>
              {detail ? (
                <>
                  <Text
                    style={[styles.body, { color: colors.foreground }]}
                    numberOfLines={wholeEmail ? undefined : 16}
                    selectable
                  >
                    {emailBodyText(detail.bodyText, detail.bodyHtml) || t("noText")}
                  </Text>
                  <TouchableOpacity onPress={() => setWholeEmail((w) => !w)} accessibilityRole="button" style={styles.moreBtn}>
                    <Text style={{ color: colors.primary, fontWeight: "600", fontSize: 13 }}>
                      {wholeEmail ? t("showLess") : t("showWhole")}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : detailError ? (
                <Text style={[styles.body, { color: colors.destructive }]}>{detailError}</Text>
              ) : (
                <ActivityIndicator size="small" color={colors.primary} />
              )}
            </View>
            {/* i18n-ignore: a source value, not text */}
            {item.sourceKind === "attachment" && (
              <Text style={[styles.from, { color: colors.mutedForeground, marginTop: 8 }]}>
                {t("attachmentNote")}
              </Text>
            )}
          </View>

          {/* What was read from it, and why it may need a closer look (the web tab's panel). */}
          {candidate && (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("whatWeRead")}</Text>
              <Text style={[styles.readLine, { color: colors.foreground }]}>
                {formatCurrency(candidate.amount, candidate.currency)}
                <Text style={{ color: colors.mutedForeground }}>
                  {" · "}
                  {t("direction", {
                    dir: candidate.amount < 0 ? "out" : "in",
                    assumed: detail?.signals && !detail.signals.signExplicit ? "yes" : "no",
                  })}
                  {detail?.candidate?.last4 ? ` · ${t("cardEnding", { last4: ltrIsolate(detail.candidate.last4) })}` : ""}
                </Text>
              </Text>
              <Text style={[styles.readLine, { color: colors.foreground }]}>{safeName(candidate.payee, t("unknownPayee"))}</Text>
              <Text style={[styles.readLine, { color: colors.foreground }]}>
                {ltrIsolate(candidate.date)}
                {detail?.signals?.usedFallbackDate ? (
                  <Text style={{ color: colors.mutedForeground }}> · {t("dateArrived")}</Text>
                ) : null}
              </Text>
              {(() => {
                const reasons = reviewReasons(candidate, detail?.signals, (v, c) => formatCurrency(v, c));
                if (reasons.length === 0) return null;
                return (
                  <View style={styles.reasons}>
                    <Text style={[styles.reasonHead, { color: colors.destructive }]}>{t("whyLook")}</Text>
                    {reasons.map((r) => (
                      <Text key={r} style={[styles.reason, { color: colors.foreground }]}>
                        • {r}
                      </Text>
                    ))}
                  </View>
                );
              })()}
            </View>
          )}

          {/* A rule matched it: why it is still waiting, and a one-tap record with the rule. */}
          {notice && (
            <View
              style={[
                styles.card,
                notice.kind === "duplicate"
                  ? { backgroundColor: colors.accent, borderColor: colors.primary }
                  : { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <Text
                style={[styles.noticeText, { color: notice.kind === "duplicate" ? colors.accentForeground : colors.foreground }]}
              >
                {notice.text}
              </Text>
              {notice.kind === "duplicate" ? (
                <View style={styles.noticeBtns}>
                  {notice.canForce && (
                    <TouchableOpacity
                      onPress={() => recordWithRule(true)}
                      disabled={saving}
                      accessibilityRole="button"
                      accessibilityLabel={t("recordAnywayRuleA11y")}
                      style={[styles.noticeBtn, { borderColor: colors.primary, opacity: saving ? 0.5 : 1 }]}
                    >
                      <Text style={{ color: colors.foreground, fontWeight: "700" }}>{t("recordAnyway")}</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    onPress={discard}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={t("discardHeldA11y")}
                    style={[styles.noticeBtn, { borderColor: colors.border }]}
                  >
                    <Text style={{ color: colors.destructive, fontWeight: "600" }}>{t("discard")}</Text>
                  </TouchableOpacity>
                </View>
              ) : notice.kind === "matched" ? (
                <View style={styles.noticeBtns}>
                  <TouchableOpacity
                    onPress={() => recordWithRule(false)}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={t("recordWithRule")}
                    style={[styles.noticeBtn, { borderColor: colors.primary, opacity: saving ? 0.5 : 1 }]}
                  >
                    <Text style={{ color: colors.foreground, fontWeight: "700" }}>{t("recordWithRule")}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {ruleError && <Text style={[styles.noticeError, { color: colors.destructive }]}>{ruleError}</Text>}
            </View>
          )}

          {recordable && candidate && (
          <>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("amountLabel", { currency: candidate.currency })}</Text>
              <View style={styles.amountRow}>
                <TextInput
                  style={[fieldStyles.input, styles.amountInput, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                  value={form.amount}
                  onChangeText={(v) => set({ amount: v })}
                  keyboardType="numbers-and-punctuation"
                  accessibilityLabel={t("amountA11y")}
                />
                <TouchableOpacity
                  onPress={() => set({ amount: flipAmountSign(form.amount) })}
                  style={[styles.flipBtn, { borderColor: colors.border }]}
                  accessibilityRole="button"
                  accessibilityLabel={t("flipSign")}
                >
                  <Text style={{ color: colors.primary, fontWeight: "700" }}>±</Text>
                </TouchableOpacity>
              </View>
              <Text style={[fieldStyles.hint, { color: colors.mutedForeground }]}>{t("signHint")}</Text>
            </View>
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("dateLabel")}</Text>
              <DateField
                title={t("dateA11y")}
                value={form.date}
                onChange={(d) => set({ date: d })}
                style={[fieldStyles.input, { backgroundColor: colors.secondary, borderColor: colors.border }]}
              />
            </View>
            <View style={[fieldStyles.container, { marginBottom: 0 }]}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("payeeLabel")}</Text>
              <TextInput
                style={[fieldStyles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                value={form.payee}
                onChangeText={(v) => set({ payee: v })}
                accessibilityLabel={t("payeeA11y")}
              />
            </View>
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {select(t("accountLabel"), labelOf(accountOptions, form.accountId), () => setPicker("account"), t("chooseAccount"))}
            <View style={styles.modeRow}>
              {(["category", "transfer"] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => set({ mode: m })}
                  accessibilityRole="button"
                  accessibilityState={{ selected: form.mode === m }}
                  style={[
                    styles.modeBtn,
                    { borderColor: colors.border },
                    form.mode === m && { backgroundColor: colors.accent, borderColor: colors.primary },
                  ]}
                >
                  <Text style={{ color: colors.foreground, fontWeight: "600" }}>{m === "category" ? t("modeCategory") : t("modeTransfer")}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {form.mode === "category"
              ? select(t("categoryLabel"), labelOf(categoryOptions, form.categoryId), () => setPicker("category"), t("chooseCategory"))
              : select(t("transferToLabel"), labelOf(accountOptions, form.destAccountId), () => setPicker("dest"), t("chooseOther"))}
          </View>

          {error && <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>}
          {duplicateOf !== undefined && (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={{ color: colors.foreground, fontSize: 14, lineHeight: 20 }}>
                {duplicateOf != null ? t("looksDuplicateId", { id: duplicateOf }) : t("looksDuplicate")}
              </Text>
              <TouchableOpacity onPress={() => record(true)} disabled={saving} accessibilityRole="button" style={styles.linkBtn}>
                <Text style={{ color: colors.primary, fontWeight: "700" }}>{t("recordAnyway")}</Text>
              </TouchableOpacity>
            </View>
          )}
          </>
          )}
          {!recordable && error && <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>}

          {canDiscard && (
            <TouchableOpacity onPress={discard} accessibilityRole="button" style={styles.discard}>
              <Text style={{ color: colors.destructive, fontWeight: "600" }}>{t("discardEmail")}</Text>
            </TouchableOpacity>
          )}
        </ScrollView>

        <PickerSheet
          visible={picker != null}
          title={picker === "category" ? t("pickerCategory") : picker === "dest" ? t("pickerTransferTo") : t("pickerAccount")}
          options={picker === "category" ? categoryOptions : accountOptions}
          selectedId={picker === "category" ? form.categoryId : picker === "dest" ? form.destAccountId : form.accountId}
          onSelect={(id) =>
            picker === "category"
              ? set({ categoryId: id })
              : picker === "dest"
                ? set({ destAccountId: id })
                : set({ accountId: id })
          }
          onClose={() => setPicker(null)}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { fontSize: 15, fontWeight: "600" },
  title: { fontSize: 17, fontWeight: "700" },
  saveBtn: { fontSize: 15, fontWeight: "700" },
  scroll: { padding: 16, paddingBottom: 32 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 12 },
  from: { fontSize: 13, lineHeight: 18 },
  topBarSpacer: { width: 52 },
  subject: { fontSize: 16, fontWeight: "700", marginBottom: 2 },
  status: { fontSize: 13, fontWeight: "600", marginTop: 6 },
  bodyBox: { marginTop: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, padding: 10 },
  body: { fontSize: 13, lineHeight: 19 },
  moreBtn: { marginTop: 8 },
  readLine: { fontSize: 14, lineHeight: 21 },
  reasons: { marginTop: 8 },
  reasonHead: { fontSize: 12, fontWeight: "700", marginBottom: 2 },
  reason: { fontSize: 13, lineHeight: 19 },
  noticeText: { fontSize: 14, lineHeight: 20 },
  noticeBtns: { flexDirection: "row", gap: 8, marginTop: 12 },
  noticeBtn: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  noticeError: { fontSize: 13, lineHeight: 18, marginTop: 10 },
  amountRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  amountInput: { flex: 1 },
  flipBtn: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 9 },
  modeRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  modeBtn: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  error: { fontSize: 14, marginBottom: 12 },
  linkBtn: { marginTop: 10 },
  discard: { alignItems: "center", paddingVertical: 12 },
});

const fieldStyles = StyleSheet.create({
  container: { marginBottom: 16 },
  label: { fontSize: 12, fontWeight: "600", marginBottom: 6 },
  hint: { fontSize: 12, lineHeight: 17, marginTop: 6 },
  input: { fontSize: 15, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
});
