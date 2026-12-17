// The sales of one position and the lots each one used, with a way to change
// the matching. The mobile counterpart of the web's Lot inspector.
//
// One sale is changed at a time: choose how many shares it takes from each lot
// (the total must equal what was sold), look at the preview, then save. Nothing
// about the transactions changes; only which purchases the sale is matched to,
// and so its realized gain and the cost of what is still held.
//
// The server checks everything again and saves all of a change or none of it.
// Two of its rules are applied here first (see lib/portfolio/lots.ts): a
// purchase made after the sale can't be newly chosen, and a sale that sold
// more than was held carries that part as "Sold short" (sent as lot 0). A sale
// whose short a later purchase already closed can't be changed here at all.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useTheme } from "../theme";
import { endpoints } from "../api/client";
import { logger } from "../lib/logger";
import { formatCurrency, safeName } from "../lib/format";
import { formatPerShare, formatQty, signedMoney } from "../lib/portfolio/format";
import {
  allocationMatches,
  allocationTotal,
  allocationUnchanged,
  buildPerLotQty,
  groupSales,
  isReassignableSale,
  laterLotOverLimit,
  saleLotChoices,
  seedAllocation,
  shortAlreadyCovered,
  SHORT_LOT_ID,
  type LotSale,
} from "../lib/portfolio/lots";
import { Icon } from "../components/icon";
import { tr, useT } from "../i18n";
import { ltrIsolate } from "../i18n/active";
import type { HoldingLot, LotClosure, LotReassignPreview } from "../../../shared/types";
import type { PortfolioStackParamList } from "../navigation/PortfolioStack";

type Props = NativeStackScreenProps<PortfolioStackParamList, "LotSales">;

/** Read at call time (never at module load) so it follows the language. */
const networkError = () => tr("lotSales.cannotConnect");

