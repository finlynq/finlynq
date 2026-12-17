import React, { useEffect, useRef, useState } from "react";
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
import { formatCurrency, formatShortDate, safeName } from "../lib/format";
import {
  parseDropdownOrder,
  sortByUserOrder,
  pickDefaultAccountId,
  EMPTY_DROPDOWN_ORDER,
  type DropdownOrder,
} from "../lib/sort-helpers";
import { Icon } from "../components/icon";
import { PickerSheet, type PickerOption } from "../components/picker-sheet";
import { DateField } from "../components/DateField";
import { TagInput } from "../components/TagInput";
import { PayeeInput } from "../components/PayeeInput";
import { clearNameOptionsCache } from "../hooks/useNameOptions";
import type { Account, Category } from "../../../shared/types";
import type { TransferEditSeed } from "../lib/transfer-pair";
import { tr, useT } from "../i18n";
import { flowArrow, ltrIsolate } from "../i18n/active";
import { formatNumberLocale } from "../i18n/format";

/** An exchange rate to six decimals ("0.920000"), in the active language. */
const rate6 = (n: number) =>
  formatNumberLocale(n, { minimumFractionDigits: 6, maximumFractionDigits: 6 }, (x) => x.toFixed(6));

type Mode = "expense" | "income" | "transfer";

