// What a tap on a budget line opens: set the month's budget, and the line's
// other choices. The list stays short because they all live here.
//
// The sheet sits at the top of the screen, as the loan schedule's does, so the
// keyboard never covers the field.
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme";
import { useT } from "../i18n";
import { endpoints } from "../api/client";
import { formatCurrency } from "../lib/format";
import { Icon } from "./icon";
import {
  formatMonthLabel,
  parseBudgetAmount,
  parseSignedAmount,
  ruleMade,
  type BudgetSettingsChange,
  type BudgetTarget,
} from "../lib/budgets";

interface ApiResult {
  success: boolean;
  error?: string;
}

export function BudgetLineSheet({
  target,
  month,
  currency,
  onClose,
  onChanged,
  onSeeSpending,
  onOpenRules,
}: {
  /** Null hides the sheet. */
  target: BudgetTarget | null;
  month: string;
  currency: string;
  onClose: () => void;
  /** Reloads the month after a write; the sheet stays busy until it has. */
  onChanged: () => Promise<void>;
  onSeeSpending: (categoryId: number, name: string) => void;
  /** Opens the line's budget rules; absent on a server without them. */
  onOpenRules?: (key: string, name: string) => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT("budgetLineSheet");
  const tc = useT("common");
  const [text, setText] = useState("");
  const [adjText, setAdjText] = useState("");
  const [useOnly, setUseOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const targetKey = target?.key ?? null;
  const seed = target?.budgeted ?? null;
  const plan = target?.plan ?? null;
  // Seeded when a line opens, not on each reload, so a toggle saved in the sheet
  // never overwrites what is being typed.
  useEffect(() => {
    setText(seed == null ? "" : String(seed));
    setAdjText(plan && plan.adjustment ? String(plan.adjustment) : "");
    setUseOnly(!!plan?.override);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  if (!target) return null;

  const fmt = (n: number) => formatCurrency(n, currency);
  const income = target.section === "income";
  const canBudget = !target.inGroupBudget;
  const canRoll = canBudget && !income;

  // Every write goes through here: one at a time, and a refusal or a dropped
  // connection keeps the sheet open with what was typed.
  const write = async (work: () => Promise<ApiResult>, closeAfter: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await work();
      if (!res.success) {
        setError(res.error || t("saveFailed"));
        return;
      }
      await onChanged();
      if (closeAfter) onClose();
    } catch {
      setError(t("cannotConnect"));
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const amount = parseBudgetAmount(text);
    if (amount === "invalid") {
      setError(t("invalidAmount"));
      return;
    }
    void write(() => endpoints.setBudgetLine(target.key, month, amount), true);
  };

  // An open month the line's rules make: what the rules give, plus what is
  // typed on top, or "use only this amount". The server works out the total.
  const rulesMake = canBudget && ruleMade(plan);
  const fromRules = plan?.fromRules ?? 0;
  const adjParsed = parseSignedAmount(adjText);
  const onlyParsed = parseBudgetAmount(text);
  const shownTotal = useOnly
    ? onlyParsed === "invalid" || onlyParsed == null
      ? null
      : onlyParsed
    : adjParsed === "invalid"
      ? null
      : fromRules + (adjParsed ?? 0);

  const saveRuleMonth = () => {
    if (useOnly) {
      if (onlyParsed === "invalid" || onlyParsed == null) {
        setError(t("enterOnlyAmount"));
        return;
      }
      void write(() => endpoints.adjustBudget(target.key, month, { override: onlyParsed }), true);
      return;
    }
    if (adjParsed === "invalid") {
      setError(t("invalidAdjustment"));
      return;
    }
    void write(
      () => endpoints.adjustBudget(target.key, month, { ...(plan?.override ? { override: null } : {}), adjustment: adjParsed }),
      true,
    );
  };

  const settings = (change: Omit<BudgetSettingsChange, "target" | "month">, closeAfter = false) => {
    const settingsTarget =
      target.valueId != null
        ? { valueId: target.valueId }
        : target.group != null
          ? { group: target.group }
          : { categoryId: target.categoryId as number };
    void write(() => endpoints.setBudgetSettings({ target: settingsTarget, month, ...change }), closeAfter);
  };

  const facts = [
    target.actual !== 0 ? t(income ? "factReceived" : "factSpent", { amount: fmt(target.actual) }) : null,
    target.carriedIn ? t("factCarriedIn", { amount: fmt(target.carriedIn) }) : null,
  ].filter(Boolean);

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { backgroundColor: colors.card, borderColor: colors.border, paddingTop: insets.top + 12 }]}
          onPress={() => {}}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={2}>
              {target.name}
            </Text>
            <TouchableOpacity onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel={tc("close")}>
              <Icon name="close" size={20} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>
          {facts.length > 0 ? (
            <Text style={[styles.facts, { color: colors.mutedForeground }]}>{facts.join(" · ")}</Text>
          ) : null}

          <ScrollView keyboardShouldPersistTaps="handled" style={styles.body}>
            {rulesMake && plan ? (
              <>
                <View style={styles.ruleRow}>
                  <Text style={[styles.ruleLabel, { color: colors.mutedForeground }]}>
                    {plan.ruleCount ? t("fromRulesCount", { count: plan.ruleCount }) : t("fromRules")}
                  </Text>
                  <Text
                    style={[
                      styles.ruleValue,
                      { color: useOnly ? colors.mutedForeground : colors.foreground, textDecorationLine: useOnly ? "line-through" : "none" },
                    ]}
                  >
                    {plan.fromRules == null ? t("noneThisMonth") : fmt(fromRules)}
                  </Text>
                </View>
                {!useOnly ? (
                  <>
                    <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>{t("adjustmentLabel")}</Text>
                    <TextInput
                      accessibilityLabel={t("adjustment")}
                      style={[styles.input, styles.inputFull, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                      value={adjText}
                      onChangeText={setAdjText}
                      keyboardType="numbers-and-punctuation"
                      placeholder="0"
                      placeholderTextColor={colors.mutedForeground}
                      autoFocus
                      onSubmitEditing={saveRuleMonth}
                    />
                  </>
                ) : null}
                <View style={styles.switchRow}>
                  <Text style={[styles.switchLabel, { color: colors.foreground }]}>{t("useOnlyLong")}</Text>
                  <Switch accessibilityLabel={t("useOnly")} value={useOnly} disabled={busy} onValueChange={setUseOnly} />
                </View>
                {useOnly ? (
                  <TextInput
                    accessibilityLabel={t("amountThisMonth")}
                    style={[styles.input, styles.inputFull, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                    value={text}
                    onChangeText={setText}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={colors.mutedForeground}
                    onSubmitEditing={saveRuleMonth}
                  />
                ) : null}
                <View style={[styles.ruleRow, styles.totalRow, { borderTopColor: colors.border }]}>
                  <Text style={[styles.ruleLabel, { color: colors.foreground, fontWeight: "700" }]}>{formatMonthLabel(month)}</Text>
                  <Text
                    style={[styles.ruleValue, { color: shownTotal != null && shownTotal < 0 ? colors.destructive : colors.foreground, fontWeight: "700" }]}
                  >
                    {shownTotal == null ? "—" : fmt(shownTotal)}
                  </Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={tc("save")}
                  onPress={busy ? undefined : saveRuleMonth}
                  style={[styles.saveBtn, styles.saveWide, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={colors.primaryForeground} />
                  ) : (
                    <Text style={[styles.saveText, { color: colors.primaryForeground }]}>{tc("save")}</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : canBudget ? (
              <>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                  {t("amountFieldLabel", { kind: income ? "income" : "spending", month: formatMonthLabel(month).toUpperCase(), currency })}
                </Text>
                <View style={styles.inputRow}>
                  <TextInput
                    accessibilityLabel={income ? t("expectedAmount") : t("budgetAmount")}
                    style={[
                      styles.input,
                      { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border },
                    ]}
                    value={text}
                    onChangeText={setText}
                    keyboardType="decimal-pad"
                    placeholder={t("noBudget")}
                    placeholderTextColor={colors.mutedForeground}
                    autoFocus
                    onSubmitEditing={save}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t("saveBudget")}
                    onPress={busy ? undefined : save}
                    style={[styles.saveBtn, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.primaryForeground} />
                    ) : (
                      <Text style={[styles.saveText, { color: colors.primaryForeground }]}>{tc("save")}</Text>
                    )}
                  </TouchableOpacity>
                </View>
                {target.average3 > 0 ? (
                  <TouchableOpacity accessibilityRole="button" onPress={() => setText(String(Math.round(target.average3)))} style={styles.link}>
                    <Text style={[styles.linkText, { color: colors.primary }]}>
                      {t("useAverage", { amount: formatCurrency(Math.round(target.average3), currency, { decimals: 0 }) })}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {target.budgeted != null ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => void write(() => endpoints.setBudgetLine(target.key, month, null), true)}
                    style={styles.link}
                  >
                    <Text style={[styles.linkText, { color: colors.destructive }]}>{t("clearMonth")}</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : (
              <Text style={[styles.note, { color: colors.mutedForeground }]}>
                {t("inGroupNote")}
              </Text>
            )}

            {error ? <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}

            {canBudget && onOpenRules ? (
              <View style={[styles.block, { borderTopColor: colors.border }]}>
                <TouchableOpacity accessibilityRole="button" onPress={() => onOpenRules(target.key, target.name)} style={styles.link}>
                  <Text style={[styles.linkText, { color: colors.primary }]}>
                    {plan?.ruleCount ? t("rulesCount", { count: plan.ruleCount }) : t("addRule")}
                  </Text>
                </TouchableOpacity>
                {rulesMake && target.budgeted != null ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => void write(() => endpoints.setBudgetLine(target.key, month, null), true)}
                    style={styles.link}
                  >
                    <Text style={[styles.linkText, { color: colors.destructive }]}>{t("clearTyped")}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            {canRoll ? (
              <View style={[styles.block, { borderTopColor: colors.border }]}>
                <View style={styles.switchRow}>
                  <Text style={[styles.switchLabel, { color: colors.foreground }]}>{t("rollover")}</Text>
                  <Switch
                    accessibilityLabel={t("rollover")}
                    value={target.rollover}
                    disabled={busy}
                    onValueChange={(rollover) => settings({ rollover })}
                  />
                </View>
                {target.rollover ? (
                  <>
                    <View style={styles.switchRow}>
                      <Text style={[styles.switchLabel, { color: colors.foreground }]}>{t("carryOverspending")}</Text>
                      <Switch
                        accessibilityLabel={t("carryOverspending")}
                        value={/* i18n-ignore: setting value */ target.rolloverNegative === "carry"}
                        disabled={busy}
                        onValueChange={(on) => settings({ rolloverNegative: on ? "carry" : "reset" })}
                      />
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => void write(() => endpoints.setBudgetCarryover(target.key, month, 0), false)}
                      style={styles.link}
                    >
                      <Text style={[styles.linkText, { color: colors.primary }]}>{t("resetCarryover")}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </View>
            ) : null}

            {target.categoryId != null ? (
              <View style={[styles.block, { borderTopColor: colors.border }]}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => onSeeSpending(target.categoryId as number, target.name)}
                  style={styles.link}
                >
                  <Text style={[styles.linkText, { color: colors.primary }]}>
                    {income ? t("seeIncome") : t("seeSpending")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => settings({ excluded: true }, true)}
                  style={styles.link}
                >
                  <Text style={[styles.linkText, { color: colors.mutedForeground }]}>{t("leaveOut")}</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-start" },
  sheet: {
    borderBottomStartRadius: 16,
    borderBottomEndRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingBottom: 14,
    maxHeight: "85%",
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { flex: 1, fontSize: 17, fontWeight: "700", marginEnd: 12 },
  facts: { fontSize: 13, marginTop: 2, fontVariant: ["tabular-nums"] },
  body: { marginTop: 10 },
  fieldLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.5, marginBottom: 6 },
  inputRow: { flexDirection: "row", alignItems: "center" },
  input: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginEnd: 8,
  },
  saveBtn: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 8, minWidth: 70, alignItems: "center" },
  saveText: { fontSize: 15, fontWeight: "700" },
  saveWide: { marginTop: 10, alignSelf: "stretch" },
  inputFull: { marginEnd: 0, marginBottom: 6 },
  ruleRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingVertical: 6 },
  ruleLabel: { fontSize: 14 },
  ruleValue: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
  totalRow: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 4 },
  link: { paddingVertical: 9 },
  linkText: { fontSize: 14, fontWeight: "600" },
  note: { fontSize: 13, lineHeight: 18 },
  error: { fontSize: 13, marginTop: 8 },
  block: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 8, paddingTop: 4 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  switchLabel: { flex: 1, fontSize: 14, marginEnd: 8 },
});
