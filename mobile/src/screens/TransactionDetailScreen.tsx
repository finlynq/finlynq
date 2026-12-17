import React, { useCallback, useEffect, useState } from "react";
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
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { formatCurrency as formatCurrencyBase } from "../lib/format";
import { Icon } from "../components/icon";
import { resolveTransferPair, type TransferEditSeed } from "../lib/transfer-pair";
import { isMobileEditableOp, isPortfolioRow as isPortfolioOpRow } from "../lib/portfolio/edit-routing";
import type { Transaction, Account, Category } from "../../../shared/types";
import { DateField } from "../components/DateField";
import { TagInput } from "../components/TagInput";
import { PayeeInput } from "../components/PayeeInput";
import { clearNameOptionsCache } from "../hooks/useNameOptions";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { TransactionsStackParamList } from "../navigation/TransactionsStack";
import { useT } from "../i18n";
import { isRtl } from "../i18n/active";

type Props = NativeStackScreenProps<TransactionsStackParamList, "TransactionDetail">;

function formatCurrency(amount: number, currency = "USD"): string {
  return formatCurrencyBase(amount, currency);
}

export default function TransactionDetailScreen({ route, navigation }: Props) {
  const theme = useTheme();
  const t = useT("transactionDetail");
  const tc = useT("common");
  const { transaction } = route.params;
  // GH #450: the id another system gave this charge (set through MCP). The
  // list route returns it; the shared Transaction type does not name it yet.
  const externalId = (transaction as Transaction & { externalId?: string | null }).externalId ?? null;
  const colors = theme.colors;

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [splitCount, setSplitCount] = useState(0);

  // Editable fields
  const [date, setDate] = useState(transaction.date);
  const [amount, setAmount] = useState(String(transaction.amount));
  const [payee, setPayee] = useState(transaction.payee || "");
  const [note, setNote] = useState(transaction.note || "");
  const [tags, setTags] = useState(transaction.tags || "");
  const [selectedAccountId, setSelectedAccountId] = useState(transaction.accountId);
  const [selectedCategoryId, setSelectedCategoryId] = useState(transaction.categoryId);

  // Portfolio-op rows (buys/sells/transfers/swaps/income/deposits/etc.) are
  // edited in the Portfolio OperationForm, never the generic single-row PUT,
  // which would leave the op's other legs stale (and which the server refuses
  // for a linked leg's amount / account / date). Recognised by kind (as the web
  // does — this catches the bank-side leg of a brokerage deposit, which has no
  // holding), by holding link, or by quantity. The load endpoint resolves the
  // op and its anchor leg id.
  const isPortfolioRow = isPortfolioOpRow(transaction);

  // A transfer leg (linkId + exactly one partner in another account) is edited
  // as a PAIR in the Transfer form (PUT /api/transactions/transfer rewrites both
  // legs). Anything else, an orphaned leg included, keeps the generic edit.
  const linkId = !isPortfolioRow ? transaction.linkId ?? null : null;
  const [pairLookup, setPairLookup] = useState<"loading" | "done">(linkId ? "loading" : "done");
  const [transferSeed, setTransferSeed] = useState<TransferEditSeed | null>(null);

  useEffect(() => {
    if (!linkId) return;
    let cancelled = false;
    endpoints
      .getLinkedTransactions(linkId, transaction.id)
      .then((res) => {
        if (cancelled) return;
        if (res.success) setTransferSeed(resolveTransferPair(transaction, res.data));
        else logger.warn("tx-detail", "linked fetch failed", { id: transaction.id, error: res.error });
      })
      .catch((e) => {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.warn("tx-detail", "linked fetch threw", { detail });
      })
      .finally(() => {
        if (!cancelled) setPairLookup("done");
      });
    return () => {
      cancelled = true;
    };
  }, [linkId, transaction]);

  const handleEdit = () => {
    if (transferSeed) {
      navigation.navigate("AddTransaction", { mode: "transfer", editTransfer: transferSeed });
    } else {
      setEditing(true);
    }
  };

  useEffect(() => {
    // Include archived accounts so a transaction on one still shows its own
    // account; the picker offers archived ones only when it's this row's.
    Promise.all([endpoints.getAccountsDetailed(), endpoints.getCategories()])
      .then(([accRes, catRes]) => {
        if (accRes.success) {
          setAccounts(
            accRes.data.filter((a) => !a.archived || a.id === transaction.accountId) as unknown as Account[],
          );
        }
        else logger.warn("tx-detail", "accounts fetch failed", { error: accRes.error });
        if (catRes.success) setCategories(catRes.data);
        else logger.warn("tx-detail", "categories fetch failed", { error: catRes.error });
      })
      .catch((e) => {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.error("tx-detail", "load threw", { detail });
      });
  }, []);

  // Lazy-fetch the split count for the "Split · N" chip. Refresh on focus so
  // it reflects edits made in the SplitsEditor screen after returning here.
  const refreshSplitCount = useCallback(() => {
    endpoints
      .getSplits(transaction.id)
      .then((res) => {
        if (res.success && Array.isArray(res.data)) setSplitCount(res.data.length);
      })
      .catch(() => {});
  }, [transaction.id]);

  useEffect(() => {
    refreshSplitCount();
    const unsub = navigation.addListener("focus", refreshSplitCount);
    return unsub;
  }, [navigation, refreshSplitCount]);

  const handleSplit = () => {
    navigation.navigate("SplitsEditor", {
      transactionId: transaction.id,
      totalAmount: transaction.amount,
      currency: transaction.currency,
    });
  };

  const accountName =
    accounts.find((a) => a.id === selectedAccountId)?.name ??
    (selectedAccountId ? t("accountFallback", { id: String(selectedAccountId) }) : "—");
  const categoryName =
    categories.find((c) => c.id === selectedCategoryId)?.name ??
    (selectedCategoryId ? t("categoryFallback", { id: String(selectedCategoryId) }) : "—");

  const handleSave = async () => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount)) {
      Alert.alert(tc("error"), t("invalidAmount"));
      return;
    }
    setSaving(true);
    try {
      const res = await endpoints.updateTransaction({
        id: transaction.id,
        date,
        amount: parsedAmount,
        accountId: selectedAccountId!,
        categoryId: selectedCategoryId!,
        payee: payee || undefined,
        note: note || undefined,
        tags: tags || undefined,
      });
      if (res.success) {
        logger.info("tx-detail", "transaction updated", { id: transaction.id });
        clearNameOptionsCache();
        setEditing(false);
        navigation.goBack();
      } else if (res.code === "transfer_leg_edit_refused") {
        // The server won't move one leg of a transfer on its own (amount,
        // account, date or currency). Say why; the form stays open.
        logger.warn("tx-detail", "transfer leg edit refused", { id: transaction.id });
        Alert.alert(t("partOfTransfer"), res.error);
      } else {
        logger.warn("tx-detail", "update rejected", { id: transaction.id, error: res.error });
        Alert.alert(tc("error"), "error" in res ? res.error : t("saveFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("tx-detail", "update threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  const editOnWeb = () =>
    Alert.alert(t("editOnWebTitle"), t("editOnWebKind"));

  const handleEditInPortfolio = async () => {
    try {
      // The load endpoint names the op (a swap's sell leg loads as "swap", not
      // "sell") and its anchor leg, which the form edits as a whole.
      const res = await endpoints.loadPortfolioOperation(transaction.id);
      if (res.success && res.data?.op && !isMobileEditableOp(res.data.op)) {
        // An op the app has no form for: never fall back to the generic edit.
        editOnWeb();
      } else if (res.success && res.data?.op) {
        // getParent() is the tab navigator; navigate into the Portfolio tab's
        // nested OperationForm. Cast to a permissive navigate (cross-navigator
        // params aren't expressible through the typed parent prop).
        const parent = navigation.getParent() as
          | { navigate: (name: string, params?: object) => void }
          | undefined;
        parent?.navigate("Portfolio", {
          screen: "OperationForm",
          params: { op: res.data.op, editId: res.data.primaryTxId },
        });
      } else {
        Alert.alert(t("editOnWebTitle"), "error" in res ? res.error : t("editOnWebMobile"));
      }
    } catch (e) {
      logger.error("tx-detail", "portfolio-load threw", { detail: String(e) });
      Alert.alert(tc("error"), t("cannotConnect"));
    }
  };

  const handleDelete = () => {
    Alert.alert(t("deleteTitle"), t("deleteConfirm"), [
      { text: tc("cancel"), style: "cancel" },
      {
        text: tc("delete"),
        style: "destructive",
        onPress: async () => {
          try {
            const res = await endpoints.deleteTransaction(transaction.id);
            if (res.success) {
              logger.info("tx-detail", "transaction deleted", { id: transaction.id });
              navigation.goBack();
            } else {
              logger.warn("tx-detail", "delete rejected", { id: transaction.id, error: res.error });
              Alert.alert(tc("error"), "error" in res ? res.error : t("deleteFailed"));
            }
          } catch (e) {
            const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
            logger.error("tx-detail", "delete threw", { detail });
            Alert.alert(tc("error"), t("cannotConnect"));
          }
        },
      },
    ]);
  };

  const renderField = (
    label: string,
    value: string,
    onChange?: (v: string) => void,
    options?: { multiline?: boolean; keyboardType?: "default" | "numeric" | "decimal-pad" }
  ) => (
    <View style={fieldStyles.container}>
      <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{label}</Text>
      {editing && onChange ? (
        <TextInput
          style={[
            fieldStyles.input,
            {
              color: colors.foreground,
              backgroundColor: colors.secondary,
              borderColor: colors.border,
            },
            options?.multiline && { minHeight: 60, textAlignVertical: "top" },
          ]}
          value={value}
          onChangeText={onChange}
          multiline={options?.multiline}
          keyboardType={options?.keyboardType}
          placeholderTextColor={colors.mutedForeground}
        />
      ) : (
        <Text style={[fieldStyles.value, { color: colors.foreground }]}>{value || "—"}</Text>
      )}
    </View>
  );

  const renderPickerField = (
    label: string,
    displayValue: string,
    items: Array<{ id: number; name: string; group?: string }>,
    selectedId: number | null,
    onSelect: (id: number) => void
  ) => (
    <View style={fieldStyles.container}>
      <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{label}</Text>
      {editing ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={fieldStyles.chipScroll}
        >
          {items.map((item) => (
            <TouchableOpacity
              key={item.id}
              onPress={() => onSelect(item.id)}
              style={[
                fieldStyles.chip,
                {
                  backgroundColor:
                    item.id === selectedId ? colors.primary : colors.secondary,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  fieldStyles.chipText,
                  {
                    color:
                      item.id === selectedId
                        ? colors.primaryForeground
                        : colors.foreground,
                  },
                ]}
                numberOfLines={1}
              >
                {item.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : (
        <Text style={[fieldStyles.value, { color: colors.foreground }]}>{displayValue}</Text>
      )}
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined} // i18n-ignore: platform behaviour, not text
      >
        {/* Header */}
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{t("back", { arrow: isRtl() ? "→" : "←" })}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {transferSeed ? t("titleTransfer") : t("titleTransaction")}
          </Text>
          <View style={styles.topActions}>
            {editing ? (
              <>
                <TouchableOpacity onPress={() => setEditing(false)}>
                  <Text style={[styles.actionBtn, { color: colors.mutedForeground }]}>
                    {tc("cancel")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleSave} disabled={saving}>
                  {saving ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Text style={[styles.actionBtn, { color: colors.primary }]}>{tc("save")}</Text>
                  )}
                </TouchableOpacity>
              </>
            ) : (
              <>
                {isPortfolioRow ? (
                  <TouchableOpacity onPress={handleEditInPortfolio}>
                    <Text style={[styles.actionBtn, { color: colors.primary }]}>{t("inPortfolio")}</Text>
                  </TouchableOpacity>
                ) : (
                  <>
                    <TouchableOpacity onPress={handleSplit}>
                      <Text style={[styles.actionBtn, { color: colors.primary }]}>{t("split")}</Text>
                    </TouchableOpacity>
                    {pairLookup === "loading" ? (
                      // Still finding out whether this is a transfer leg.
                      <ActivityIndicator size="small" color={colors.primary} accessibilityLabel={t("checkingTransfer")} />
                    ) : (
                      <TouchableOpacity onPress={handleEdit}>
                        <Text style={[styles.actionBtn, { color: colors.primary }]}>{tc("edit")}</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
                <TouchableOpacity onPress={handleDelete}>
                  <Text style={[styles.actionBtn, { color: colors.destructive }]}>{tc("delete")}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Amount hero */}
          <View style={[styles.amountCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {editing ? (
              <TextInput
                style={[styles.amountInput, { color: colors.foreground }]}
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                textAlign="center"
              />
            ) : (
              <Text
                style={[
                  styles.amountText,
                  { color: transaction.amount >= 0 ? colors.pos : colors.foreground },
                ]}
              >
                {formatCurrency(transaction.amount, transaction.currency)}
              </Text>
            )}
            <Text style={[styles.currencyLabel, { color: colors.mutedForeground }]}>
              {transaction.currency}
            </Text>
          </View>

          {/* Split summary chip — tap to open the editor (non-portfolio rows). */}
          {splitCount > 0 && !isPortfolioRow && !editing && (
            <TouchableOpacity
              onPress={handleSplit}
              style={[styles.splitChip, { backgroundColor: colors.secondary, borderColor: colors.border }]}
            >
              <Icon name="split" size={14} color={colors.primary} />
              <Text style={[styles.splitChipText, { color: colors.foreground }]}>
                {t("splitCount", { count: splitCount })}
              </Text>
            </TouchableOpacity>
          )}

          {/* Fields */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            {editing ? (
              <View style={fieldStyles.container}>
                <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("date")}</Text>
                <DateField
                  title={t("date")}
                  value={date}
                  onChange={setDate}
                  style={[fieldStyles.input, { backgroundColor: colors.secondary, borderColor: colors.border }]}
                />
              </View>
            ) : (
              renderField(t("date"), date, setDate)
            )}
            {editing ? (
              <View style={fieldStyles.container}>
                <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("payee")}</Text>
                <PayeeInput
                  style={[fieldStyles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                  value={payee}
                  onValueChange={setPayee}
                />
              </View>
            ) : (
              renderField(t("payee"), payee, setPayee)
            )}
            {renderPickerField(t("account"), accountName, accounts, selectedAccountId, setSelectedAccountId)}
            {renderPickerField(
              t("category"),
              // A split transaction's own category is not where its money
              // went (feedback #37): show the split count, as the list does.
              splitCount > 0 && !isPortfolioRow && !editing
                ? t("splitCount", { count: splitCount })
                : categoryName,
              categories,
              selectedCategoryId,
              setSelectedCategoryId
            )}
            {renderField(t("note"), note, setNote, { multiline: true })}
            {editing ? (
              <View style={fieldStyles.container}>
                <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("tags")}</Text>
                <TagInput value={tags} onValueChange={setTags} />
              </View>
            ) : (
              renderField(t("tags"), tags, setTags)
            )}
            {!editing && externalId ? (
              <View style={fieldStyles.container}>
                <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("externalId")}</Text>
                <Text selectable style={[fieldStyles.value, { color: colors.mutedForeground, fontFamily: monoFont }]}>
                  {externalId}
                </Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const monoFont = Platform.OS === "ios" ? "Menlo" : "monospace";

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
  topActions: { flexDirection: "row", gap: 16 },
  actionBtn: { fontSize: 15, fontWeight: "600" },
  scroll: { padding: 16, paddingBottom: 32 },
  amountCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 24,
    marginBottom: 12,
    alignItems: "center",
  },
  amountText: { fontSize: 36, fontWeight: "800" },
  amountInput: { fontSize: 36, fontWeight: "800", textAlign: "center", minWidth: 200 },
  currencyLabel: { fontSize: 13, marginTop: 4 },
  splitChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 12,
  },
  splitChipText: { fontSize: 13, fontWeight: "600" },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 12,
  },
});

const fieldStyles = StyleSheet.create({
  container: { marginBottom: 16 },
  label: { fontSize: 12, fontWeight: "600", marginBottom: 4, textTransform: "uppercase" },
  value: { fontSize: 15 },
  input: {
    fontSize: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chipScroll: { flexDirection: "row", marginTop: 4 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginEnd: 8,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
});