/** Market-rate preview for a cross-currency transfer (GET /api/fx/preview). */
type FxPreviewState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; rate: number; source: string; converted: number; date: string; to: string }
  | { state: "needs-override" }
  | { state: "error"; message: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FX_PREVIEW_DEBOUNCE_MS = 300;

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Read-only nav surface this screen needs — keeps it usable from any stack
// (Transactions, Accounts and More all register it). `editTransfer` turns the
// Transfer form into an editor for an existing pair (from TransactionDetail).
type AddRoute = RouteProp<
  { AddTransaction?: { mode?: Mode; preselectedAccountId?: number; editTransfer?: TransferEditSeed } },
  "AddTransaction"
>;

export default function AddTransactionScreen() {
  const { colors } = useTheme();
  const t = useT("addTransaction");
  const tc = useT("common");
  const navigation = useNavigation<{ goBack: () => void; pop?: (count?: number) => void }>();
  const route = useRoute<AddRoute>();
  // Editing an existing transfer pair: same form, pre-filled from both legs,
  // saved with PUT /api/transactions/transfer (rewrites both legs at once).
  const editSeed = route.params?.editTransfer ?? null;
  const seedCrossCurrency = !!editSeed && editSeed.fromCurrency !== editSeed.toCurrency;

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [dropdownOrder, setDropdownOrder] = useState<DropdownOrder>({ version: 1, lists: {} });
  const [hasInvestment, setHasInvestment] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [mode, setMode] = useState<Mode>(editSeed ? "transfer" : route.params?.mode ?? "expense");

  // Shared form state
  const [date, setDate] = useState(editSeed?.date ?? todayStr());
  const [amount, setAmount] = useState(editSeed ? String(editSeed.enteredAmount) : "");
  const [payee, setPayee] = useState("");
  const [note, setNote] = useState(editSeed?.note ?? "");
  // An edited pair whose note only came back encrypted keeps it unless retyped.
  const noteTouched = useRef(false);
  const [tags, setTags] = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);

  // Transfer-only state
  const [fromAccountId, setFromAccountId] = useState<number | null>(editSeed?.fromAccountId ?? null);
  const [toAccountId, setToAccountId] = useState<number | null>(editSeed?.toAccountId ?? null);
  // Cross-currency transfers: what arrived in the To account, in ITS currency.
  // Pre-filled from the market-rate preview until the user edits it; once
  // touched it is never overwritten (a ref, so a preview still in flight when
  // the user types sees the edit too). An edited pair starts with the amount
  // its destination leg booked, already "touched" so no preview replaces it.
  const [receivedAmount, setReceivedAmount] = useState(
    seedCrossCurrency && editSeed ? String(editSeed.receivedAmount) : "",
  );
  const receivedTouched = useRef(seedCrossCurrency);
  const [fxPreview, setFxPreview] = useState<FxPreviewState>({ state: "idle" });

  // Which picker sheet is open, if any.
  const [openPicker, setOpenPicker] = useState<null | "account" | "category" | "from" | "to">(null);

  useEffect(() => {
    // Editing a pair reads the detailed list (archived accounts included) so a
    // pair on an archived account still resolves; create keeps /api/accounts.
    const pairIds = new Set<number>(editSeed ? [editSeed.fromAccountId, editSeed.toAccountId] : []);
    const accountsRequest = (
      editSeed ? endpoints.getAccountsDetailed() : endpoints.getAccounts()
    ) as ReturnType<typeof endpoints.getAccounts>;
    Promise.all([
      accountsRequest,
      endpoints.getCategories(),
      endpoints.getAccountBalances(),
      // Fetch the user's saved picker order so account + category pickers mirror
      // web. Failure is non-fatal — degrades to the web fallback comparator.
      endpoints.getDropdownOrder(),
    ])
      .then(([accRes, catRes, balRes, orderRes]) => {
        // Parse the saved picker order first so the default account can be the
        // FIRST SORTED account (matching what the picker shows), not raw-API-first.
        // Failure is non-fatal — degrades to the web fallback comparator.
        const parsedOrder = orderRes.success
          ? parseDropdownOrder(orderRes.data)
          : EMPTY_DROPDOWN_ORDER;
        if (orderRes.success) {
          setDropdownOrder(parsedOrder);
        } else {
          logger.warn("add-tx", "dropdown-order fetch failed — using fallback sort", {
            error: orderRes.error,
          });
        }
        // Investment accounts use the dedicated Portfolio flow (buys/sells/etc.)
        // — exclude them here, mirroring the web Add Transaction picker. The
        // isInvestment flag lives on the dashboard balances payload.
        const investmentIds = new Set<number>(
          balRes.success ? balRes.data.filter((b) => b.isInvestment).map((b) => b.accountId) : []
        );
        // Archived accounts never appear in a CREATE picker (this screen only
        // creates). /api/accounts already drops them by default; the balances
        // payload includes them flagged, so exclude those ids too in case the
        // accounts call ever starts returning archived rows.
        const archivedIds = new Set<number>(
          balRes.success ? balRes.data.filter((b) => b.archived).map((b) => b.accountId) : []
        );
        if (accRes.success) {
          for (const a of accRes.data as Array<Account & { archived?: boolean }>) {
            if (a.archived) archivedIds.add(a.id);
          }
          // An edited pair always offers its own two accounts.
          const usable = accRes.data.filter(
            (a) => pairIds.has(a.id) || (!investmentIds.has(a.id) && !archivedIds.has(a.id)),
          );
          setAccounts(usable);
          setHasInvestment(
            accRes.data.some((a) => investmentIds.has(a.id) && !archivedIds.has(a.id)),
          );
          if (usable.length > 0 && !editSeed) {
            const nameFallback = (a: (typeof usable)[number], b: (typeof usable)[number]) =>
              safeName(a.name).localeCompare(safeName(b.name));
            // Default = the FIRST account in the SORTED picker list (saved
            // dropdown order leads, then name) — mirrors the order the account
            // picker renders. A valid preselectedAccountId still wins.
            const defaultId =
              pickDefaultAccountId(
                usable,
                (a) => a.id,
                parsedOrder.lists.account,
                nameFallback,
                route.params?.preselectedAccountId,
              ) ?? usable[0].id;
            setSelectedAccountId(defaultId);
            setFromAccountId(defaultId);
            // The transfer "to" default is the first sorted account that isn't the
            // "from" default.
            const sortedUsable = sortByUserOrder(
              usable,
              (a) => a.id,
              parsedOrder.lists.account,
              nameFallback,
            );
            const other = sortedUsable.find((a) => a.id !== defaultId);
            if (other) setToAccountId(other.id);
          }
        } else {
          logger.warn("add-tx", "accounts fetch failed", { error: accRes.error });
        }
        if (catRes.success) setCategories(catRes.data);
        else logger.warn("add-tx", "categories fetch failed", { error: catRes.error });
        setLoading(false);
      })
      .catch((e) => {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.error("add-tx", "load threw", { detail });
        setLoading(false);
      });
  }, []);

  const isExpense = mode === "expense";
  const isTransfer = mode === "transfer";
  const filteredCategories = categories.filter((c) =>
    isExpense ? c.type === "E" : c.type === "I"
  );
  const fromAccount = accounts.find((a) => a.id === fromAccountId);
  const toAccount = accounts.find((a) => a.id === toAccountId);
  const isCrossCurrency =
    isTransfer && !!fromAccount && !!toAccount && fromAccount.currency !== toAccount.currency;
  const fromCurrency = fromAccount?.currency ?? "";
  const toCurrency = toAccount?.currency ?? "";
  const fxPair = isCrossCurrency ? `${fromCurrency}>${toCurrency}` : "";

  // An amount received typed for one currency pair means nothing for another:
  // when the pair changes, drop it and let the preview fill the new one.
  // Arriving from NO pair (accounts still loading, or a same-currency pair
  // whose value was already dropped) leaves nothing stale, and resetting
  // there would wipe an edited pair's booked amount on first load.
  const lastFxPair = useRef(fxPair);
  useEffect(() => {
    const previous = lastFxPair.current;
    if (previous === fxPair) return;
    lastFxPair.current = fxPair;
    if (previous === "") return;
    receivedTouched.current = false;
    setReceivedAmount("");
  }, [fxPair]);

  // Debounced market-rate preview (mirrors the web transfer dialog).
  useEffect(() => {
    const amountNum = parseFloat(amount);
    if (!fxPair || !Number.isFinite(amountNum) || amountNum <= 0 || !ISO_DATE_RE.test(date)) {
      setFxPreview({ state: "idle" });
      return;
    }
    setFxPreview({ state: "loading" });
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await endpoints.getFxPreview({ from: fromCurrency, to: toCurrency, date, amount: amountNum });
        if (cancelled) return;
        if (!res.success) {
          setFxPreview({ state: "error", message: res.error || tr("addTransaction.rateLookupFailed") });
          return;
        }
        if (res.data?.needsOverride === true) {
          setFxPreview({ state: "needs-override" });
          return;
        }
        const converted = Number(res.data?.converted ?? 0);
        setFxPreview({
          state: "ok",
          rate: Number(res.data?.rate ?? 0),
          source: String(res.data?.source ?? "—"),
          converted,
          date: String(res.data?.date ?? date),
          to: toCurrency,
        });
        if (!receivedTouched.current) setReceivedAmount(converted.toFixed(2));
      } catch (e) {
        if (cancelled) return;
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.warn("add-tx", "fx preview threw", { detail });
        setFxPreview({ state: "error", message: tr("addTransaction.cannotConnect") });
      }
    }, FX_PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // fromCurrency / toCurrency are folded into fxPair.
  }, [fxPair, amount, date]);

  // Picker option lists + id→label helpers for the summary fields.
  // Both lists are sorted to mirror the web Add Transaction dialog:
  //   - Accounts: saved dropdown order leads, then localeCompare by name.
  //   - Categories: saved dropdown order leads, then localeCompare by
  //     "<group> - <name>" label (web's transaction-dialog.tsx:1238 pattern).
  const rawAccountOptions: PickerOption[] = accounts.map((a) => ({
    id: a.id,
    label: safeName(a.name),
    sublabel: a.currency,
  }));
  const accountOptions: PickerOption[] = sortByUserOrder(
    rawAccountOptions,
    (o) => o.id,
    dropdownOrder.lists.account,
    (a, b) => a.label.localeCompare(b.label),
  );

  // Build a categoryId→sortKey map for the "<group> - <name>" comparator that
  // mirrors web's transaction-dialog.tsx:1238 label pattern. Kept separate from
  // PickerOption so we don't widen the shared interface.
  const catSortKey = new Map<number, string>(
    filteredCategories.map((c) => [c.id, `${c.group ?? ""} - ${safeName(c.name)}`]),
  );
  const rawCategoryOptions: PickerOption[] = filteredCategories.map((c) => ({
    id: c.id,
    label: safeName(c.name),
    sublabel: c.group || undefined,
  }));
  const categoryOptions: PickerOption[] = sortByUserOrder(
    rawCategoryOptions,
    (o) => o.id,
    dropdownOrder.lists.category,
    (a, b) =>
      (catSortKey.get(a.id) ?? a.label).localeCompare(catSortKey.get(b.id) ?? b.label),
  );
  const accountLabel = (id: number | null) => {
    const a = accounts.find((x) => x.id === id);
    return a ? safeName(a.name) : null;
  };
  const categoryLabel = (id: number | null) => {
    const c = categories.find((x) => x.id === id);
    return c ? safeName(c.name) : null;
  };

  const handleSaveEntry = async () => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount === 0) {
      Alert.alert(tc("error"), t("invalidAmount"));
      return;
    }
    if (!selectedAccountId) {
      Alert.alert(tc("error"), t("selectAccountError"));
      return;
    }
    if (!selectedCategoryId) {
      Alert.alert(tc("error"), t("selectCategoryError"));
      return;
    }
    const finalAmount = isExpense ? -Math.abs(parsedAmount) : Math.abs(parsedAmount);
    const currency = accounts.find((a) => a.id === selectedAccountId)?.currency ?? "CAD";

    setSaving(true);
    try {
      const res = await endpoints.createTransaction({
        date,
        amount: finalAmount,
        accountId: selectedAccountId,
        categoryId: selectedCategoryId,
        currency,
        payee: payee || undefined,
        note: note || undefined,
        tags: tags || undefined,
      });
      if (res.success) {
        clearNameOptionsCache();
        logger.info("add-tx", "transaction created", { mode });
        navigation.goBack();
      } else {
        logger.warn("add-tx", "create rejected", { error: res.error });
        Alert.alert(tc("error"), "error" in res ? res.error : t("createFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("add-tx", "create threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTransfer = async () => {
    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert(tc("error"), t("invalidAmount"));
      return;
    }
    if (!fromAccountId || !toAccountId) {
      Alert.alert(tc("error"), t("pickBothAccounts"));
      return;
    }
    if (fromAccountId === toAccountId) {
      Alert.alert(tc("error"), t("sameAccounts"));
      return;
    }
    // Cross-currency: send what the To account actually received. Blank →
    // omitted, and the server converts at the market rate for the date.
    let received: number | undefined;
    if (isCrossCurrency && receivedAmount.trim()) {
      const parsed = parseFloat(receivedAmount);
      if (!Number.isFinite(parsed) || parsed < 0) {
        Alert.alert(tc("error"), t("invalidReceived", { currency: ltrIsolate(toCurrency) }));
        return;
      }
      received = parsed;
    }

    setSaving(true);
    try {
      const res = editSeed
        ? await endpoints.updateTransfer({
            transactionId: editSeed.transactionId,
            fromAccountId,
            toAccountId,
            enteredAmount: Math.abs(parsedAmount),
            date,
            // "" clears the note; an unreadable (encrypted) one is left as is.
            ...(editSeed.note !== null || noteTouched.current ? { note } : {}),
            ...(received != null ? { receivedAmount: received } : {}),
          })
        : await endpoints.recordTransfer({
            fromAccountId,
            toAccountId,
            enteredAmount: Math.abs(parsedAmount),
            date,
            note: note || undefined,
            ...(received != null ? { receivedAmount: received } : {}),
          });
      if (res.success) {
        clearNameOptionsCache();
        logger.info("add-tx", editSeed ? "transfer updated" : "transfer created", {
          crossCurrency: isCrossCurrency,
        });
        // An edit returns past the (now stale) detail screen.
        if (editSeed && navigation.pop) navigation.pop(2);
        else navigation.goBack();
      } else if (res.code === "fx-currency-needs-override") {
        logger.warn("add-tx", "transfer needs an amount received", { error: res.error });
        setFxPreview({ state: "needs-override" });
        Alert.alert(
          t("needsOverrideTitle"),
          t("needsOverrideBody", {
            from: ltrIsolate(fromCurrency),
            to: ltrIsolate(toCurrency),
            date: ltrIsolate(date),
          }),
        );
      } else {
        logger.warn("add-tx", "transfer rejected", { error: res.error });
        Alert.alert(
          tc("error"),
          "error" in res ? res.error : editSeed ? t("saveTransferFailed") : t("createTransferFailed"),
        );
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("add-tx", "transfer threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  // A brand-new user has no accounts/categories yet, so there's nothing to pick.
  // Don't strand them on an unusable form — point at the create flows: the
  // list screens (Accounts → + Add, More → Categories → + Add).
  if (accounts.length === 0 || (!editSeed && categories.length === 0)) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>{t("titleAdd")}</Text>
          <View style={{ width: 48 }} />
        </View>
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>{t("setUpFirst")}</Text>
          {accounts.length === 0 && (
            <Text style={[styles.emptyLine, { color: colors.mutedForeground }]}>
              {t("setUpAccount", { arrow: flowArrow() })}
            </Text>
          )}
          {categories.length === 0 && (
            <Text style={[styles.emptyLine, { color: colors.mutedForeground }]}>
              {t("setUpCategory", { arrow: flowArrow() })}
            </Text>
          )}
          <TouchableOpacity
            style={[styles.goBackBtn, { backgroundColor: colors.primary }]}
            onPress={() => navigation.goBack()}
          >
            <Text style={[styles.goBackBtnText, { color: colors.primaryForeground }]}>{t("goBack")}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const segments: { key: Mode; label: string; activeBg: string; activeFg: string }[] = [
    { key: "expense", label: t("modeExpense"), activeBg: colors.neg, activeFg: "#ffffff" },
    { key: "income", label: t("modeIncome"), activeBg: colors.pos, activeFg: "#ffffff" },
    { key: "transfer", label: t("modeTransfer"), activeBg: colors.primary, activeFg: colors.primaryForeground },
  ];

  // Tappable summary field that opens a searchable picker sheet — replaces the
  // horizontal chip rows that didn't scale with many accounts/categories.
  const renderSelectField = (
    valueText: string | null,
    placeholder: string,
    onPress: () => void
  ) => (
    <TouchableOpacity
      onPress={onPress}
      style={[fieldStyles.selectField, { backgroundColor: colors.secondary, borderColor: colors.border }]}
    >
      <Text
        style={[
          fieldStyles.selectText,
          { color: valueText ? colors.foreground : colors.mutedForeground },
        ]}
        numberOfLines={1}
      >
        {valueText ?? placeholder}
      </Text>
      <Icon name="chevronDown" size={16} color={colors.mutedForeground} />
    </TouchableOpacity>
  );

  // Cross-currency transfer: the editable amount received + the rate it implies.
  const renderReceivedField = () => {
    const sentNum = parseFloat(amount);
    const recvNum = parseFloat(receivedAmount);
    const impliedRate =
      Number.isFinite(sentNum) && sentNum > 0 && Number.isFinite(recvNum) && recvNum > 0
        ? recvNum / sentNum
        : null;
    // "Matches" = the amount received IS the market conversion, to the cent.
    // The pre-fill is rounded to 2 dp, so comparing 6-dp rates alone would call
    // an untouched pre-fill "entered".
    const preview = fxPreview.state === "ok" ? fxPreview : null;
    const matchesPreview =
      !!preview &&
      impliedRate != null &&
      (Math.abs(recvNum - preview.converted) < 0.005 || Math.abs(impliedRate - preview.rate) < 1e-6);
    // Editing a pair whose amounts and accounts are still the ones it was saved with.
    const isAsBooked =
      !!editSeed &&
      seedCrossCurrency &&
      impliedRate != null &&
      fromAccountId === editSeed.fromAccountId &&
      toAccountId === editSeed.toAccountId &&
      Math.abs(sentNum - editSeed.enteredAmount) < 0.005 &&
      Math.abs(recvNum - editSeed.receivedAmount) < 0.005;
    const rateSource = isAsBooked ? t("rateAsBooked") : matchesPreview && preview ? preview.source : t("rateEntered");
    const caption =
      impliedRate != null
        ? t("rateCaption", { rate: rate6(impliedRate), source: rateSource })
        : fxPreview.state === "loading"
          ? t("calculating")
          : preview
            ? t("rateCaption", { rate: rate6(preview.rate), source: preview.source })
            : null;
    return (
      <View style={[styles.fxBox, { borderColor: colors.border, backgroundColor: colors.secondary }]}>
        <View style={styles.fxHead}>
          <Text style={[fieldStyles.label, styles.fxLabel, { color: colors.mutedForeground }]}>
            {t("amountReceivedLabel", { currency: ltrIsolate(toCurrency) })}
          </Text>
          {caption ? (
            <Text style={[styles.fxCaption, { color: colors.mutedForeground }]}>{caption}</Text>
          ) : null}
        </View>
        <TextInput
          style={[
            fieldStyles.input,
            { color: colors.foreground, backgroundColor: colors.card, borderColor: colors.border },
          ]}
          value={receivedAmount}
          onChangeText={(v) => {
            receivedTouched.current = true;
            setReceivedAmount(v);
          }}
          keyboardType="decimal-pad"
          placeholder={preview ? preview.converted.toFixed(2) : "0.00"}
          placeholderTextColor={colors.mutedForeground}
          accessibilityLabel={t("amountReceivedA11y", { currency: ltrIsolate(toCurrency) })}
        />
        <Text style={[styles.fxNote, { color: colors.mutedForeground }]}>
          {t(isAsBooked ? "fxNoteBooked" : "fxNoteMarket", {
            account: safeName(fromAccount?.name, t("theFromAccount")),
            currency: ltrIsolate(fromCurrency),
          })}
        </Text>
        {preview && impliedRate != null && !matchesPreview ? (
          <Text style={[styles.fxNote, { color: colors.mutedForeground }]}>
            {t("marketRate", {
              date: formatShortDate(preview.date),
              rate: rate6(preview.rate),
              source: preview.source,
              arrow: flowArrow(),
              amount: formatCurrency(preview.converted, preview.to),
            })}
          </Text>
        ) : null}
        {fxPreview.state === "needs-override" ? (
          <Text style={[styles.fxNote, { color: colors.neg }]}>
            {t("noMarketRate", { from: ltrIsolate(fromCurrency), to: ltrIsolate(toCurrency) })}
          </Text>
        ) : null}
        {fxPreview.state === "error" ? (
          <Text style={[styles.fxNote, { color: colors.destructive }]}>{fxPreview.message}</Text>
        ) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined} // i18n-ignore: platform behaviour, not text
      >
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {editSeed ? t("titleEditTransfer") : isTransfer ? t("titleTransfer") : t("titleAdd")}
          </Text>
          <TouchableOpacity
            onPress={isTransfer ? handleSaveTransfer : handleSaveEntry}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[styles.saveBtn, { color: colors.primary }]}>{tc("save")}</Text>
            )}
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Segmented control: Expense / Income / Transfer. An edited
              transfer stays a transfer, so it has none. */}
          {!editSeed && (
          <View style={[styles.toggleRow, { backgroundColor: colors.secondary }]}>
            {segments.map((seg) => {
              const active = mode === seg.key;
              return (
                <TouchableOpacity
                  key={seg.key}
                  style={[styles.toggleBtn, active && { backgroundColor: seg.activeBg }]}
                  onPress={() => setMode(seg.key)}
                >
                  <Text
                    style={[
                      styles.toggleText,
                      { color: active ? seg.activeFg : colors.mutedForeground },
                    ]}
                  >
                    {seg.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          )}

          {/* Amount */}
          <View style={[styles.amountCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.amountPrefix, { color: colors.mutedForeground }]}>$</Text>
            <TextInput
              style={[styles.amountInput, { color: colors.foreground }]}
              value={amount}
              onChangeText={setAmount}
              accessibilityLabel={t("amountA11y")}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={colors.mutedForeground}
              autoFocus={!editSeed}
            />
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            {/* Date — shared */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("dateLabel")}</Text>
              <DateField
                title={t("dateTitle")}
                value={date}
                onChange={setDate}
                style={[fieldStyles.input, { backgroundColor: colors.secondary, borderColor: colors.border }]}
              />
            </View>

            {isTransfer ? (
              <>
                {/* From account */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("fromLabel")}</Text>
                  {renderSelectField(accountLabel(fromAccountId), t("selectAccount"), () =>
                    setOpenPicker("from")
                  )}
                </View>
                {/* To account */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("toLabel")}</Text>
                  {renderSelectField(accountLabel(toAccountId), t("selectAccount"), () =>
                    setOpenPicker("to")
                  )}
                </View>
                {isCrossCurrency && renderReceivedField()}
              </>
            ) : (
              <>
                {/* Payee */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("payeeLabel")}</Text>
                  <PayeeInput
                    style={[fieldStyles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                    value={payee}
                    onValueChange={setPayee}
                    onPick={(p) => {
                      setPayee(p.name);
                      // The category last used with this payee, only into an
                      // empty category that still exists.
                      if (!selectedCategoryId && p.categoryId != null && categories.some((c) => c.id === p.categoryId)) {
                        setSelectedCategoryId(p.categoryId);
                      }
                    }}
                  />
                </View>

                {/* Account */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("accountLabel")}</Text>
                  {renderSelectField(accountLabel(selectedAccountId), t("selectAccount"), () =>
                    setOpenPicker("account")
                  )}
                </View>

                {/* Category */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("categoryLabel")}</Text>
                  {renderSelectField(categoryLabel(selectedCategoryId), t("selectCategory"), () =>
                    setOpenPicker("category")
                  )}
                </View>

                {/* Tags */}
                <View style={fieldStyles.container}>
                  <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("tagsLabel")}</Text>
                  <TagInput value={tags} onValueChange={setTags} />
                </View>
              </>
            )}

            {/* Note — shared */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("noteLabel")}</Text>
              <TextInput
                style={[
                  fieldStyles.input,
                  { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border, minHeight: 60, textAlignVertical: "top" },
                ]}
                value={note}
                onChangeText={(v) => {
                  noteTouched.current = true;
                  setNote(v);
                }}
                accessibilityLabel={t("noteA11y")}
                placeholder={editSeed && editSeed.note === null ? t("noteUnchanged") : t("notePlaceholder")}
                placeholderTextColor={colors.mutedForeground}
                multiline
              />
            </View>
          </View>

          {hasInvestment && !isTransfer && (
            <Text style={[styles.warning, { color: colors.mutedForeground }]}>
              {t("investmentWarning")}
            </Text>
          )}
        </ScrollView>

        <PickerSheet
          visible={openPicker === "account"} // i18n-ignore: picker id
          title={t("selectAccount")}
          options={accountOptions}
          selectedId={selectedAccountId}
          onSelect={setSelectedAccountId}
          onClose={() => setOpenPicker(null)}
        />
        <PickerSheet
          visible={openPicker === "category"} // i18n-ignore: picker id
          title={t("selectCategory")}
          options={categoryOptions}
          selectedId={selectedCategoryId}
          onSelect={setSelectedCategoryId}
          onClose={() => setOpenPicker(null)}
        />
        <PickerSheet
          visible={openPicker === "from"} // i18n-ignore: picker id
          title={t("fromAccount")}
          options={accountOptions}
          selectedId={fromAccountId}
          onSelect={setFromAccountId}
          onClose={() => setOpenPicker(null)}
        />
        <PickerSheet
          visible={openPicker === "to"} // i18n-ignore: picker id
          title={t("toAccount")}
          options={accountOptions}
          selectedId={toAccountId}
          onSelect={setToAccountId}
          onClose={() => setOpenPicker(null)}
        />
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
  toggleRow: {
    flexDirection: "row",
    marginBottom: 16,
    padding: 3,
    borderRadius: 10,
  },
  toggleBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center" },
  toggleText: { fontSize: 14, fontWeight: "600" },
  amountCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    marginBottom: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  amountPrefix: { fontSize: 32, fontWeight: "700", marginEnd: 4 },
  amountInput: {
    fontSize: 36,
    fontWeight: "800",
    minWidth: 150,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 12,
  },
  warning: { fontSize: 13, marginTop: 4, marginBottom: 8 },
  fxBox: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 16,
  },
  fxHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" },
  fxLabel: { marginEnd: 8 },
  fxCaption: { fontSize: 11, marginBottom: 6, fontVariant: ["tabular-nums"] },
  fxNote: { fontSize: 12, lineHeight: 17, marginTop: 6 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTitle: { fontSize: 18, fontWeight: "700", marginBottom: 16 },
  emptyLine: { fontSize: 14, textAlign: "center", lineHeight: 20, marginBottom: 4 },
  goBackBtn: { marginTop: 24, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10 },
  goBackBtnText: { fontSize: 15, fontWeight: "700" },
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
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginEnd: 8,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
  selectField: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  selectText: { fontSize: 15, flex: 1, marginEnd: 8 },
});
