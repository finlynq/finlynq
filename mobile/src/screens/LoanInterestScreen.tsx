// A loan's interest entries: for each payment, the interest the schedule
// calculates beside what is booked on the loan's account, with a way to book it.
//
// The model, same as on the web: the payment itself is one plain transfer into
// the loan's account. The interest is a SEPARATE expense on that account. It
// adds to what is owed, the payment takes it off, and the balance falls by the
// principal only.
//
// "Booked" is read from the ledger, not tracked: any transaction on the linked
// account in the chosen category counts, however it was entered. The server
// refuses to book a payment twice.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { formatCurrency, safeName } from "../lib/format";
import { DISPLAY_CURRENCY_FALLBACK } from "../lib/constants";
import { localDateISO } from "../lib/subscriptions";
import { Icon } from "../components/icon";
import { PickerSheet, type PickerOption } from "../components/picker-sheet";
import {
  assessBookedInterest,
  dueUnpostedInterest,
  interestVerdict,
  isPostableInterest,
  matchInterestToSchedule,
} from "../lib/loan-interest";
import type { Category, LoanInterestState, LoanScheduleRow } from "../../../shared/types";
import type { MoreStackParamList } from "../navigation/MoreStack";
import { useT } from "../i18n";
import { ltrIsolate } from "../i18n/active";
import { formatPercent } from "../i18n/format";

type Props = NativeStackScreenProps<MoreStackParamList, "LoanInterest">;

type Row =
  | { kind: "header" }
  | { kind: "payment"; row: LoanScheduleRow; booked: number | null; upcoming: boolean };


