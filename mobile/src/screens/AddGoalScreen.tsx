import React, { useEffect, useMemo, useRef, useState } from "react";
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
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { safeName } from "../lib/format";
import { goalFormFromGoal } from "../lib/edit-prefill";
import { GOAL_TYPES, GOAL_PRIORITIES, COMMON_CURRENCIES } from "../lib/constants";
import type { Account } from "../../../shared/types";
import { DateField } from "../components/DateField";
import type { MoreStackParamList } from "../navigation/MoreStack";
import { useT } from "../i18n";

export default function AddGoalScreen() {
  const { colors } = useTheme();
  const t = useT("addGoal");
  const tc = useT("common");
  const navigation = useNavigation<{ goBack: () => void }>();
  const route = useRoute<RouteProp<MoreStackParamList, "AddGoal">>();
  const editGoal = route.params?.goal ?? null;
  const isEdit = !!editGoal;
  const init = useMemo(() => goalFormFromGoal(editGoal), [editGoal]);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [name, setName] = useState(init.name);
  const [targetAmount, setTargetAmount] = useState(init.targetAmount);
  const [type, setType] = useState(init.type);
  const [currency, setCurrency] = useState(init.currency);
  const [deadline, setDeadline] = useState(init.deadline);
  const [priority, setPriority] = useState(init.priority);
  const [linkedAccountIds, setLinkedAccountIds] = useState<number[]>(init.linkedAccountIds);
  const [note, setNote] = useState(init.note);
  const [currencies, setCurrencies] = useState<string[]>([...COMMON_CURRENCIES]);
  // Set once the user picks a currency, so a late display-currency response
  // never overwrites their choice.
  const currencyTouched = useRef(false);
  // A new goal (or a legacy one saved without a currency) starts in the
  // user's display currency; `init` holds the USD fallback until it arrives.
  const needsCurrencyDefault = !editGoal?.currency;

  useEffect(() => {
    if (!needsCurrencyDefault) return;
    endpoints
      .getDisplayCurrency()
      .then((r) => {
        if (r.success && r.data?.displayCurrency && !currencyTouched.current) {
          setCurrency(r.data.displayCurrency);
        }
      })
      .catch(() => {});
  }, [needsCurrencyDefault]);

  // The currency chips come from the user's own active set (falling back to
  // the common list), always including the form's current value.
  useEffect(() => {
    endpoints
      .getActiveCurrencies()
      .then((r) => {
        if (r.success && Array.isArray(r.data?.active) && r.data.active.length > 0) {
          setCurrencies(r.data.active);
        }
      })
      .catch(() => {});
  }, []);

  const currencyOptions = useMemo(
    () => (currency && !currencies.includes(currency) ? [currency, ...currencies] : currencies),
    [currencies, currency],
  );
  const pickCurrency = (c: string) => {
    currencyTouched.current = true;
    setCurrency(c);
  };

  useEffect(() => {
    endpoints
      .getAccounts()
      .then((res) => {
        if (res.success) setAccounts(res.data);
        else logger.warn("add-goal", "accounts fetch failed", { error: res.error });
        setLoading(false);
      })
      .catch((e) => {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.error("add-goal", "accounts load threw", { detail });
        setLoading(false);
      });
  }, []);

  const toggleAccount = (id: number) => {
    setLinkedAccountIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert(tc("error"), t("nameRequired"));
      return;
    }
    const parsedTarget = parseFloat(targetAmount);
    if (isNaN(parsedTarget) || parsedTarget <= 0) {
      Alert.alert(tc("error"), t("targetRequired"));
      return;
    }
    setSaving(true);
    try {
      const fields = {
        name: name.trim(),
        type,
        targetAmount: parsedTarget,
        currency,
        deadline: deadline.trim() || undefined,
        accountIds: linkedAccountIds,
        priority,
        note: note.trim() || undefined,
      };
      const res =
        isEdit && editGoal
          ? await endpoints.updateGoal({ id: editGoal.id, ...fields })
          : await endpoints.createGoal(fields);
      if (res.success) {
        logger.info("add-goal", isEdit ? "goal updated" : "goal created", {
          type,
          linked: linkedAccountIds.length,
        });
        navigation.goBack();
      } else {
        logger.warn("add-goal", "save rejected", { error: res.error });
        Alert.alert(tc("error"), "error" in res ? res.error : t("saveFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("add-goal", "save threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!editGoal) return;
    Alert.alert(t("deleteTitle"), t("deleteBody", { name: safeName(editGoal.name, t("thisGoal")) }), [
      { text: tc("cancel"), style: "cancel" },
      {
        text: tc("delete"),
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            const res = await endpoints.deleteGoal(editGoal.id);
            if (res.success) {
              logger.info("add-goal", "goal deleted", { id: editGoal.id });
              navigation.goBack();
            } else {
              logger.warn("add-goal", "delete rejected", { error: res.error });
              Alert.alert(t("deleteFailed"), res.error || tc("tryAgain"));
            }
          } catch (e) {
            const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
            logger.error("add-goal", "delete threw", { detail });
            Alert.alert(tc("error"), t("cannotConnect"));
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };

  const renderChips = <T extends string | number>(
    options: { value: T; label: string }[] | readonly T[],
    selected: T,
    onSelect: (v: T) => void
  ) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={fieldStyles.chipRow}>
      {options.map((opt) => {
        const value = (typeof opt === "object" ? opt.value : opt) as T;
        const label = typeof opt === "object" ? opt.label : String(opt);
        const active = value === selected;
        return (
          <TouchableOpacity
            key={String(value)}
            onPress={() => onSelect(value)}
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
              numberOfLines={1}
            >
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        // i18n-ignore: keyboard behavior, not text
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {isEdit ? t("titleEdit") : t("titleAdd")}
          </Text>
          <TouchableOpacity onPress={handleSave} disabled={saving}>
            {saving ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[styles.saveBtn, { color: colors.primary }]}>{tc("save")}</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {/* Name */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("nameLabel")}</Text>
              <TextInput
                style={[fieldStyles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                value={name}
                onChangeText={setName}
                placeholder={t("namePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                autoFocus={!isEdit}
              />
            </View>

            {/* Target amount */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("targetLabel")}</Text>
              <TextInput
                style={[fieldStyles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                value={targetAmount}
                onChangeText={setTargetAmount}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor={colors.mutedForeground}
              />
            </View>

            {/* Type */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("typeLabel")}</Text>
              {renderChips(GOAL_TYPES, type, setType)}
            </View>

            {/* Currency */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("currencyLabel")}</Text>
              {renderChips(currencyOptions, currency, pickCurrency)}
            </View>

            {/* Priority */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("priorityLabel")}</Text>
              {renderChips(GOAL_PRIORITIES, priority, setPriority)}
            </View>

            {/* Deadline (optional) */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("deadlineLabel")}</Text>
              <DateField
                title={t("deadlineTitle")}
                value={deadline}
                onChange={setDeadline}
                allowClear
                placeholder={t("noDeadline")}
                style={[fieldStyles.input, { backgroundColor: colors.secondary, borderColor: colors.border }]}
              />
            </View>

            {/* Linked accounts (optional multi-select) */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>
                {t("linkedAccountsLabel")}
              </Text>
              {accounts.length === 0 ? (
                <Text style={[styles.noAccounts, { color: colors.mutedForeground }]}>
                  {t("noAccounts")}
                </Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={fieldStyles.chipRow}>
                  {accounts.map((acc) => {
                    const active = linkedAccountIds.includes(acc.id);
                    return (
                      <TouchableOpacity
                        key={acc.id}
                        onPress={() => toggleAccount(acc.id)}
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
                          numberOfLines={1}
                        >
                          {safeName(acc.name)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
            </View>

            {/* Note (optional) */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("noteLabel")}</Text>
              <TextInput
                style={[
                  fieldStyles.input,
                  { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border, minHeight: 60, textAlignVertical: "top" },
                ]}
                value={note}
                onChangeText={setNote}
                placeholder={t("notePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                multiline
              />
            </View>
          </View>

          {isEdit && (
            <TouchableOpacity
              style={[styles.deleteBtn, { borderColor: colors.destructive }]}
              onPress={handleDelete}
              disabled={deleting}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={colors.destructive} />
              ) : (
                <Text style={[styles.deleteText, { color: colors.destructive }]}>{t("deleteGoal")}</Text>
              )}
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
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
  noAccounts: { fontSize: 13, paddingVertical: 4 },
  deleteBtn: {
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  deleteText: { fontSize: 15, fontWeight: "700" },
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
});