export default function LotSalesScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const t = useT("lotSales");
  const tc = useT("common");
  const { holdingId, accountId, title, accountName } = route.params;

  const [lots, setLots] = useState<HoldingLot[]>([]);
  const [closures, setClosures] = useState<LotClosure[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which cost-basis method is in use; null when the server cannot say.
  const [lotsInUse, setLotsInUse] = useState<boolean | null>(null);

  // The sale being re-matched: shares per lot as typed, and the last preview.
  const [editing, setEditing] = useState<LotSale | null>(null);
  const [alloc, setAlloc] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<LotReassignPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (isRefresh = false) => {
      const mine = ++seq.current;
      if (isRefresh) setRefreshing(true);
      try {
        const res = await endpoints.getHoldingLots(holdingId, accountId);
        if (mine !== seq.current) return;
        if (res.success && Array.isArray(res.data?.lots) && Array.isArray(res.data?.closures)) {
          setLots(res.data.lots);
          setClosures(res.data.closures);
          setError(null);
        } else {
          const message = res.success ? tr("lotSales.readFailed") : res.error;
          logger.warn("lot-sales", "load failed", { error: message });
          setError(message);
        }
      } catch (e) {
        logger.error("lot-sales", "load threw", { detail: String(e) });
        if (mine === seq.current) setError(networkError());
      } finally {
        if (mine === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [holdingId, accountId],
  );

  useEffect(() => {
    load();
    // The method note is optional: a server without the setting leaves it out.
    endpoints
      .getLotAllocation()
      .then((r) => {
        if (r.success) setLotsInUse(r.data.enabled);
      })
      .catch(() => {});
    return () => {
      seq.current++;
    };
  }, [load]);

  const sales = useMemo(() => groupSales(closures, lots), [closures, lots]);
  const lotById = useMemo(() => new Map(lots.map((l) => [l.id, l])), [lots]);
  const choices = useMemo(() => (editing ? saleLotChoices(lots, editing) : []), [lots, editing]);
  const total = allocationTotal(alloc);
  const matches = editing ? allocationMatches(alloc, editing) : false;
  const unchanged = editing ? allocationUnchanged(alloc, editing) : true;
  const overLimit = editing ? laterLotOverLimit(alloc, choices) : false;
  const cannotPreview = busy || !matches || unchanged || overLimit;

  const startEdit = (sale: LotSale) => {
    setEditing(sale);
    setAlloc(seedAllocation(sale));
    setPreview(null);
    setEditError(null);
    setNotice(null);
  };
  const cancelEdit = () => {
    if (busy) return;
    setEditing(null);
    setPreview(null);
    setEditError(null);
  };

  /** Ask the server what this choice would do (`commit` false), or do it. */
  const send = async (commit: boolean) => {
    if (!editing || busy) return;
    setBusy(true);
    setEditError(null);
    try {
      const res = await endpoints.reassignLots(holdingId, {
        closeTxId: editing.closeTxId,
        perLotQty: buildPerLotQty(alloc),
        preview: !commit,
      });
      if (!res.success) {
        logger.warn("lot-sales", commit ? "save rejected" : "preview rejected", { error: res.error });
        setEditError(res.error || tr("common.tryAgain"));
        return;
      }
      if (!commit) {
        setPreview(res.data.preview);
        return;
      }
      setEditing(null);
      setPreview(null);
      setNotice(tr("lotSales.saved"));
      await load();
    } catch (e) {
      logger.error("lot-sales", "reassign threw", { detail: String(e) });
      setEditError(networkError());
    } finally {
      setBusy(false);
    }
  };

  const lotLine = (c: LotClosure) => {
    const lot = lotById.get(c.lotId);
    return t("lotLine", {
      qty: formatQty(c.qtyClosed),
      source: lot ? ltrIsolate(lot.openDate) : t("lotRef", { id: String(c.lotId) }),
      price: formatPerShare(c.costPerShare, c.currency),
    });
  };

  const renderEditor = (sale: LotSale) => {
    const gainChange = preview
      ? Object.entries(preview.realizedGainDeltaByYear).filter(([, v]) => Math.abs(v) >= 0.005)
      : [];
    return (
      <View>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.cardTitle, { color: colors.foreground }]}>
            {t("editorTitle", { date: ltrIsolate(sale.closeDate), qty: formatQty(sale.qty) })}
          </Text>
          <Text style={[styles.body, { color: colors.mutedForeground }]}>
            {t("editorBody", { qty: formatQty(sale.qty) })}
          </Text>

          {choices.length === 0 && sale.soldShort <= 0 ? (
            <Text style={[styles.body, { color: colors.mutedForeground }]}>
              {t("noPurchase")}
            </Text>
          ) : null}
          {choices.map((ch) => (
            <View key={ch.lot.id} style={[styles.choiceRow, { borderTopColor: colors.border }]}>
              <View style={styles.choiceMain}>
                <Text style={[styles.choiceTitle, { color: colors.foreground }]}>{t("bought", { date: ltrIsolate(ch.lot.openDate) })}</Text>
                <Text style={[styles.choiceSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                  {t("choiceSub", {
                    price: formatPerShare(ch.lot.costPerShare, ch.lot.currency),
                    qty: formatQty(ch.available),
                  })}
                </Text>
                {ch.boughtAfterSale ? (
                  <Text style={[styles.choiceSub, { color: colors.destructive }]}>
                    {t("boughtAfter", { qty: formatQty(ch.available) })}
                  </Text>
                ) : null}
              </View>
              <TextInput
                accessibilityLabel={t("unitsFromA11y", { date: ch.lot.openDate })}
                style={[styles.qtyInput, { color: colors.foreground, borderColor: colors.input }]}
                value={alloc[ch.lot.id] ?? ""}
                onChangeText={(v) => {
                  // A preview describes one exact choice; any change voids it.
                  setPreview(null);
                  setAlloc((a) => ({ ...a, [ch.lot.id]: v }));
                }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={colors.mutedForeground}
              />
            </View>
          ))}

          {sale.soldShort > 0 ? (
            <View style={[styles.choiceRow, { borderTopColor: colors.border }]}>
              <View style={styles.choiceMain}>
                <Text style={[styles.choiceTitle, { color: colors.destructive }]}>{t("soldShort")}</Text>
                <Text style={[styles.choiceSub, { color: colors.mutedForeground }]}>
                  {t("soldShortSub", { qty: formatQty(sale.soldShort) })}
                </Text>
              </View>
              <TextInput
                accessibilityLabel={t("unitsSoldShortA11y")}
                style={[styles.qtyInput, { color: colors.foreground, borderColor: colors.input }]}
                value={alloc[SHORT_LOT_ID] ?? ""}
                onChangeText={(v) => {
                  setPreview(null);
                  setAlloc((a) => ({ ...a, [SHORT_LOT_ID]: v }));
                }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={colors.mutedForeground}
              />
            </View>
          ) : null}

          <Text style={[styles.total, { color: matches ? colors.pos : colors.destructive }]}>
            {t("chosen", { chosen: formatQty(total), qty: formatQty(sale.qty) })}
          </Text>
        </View>

        {preview ? (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.primary }]}>
            <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t("whatChanges")}</Text>
            {gainChange.length === 0 ? (
              <Text style={[styles.body, { color: colors.mutedForeground }]}>
                {t("gainSame")}
              </Text>
            ) : (
              gainChange.map(([year, delta]) => (
                <Text key={year} style={[styles.body, { color: colors.foreground }]}>
                  {t("gainInYear", { year, amount: signedMoney(delta, sale.currency) })}
                </Text>
              ))
            )}
            {preview.openedShortLots.length > 0 ? (
              <Text style={[styles.body, { color: colors.destructive }]}>
                {t("opensShort", { qty: preview.openedShortLots.map((s) => formatQty(s.qty)).join(", ") })}
              </Text>
            ) : null}
          </View>
        ) : null}

        {editError ? <Text style={[styles.error, { color: colors.destructive }]}>{editError}</Text> : null}

        <View style={styles.buttons}>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={busy ? undefined : cancelEdit}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
          >
            <Text style={[styles.secondaryText, { color: colors.foreground }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          {preview ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("saveA11y")}
              onPress={busy ? undefined : () => void send(true)}
              style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.primaryForeground} />
              ) : (
                <Text style={[styles.primaryText, { color: colors.primaryForeground }]}>{tc("save")}</Text>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("previewA11y")}
              // Nothing to preview until the units add up, something differs and
              // no purchase made after the sale is asked for more than it keeps.
              onPress={cannotPreview ? undefined : () => void send(false)}
              style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: cannotPreview ? 0.5 : 1 }]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={colors.primaryForeground} />
              ) : (
                <Text style={[styles.primaryText, { color: colors.primaryForeground }]}>{t("preview")}</Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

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
        <View style={styles.titleWrap}>
          <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
            {t("title")}
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
            {safeName(title)}
            {accountName ? ` · ${safeName(accountName)}` : ""}
          </Text>
        </View>
        <View style={{ width: 70 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
      >
        {lotsInUse === false ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={t("costBasisMethod")}
            onPress={() => navigation.navigate("CostBasis")}
            style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Text style={[styles.body, { color: colors.mutedForeground, marginBottom: 0 }]}>
              {t("simpleNote")}{" "}
              <Text style={{ color: colors.primary }}>{t("switchToAdvanced")}</Text>
            </Text>
          </TouchableOpacity>
        ) : null}

        {loading ? <ActivityIndicator style={{ marginTop: 32 }} size="large" color={colors.primary} /> : null}
        {error ? <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text> : null}
        {notice && !editing ? <Text style={[styles.notice, { color: colors.pos }]}>{notice}</Text> : null}

        {!loading && !error && editing ? renderEditor(editing) : null}

        {!loading && !error && !editing ? (
          sales.length === 0 ? (
            <Text style={[styles.empty, { color: colors.mutedForeground }]}>
              {t("empty")}
            </Text>
          ) : (
            sales.map((sale) => (
              <View key={sale.closeTxId} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.saleTop}>
                  <Text style={[styles.cardTitle, { color: colors.foreground, marginBottom: 0 }]}>
                    {sale.closeDate}
                  </Text>
                  <Text
                    style={[
                      styles.saleGain,
                      { color: sale.realizedGain > 0 ? colors.pos : sale.realizedGain < 0 ? colors.neg : colors.foreground },
                    ]}
                  >
                    {signedMoney(sale.realizedGain, sale.currency)}
                  </Text>
                </View>
                <Text style={[styles.body, { color: colors.mutedForeground }]}>
                  {t(sale.soldShort > 0 ? "saleLineShort" : "saleLine", {
                    // A sale says "Sold"; any other close keeps the server's kind ("transfer out").
                    kind: isReassignableSale(sale) ? t("sold") : sale.closeKind.replace(/_/g, " "),
                    qty: formatQty(sale.qty),
                    price: formatCurrency(sale.proceedsPerShare, sale.currency),
                    short: formatQty(sale.soldShort),
                  })}
                </Text>
                {sale.closures.map((c) => (
                  <Text key={c.id} style={[styles.lotLine, { color: colors.foreground }]}>
                    {lotLine(c)}
                  </Text>
                ))}
                {sale.closures.some((c) => c.openAfterClose) ? (
                  <Text style={[styles.body, { color: colors.destructive, marginTop: 6, marginBottom: 0 }]}>
                    {isReassignableSale(sale) ? t("matchedAfterChange") : t("matchedAfter")}
                  </Text>
                ) : null}
                {isReassignableSale(sale) && shortAlreadyCovered(sale) ? (
                  <Text style={[styles.body, { color: colors.mutedForeground, marginTop: 6, marginBottom: 0 }]}>
                    {t("shortCovered", { qty: formatQty(sale.shortCovered) })}
                  </Text>
                ) : null}
                {isReassignableSale(sale) && !shortAlreadyCovered(sale) ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={t("changeLotsA11y", { date: sale.closeDate })}
                    onPress={() => startEdit(sale)}
                    style={[styles.changeBtn, { borderColor: colors.primary }]}
                  >
                    <Text style={[styles.changeText, { color: colors.primary }]}>{t("changeLots")}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ))
          )
        ) : null}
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
  titleWrap: { flex: 1, alignItems: "center" },
  title: { fontSize: 17, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 1 },
  scroll: { padding: 16, paddingBottom: 32 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 12 },
  cardTitle: { fontSize: 15, fontWeight: "700", marginBottom: 6 },
  body: { fontSize: 13, lineHeight: 19, marginBottom: 8 },
  saleTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 },
  saleGain: { fontSize: 14, fontWeight: "700", fontVariant: ["tabular-nums"] },
  lotLine: { fontSize: 13, fontVariant: ["tabular-nums"], marginBottom: 3 },
  changeBtn: { alignSelf: "flex-start", borderRadius: 8, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8, marginTop: 8 },
  changeText: { fontSize: 14, fontWeight: "700" },
  choiceRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  choiceMain: { flex: 1, marginEnd: 10 },
  choiceTitle: { fontSize: 14, fontWeight: "600" },
  choiceSub: { fontSize: 12, marginTop: 2, fontVariant: ["tabular-nums"] },
  qtyInput: {
    minWidth: 84,
    height: 40,
    borderWidth: 1,
    borderRadius: 8,
    textAlign: "center",
    fontSize: 15,
    fontVariant: ["tabular-nums"],
    paddingVertical: 0,
  },
  total: { fontSize: 13, fontWeight: "700", marginTop: 10, fontVariant: ["tabular-nums"] },
  buttons: { flexDirection: "row", justifyContent: "flex-end" },
  secondaryBtn: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 11, marginEnd: 8 },
  secondaryText: { fontSize: 14, fontWeight: "600" },
  primaryBtn: { borderRadius: 8, paddingHorizontal: 22, paddingVertical: 11, minWidth: 96, alignItems: "center" },
  primaryText: { fontSize: 15, fontWeight: "700" },
  error: { fontSize: 14, marginBottom: 12 },
  notice: { fontSize: 13, marginBottom: 12 },
  empty: { fontSize: 14, textAlign: "center", paddingVertical: 32 },
});