export default function LoanInterestScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const t = useT("loanInterest");
  const tc = useT("common");
  const networkError = t("cannotConnect");
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { loan } = route.params;
  const currency = loan.currency || loan.displayCurrency || DISPLAY_CURRENCY_FALLBACK;
  const linked = loan.accountId != null;

  const [schedule, setSchedule] = useState<LoanScheduleRow[]>([]);
  const [manual, setManual] = useState(loan.scheduleMode === "manual");
  // The loan's rate, which this screen can change when the lender's charges point to another.
  const [annualRate, setAnnualRate] = useState(loan.annualRate);
  const [interest, setInterest] = useState<LoanInterestState | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // One booking (or category change) at a time.
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The payment whose interest is being booked, with the amount as typed.
  const [bookRow, setBookRow] = useState<LoanScheduleRow | null>(null);
  const [bookAmount, setBookAmount] = useState("");
  const [bookError, setBookError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (isRefresh = false) => {
      const mine = ++seq.current;
      if (isRefresh) setRefreshing(true);
      try {
        const [sched, intr, cats] = await Promise.all([
          endpoints.getLoanSchedule(loan.id),
          endpoints.getLoanInterest(loan.id),
          endpoints.getCategories(),
        ]);
        if (mine !== seq.current) return;
        if (cats.success && Array.isArray(cats.data)) setCategories(cats.data);
        if (!sched.success || !Array.isArray(sched.data?.summary?.schedule)) {
          const message = sched.success ? t("scheduleUnreadable") : sched.error;
          logger.warn("loan-interest", "schedule failed", { error: message });
          setError(message);
          return;
        }
        if (!intr.success) {
          logger.warn("loan-interest", "interest failed", { error: intr.error });
          setError(intr.error);
          return;
        }
        setSchedule(sched.data.summary.schedule);
        setManual(sched.data.mode === "manual");
        setInterest(intr.data);
        setError(null);
      } catch (e) {
        logger.error("loan-interest", "load threw", { detail: String(e) });
        if (mine === seq.current) setError(networkError);
      } finally {
        if (mine === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [loan.id, networkError, t],
  );

  // Reload on focus: a category created on the next screen shows up on return.
  useEffect(() => {
    if (isFocused) load();
    return () => {
      seq.current++;
    };
  }, [isFocused, load]);

  const today = localDateISO();
  const categoryId = interest?.categoryId ?? null;
  const category = categoryId != null ? categories.find((c) => c.id === categoryId) : undefined;
  const categoryOptions: PickerOption[] = useMemo(
    () =>
      categories
        .filter((c) => c.type === "E")
        .map((c) => ({ id: c.id, label: safeName(c.name), sublabel: c.group || undefined })),
    [categories],
  );

  const { booked, unmatched } = useMemo(
    () => matchInterestToSchedule(schedule, interest?.entries ?? []),
    [schedule, interest],
  );
  const due = useMemo(
    () => dueUnpostedInterest(schedule, new Set(booked.keys()), today),
    [schedule, booked, today],
  );
  const dueTotal = due.reduce((s, r) => s + r.interest, 0);
  // A schedule the user wrote, or a loan not driven by a rate, still gets the
  // comparison; it just has no rate to suggest.
  const rateDriven = !manual && (loan.interestMethod ?? "rate") === "rate";
  const assessment = useMemo(
    () => assessBookedInterest(schedule, booked, today, rateDriven ? annualRate : 0),
    [schedule, booked, today, rateDriven, annualRate],
  );
  const verdict = useMemo(() => interestVerdict(assessment, currency, annualRate), [assessment, currency, annualRate]);
  const suggestedRate = assessment.status === "insufficient" ? null : assessment.suggestedRate;

  // Payments up to today, newest first, with the next one to come on top.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [{ kind: "header" }];
    const next = schedule.find((r) => r.date > today);
    if (next) out.push({ kind: "payment", row: next, booked: booked.get(next.date)?.amount ?? null, upcoming: true });
    for (let i = schedule.length - 1; i >= 0; i--) {
      const r = schedule[i];
      if (r.date > today) continue;
      out.push({ kind: "payment", row: r, booked: booked.get(r.date)?.amount ?? null, upcoming: false });
    }
    return out;
  }, [schedule, booked, today]);

  const chooseCategory = async (id: number) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await endpoints.setLoanInterestCategory(loan.id, id);
      if (!res.success) {
        logger.warn("loan-interest", "category rejected", { error: res.error });
        setActionError(res.error || t("categoryFailed"));
        return;
      }
      await load();
    } catch (e) {
      logger.error("loan-interest", "category threw", { detail: String(e) });
      setActionError(networkError);
    } finally {
      setBusy(false);
    }
  };

  /** Book the given entries. True when the server accepted them. */
  const book = async (
    entries: { periodDate: string; amount: number }[],
    onError: (message: string) => void,
  ): Promise<boolean> => {
    if (busy || categoryId == null) return false;
    setBusy(true);
    setNotice(null);
    try {
      const res = await endpoints.postLoanInterest(loan.id, categoryId, entries);
      if (!res.success) {
        logger.warn("loan-interest", "booking rejected", { error: res.error });
        onError(res.error || t("bookFailed"));
        return false;
      }
      const n = res.data?.created?.length ?? entries.length;
      setNotice(t("bookedNotice", { count: n }));
      await load();
      return true;
    } catch (e) {
      logger.error("loan-interest", "booking threw", { detail: String(e) });
      onError(networkError);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const bookAllDue = () => {
    if (!due.length) return;
    Alert.alert(
      t("bookAllTitle", { count: due.length }),
      t("bookAllBody", {
        count: due.length,
        amount: formatCurrency(dueTotal, currency),
        account: safeName(loan.accountName, t("theLoansAccount")),
        category: safeName(category?.name, t("theChosenCategory")),
      }),
      [
        { text: tc("cancel"), style: "cancel" },
        {
          text: t("book"),
          onPress: () => {
            setActionError(null);
            void book(
              due.map((r) => ({ periodDate: r.date, amount: r.interest })),
              setActionError,
            );
          },
        },
      ],
    );
  };

  // A suggestion is only ever applied when the user says so.
  const applySuggestedRate = (rate: number) => {
    Alert.alert(
      t("rateTitle", { rate: formatPercent(rate) }),
      t("rateBody", { from: formatPercent(annualRate), to: formatPercent(rate) }),
      [
        { text: tc("cancel"), style: "cancel" },
        {
          text: t("useRate", { rate: formatPercent(rate) }),
          onPress: async () => {
            if (busy) return;
            setBusy(true);
            setActionError(null);
            setNotice(null);
            try {
              const res = await endpoints.updateLoan({ id: loan.id, annualRate: rate });
              if (!res.success) {
                logger.warn("loan-interest", "rate change rejected", { error: res.error });
                setActionError(res.error || t("rateFailed"));
                return;
              }
              setAnnualRate(rate);
              setNotice(t("rateNotice", { rate: formatPercent(rate) }));
              await load();
            } catch (e) {
              logger.error("loan-interest", "rate change threw", { detail: String(e) });
              setActionError(networkError);
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  const openBook = (r: LoanScheduleRow) => {
    setBookRow(r);
    setBookAmount(String(r.interest));
    setBookError(null);
  };
  const closeBook = () => {
    if (!busy) setBookRow(null);
  };
  const saveBook = async () => {
    if (!bookRow) return;
    const value = parseFloat(bookAmount.trim().replace(",", "."));
    if (!isPostableInterest(value) || value < 0) {
      setBookError(t("errMinAmount"));
      return;
    }
    setBookError(null);
    if (await book([{ periodDate: bookRow.date, amount: value }], setBookError)) setBookRow(null);
  };

  const header = (
    <View>
      <Text style={[styles.lead, { color: colors.mutedForeground }]}>
        {linked
          ? t("leadLinked", { account: safeName(loan.accountName, t("theLoansAccount")) })
          : t("leadUnlinked")}
      </Text>

      {!linked ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => navigation.navigate("AddLoan", { loan })}
          style={[styles.primaryBtn, { backgroundColor: colors.primary, alignSelf: "flex-start" }]}
        >
          <Text style={[styles.primaryText, { color: colors.primaryForeground }]}>{t("linkAccount")}</Text>
        </TouchableOpacity>
      ) : null}

      {loading ? <ActivityIndicator style={{ paddingVertical: 24 }} color={colors.primary} /> : null}
      {error ? <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}

      {linked && !loading && !error ? (
        <>
          <Text style={[styles.section, { color: colors.mutedForeground }]}>{t("interestCategory")}</Text>
          <View style={styles.categoryRow}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("interestCategory")}
              onPress={busy ? undefined : () => setPickerOpen(true)}
              style={[styles.select, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={{ color: category ? colors.foreground : colors.mutedForeground, fontSize: 15 }} numberOfLines={1}>
                {category ? safeName(category.name) : categoryId != null ? t("categoryNumber", { id: String(categoryId) }) : t("pickCategory")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => navigation.navigate("AddCategory")}
              style={styles.newCategory}
              hitSlop={8}
            >
              <Text style={[styles.newCategoryText, { color: colors.primary }]}>{t("newCategory")}</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.hint, { color: colors.mutedForeground }]}>
            {t("categoryHint")}
          </Text>

          {verdict ? (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.card, borderColor: verdict.tone === "ok" ? colors.border : colors.primary },
              ]}
            >
              <Text style={[styles.verdictTitle, { color: colors.foreground }]}>{verdict.title}</Text>
              {verdict.lines.map((line) => (
                <Text key={line} style={[styles.verdictLine, { color: colors.mutedForeground }]}>
                  {line}
                </Text>
              ))}
              {suggestedRate != null ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={busy ? undefined : () => applySuggestedRate(suggestedRate)}
                  style={[styles.rateBtn, { borderColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
                >
                  <Text style={[styles.bookText, { color: colors.primary }]}>{t("useRate", { rate: formatPercent(suggestedRate) })}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {categoryId != null && due.length > 0 ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={busy ? undefined : bookAllDue}
              style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
            >
              <Text style={[styles.primaryText, { color: colors.primaryForeground }]}>
                {t("bookDue", { count: due.length, amount: formatCurrency(dueTotal, currency) })}
              </Text>
            </TouchableOpacity>
          ) : null}
          {categoryId == null ? (
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t("pickCategoryHint")}
            </Text>
          ) : null}
          {notice ? <Text style={[styles.notice, { color: colors.pos }]}>{notice}</Text> : null}
          {actionError ? <Text style={[styles.error, { color: colors.destructive }]}>{actionError}</Text> : null}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>{t("payments")}</Text>
          {schedule.length === 0 ? (
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>{t("emptySchedule")}</Text>
          ) : null}
          {unmatched.length > 0 ? (
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t("unmatched", { count: unmatched.length })}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        <TouchableOpacity
          style={styles.back}
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel={t("backA11y")}
        >
          <Icon name="back" size={20} color={colors.primary} />
          <Text style={[styles.backText, { color: colors.primary }]}>{t("back")}</Text>
        </TouchableOpacity>
        <View style={styles.titleWrap}>
          <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
            {t("title")}
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
            {safeName(loan.name)}
          </Text>
        </View>
        <View style={{ width: 70 }} />
      </View>

      <FlatList
        data={linked && !loading && !error ? rows : rows.slice(0, 1)}
        keyExtractor={(r) => (r.kind === "payment" ? `p-${r.row.period}-${r.row.date}` : r.kind)}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        renderItem={({ item }) => {
          if (item.kind === "header") return header;
          const r = item.row;
          const isBooked = item.booked != null;
          // The next payment can be booked a little ahead of its date, as on the web.
          const canBook = categoryId != null && !isBooked && r.interest >= 0.01;
          const diff = isBooked ? Math.round(((item.booked ?? 0) - r.interest) * 100) / 100 : 0;
          return (
            <View style={[styles.payRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.payMain}>
                <Text style={[styles.payDate, { color: colors.foreground }]}>
                  {r.date}
                  {item.upcoming ? (
                    <Text style={[styles.payMeta, { color: colors.mutedForeground }]}>{t("upcomingSuffix")}</Text>
                  ) : null}
                </Text>
                <Text style={[styles.payLine, { color: colors.mutedForeground }]}>
                  {t("calculated", { amount: formatCurrency(r.interest, currency) })}
                </Text>
                <Text style={[styles.payLine, { color: isBooked ? colors.foreground : colors.mutedForeground }]}>
                  {isBooked
                    ? t("booked", { amount: formatCurrency(item.booked ?? 0, currency) })
                    : item.upcoming
                      ? t("notDueYet")
                      : categoryId == null
                        ? t("pickToSee")
                        : t("notBooked")}
                </Text>
                {Math.abs(diff) >= 0.01 ? (
                  <Text style={[styles.payLine, { color: colors.mutedForeground }]}>
                    {t(diff > 0 ? "moreThanCalculated" : "lessThanCalculated", { amount: formatCurrency(Math.abs(diff), currency) })}
                  </Text>
                ) : null}
              </View>
              {canBook ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={t("bookFor", { date: ltrIsolate(r.date) })}
                  onPress={busy ? undefined : () => openBook(r)}
                  style={[styles.bookBtn, { borderColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
                >
                  <Text style={[styles.bookText, { color: colors.primary }]}>{t("book")}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        }}
      />

      <PickerSheet
        visible={pickerOpen}
        title={t("interestCategory")}
        options={categoryOptions}
        selectedId={categoryId}
        onSelect={(id) => void chooseCategory(id)}
        onClose={() => setPickerOpen(false)}
      />

      <Modal visible={bookRow != null} animationType="slide" transparent onRequestClose={closeBook}>
        <Pressable style={styles.backdrop} onPress={closeBook}>
          <Pressable
            style={[
              styles.sheet,
              { backgroundColor: colors.card, borderColor: colors.border, paddingTop: insets.top + 12 },
            ]}
            onPress={() => {}}
          >
            {bookRow ? (
              <>
                <View style={styles.sheetHeader}>
                  <Text style={[styles.sheetTitle, { color: colors.foreground }]}>{t("interestFor", { date: ltrIsolate(bookRow.date) })}</Text>
                  <TouchableOpacity onPress={closeBook} hitSlop={8} accessibilityLabel={tc("close")}>
                    <Icon name="close" size={20} color={colors.mutedForeground} />
                  </TouchableOpacity>
                </View>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>{t("interestLabel")}</Text>
                <TextInput
                  accessibilityLabel={t("interestAmount")}
                  style={[styles.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border }]}
                  value={bookAmount}
                  onChangeText={setBookAmount}
                  keyboardType="decimal-pad"
                  autoFocus
                />
                <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                  {t("bookHint", {
                    amount: formatCurrency(bookRow.interest, currency),
                    account: safeName(loan.accountName, t("theLoansAccount")),
                    date: ltrIsolate(bookRow.date),
                  })}
                </Text>
                {bookError ? <Text style={[styles.error, { color: colors.destructive }]}>{bookError}</Text> : null}
                <View style={styles.sheetButtons}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t("bookInterest")}
                    onPress={busy ? undefined : saveBook}
                    style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1, marginBottom: 0 }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={colors.primaryForeground} />
                    ) : (
                      <Text style={[styles.primaryText, { color: colors.primaryForeground }]}>{t("book")}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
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
  titleWrap: { flex: 1, alignItems: "center" },
  title: { fontSize: 17, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 1 },
  list: { padding: 16, paddingBottom: 32 },
  lead: { fontSize: 13, lineHeight: 19, marginBottom: 14 },
  section: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", marginBottom: 8, marginTop: 4 },
  categoryRow: { flexDirection: "row", alignItems: "center" },
  select: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
  },
  newCategory: { paddingHorizontal: 12, paddingVertical: 10 },
  newCategoryText: { fontSize: 14, fontWeight: "700" },
  hint: { fontSize: 12, lineHeight: 17, marginTop: 6, marginBottom: 12 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 12 },
  verdictTitle: { fontSize: 14, fontWeight: "700", marginBottom: 4 },
  verdictLine: { fontSize: 12, lineHeight: 18, marginTop: 4 },
  primaryBtn: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12, alignItems: "center", marginBottom: 12 },
  primaryText: { fontSize: 15, fontWeight: "700" },
  notice: { fontSize: 13, marginBottom: 12 },
  error: { fontSize: 14, marginBottom: 12 },
  payRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 8,
  },
  payMain: { flex: 1, marginEnd: 10 },
  payDate: { fontSize: 14, fontWeight: "600" },
  payMeta: { fontSize: 12, fontWeight: "600" },
  payLine: { fontSize: 12, fontVariant: ["tabular-nums"], marginTop: 2 },
  bookBtn: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
  bookText: { fontSize: 14, fontWeight: "700" },
  rateBtn: {
    alignSelf: "flex-start",
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 10,
  },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-start" },
  sheet: {
    borderBottomStartRadius: 16,
    borderBottomEndRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  sheetTitle: { fontSize: 17, fontWeight: "700" },
  fieldLabel: { fontSize: 12, fontWeight: "600", marginBottom: 6 },
  input: { fontSize: 15, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
  sheetButtons: { flexDirection: "row", justifyContent: "flex-end" },
});
