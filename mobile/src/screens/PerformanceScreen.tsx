// Portfolio performance over time — period selector + value/cost line chart +
// TWRR / MWRR stat grid. Reads GET /api/portfolio/performance (enveloped).
//
// The return metrics are only meaningful over a series of 2+ snapshots: with
// fewer the server's TWRR is 0 and its MWRR is unconverged, so the grid is
// hidden rather than showing a fake "+0.0%" / "$0" (the chart renders the
// not-enough-history explanation instead).
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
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
import { formatCurrency } from "../lib/format";
import { Icon } from "../components/icon";
import { PerformanceChart } from "../components/portfolio/PerformanceChart";
import { MetricGrid, type MetricItem } from "../components/portfolio/MetricGrid";
import type { PortfolioPerformance } from "../../../shared/types";
import { useT } from "../i18n";
import { formatPercent } from "../i18n/format";
import type { PortfolioStackParamList } from "../navigation/PortfolioStack";

type Props = NativeStackScreenProps<PortfolioStackParamList, "Performance">;

const PERIODS = ["1m", "3m", "6m", "ytd", "1y", "all"] as const;

/** Catalog keys (performance.*) for the period chips ("1M" … "ALL"). */
const PERIOD_KEYS: Record<(typeof PERIODS)[number], string> = {
  "1m": "period1m",
  "3m": "period3m",
  "6m": "period6m",
  ytd: "periodYtd",
  "1y": "period1y",
  all: "periodAll",
};

function pct(v: number): string {
  return formatPercent(v * 100, { decimals: 1, signed: true });
}

function toneOf(v: number): MetricItem["tone"] {
  return v > 0 ? "pos" : v < 0 ? "neg" : "default";
}

export default function PerformanceScreen({ navigation }: Props) {
  const { colors } = useTheme();
  const t = useT("performance");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>("1y");
  const [data, setData] = useState<PortfolioPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Drops responses from a superseded request (period switch / pull-to-refresh).
  const seqRef = useRef(0);

  const load = useCallback(async (p: string, isRefresh: boolean) => {
    const seq = ++seqRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await endpoints.getPortfolioPerformance(p);
      if (seq !== seqRef.current) return;
      if (res.success) {
        setData(res.data);
        setError(null);
      } else {
        logger.warn("performance", "fetch failed", { error: res.error });
        setError(res.error);
      }
    } catch (e) {
      if (seq !== seqRef.current) return;
      logger.error("performance", "fetch threw", { detail: String(e) });
      setError(t("cannotConnect"));
    } finally {
      if (isRefresh) setRefreshing(false);
      if (seq === seqRef.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load(period, false);
  }, [period, load]);

  const currency = data?.currency ?? "USD";
  const series = data?.series ?? [];
  const hasHistory = series.length >= 2;
  const metrics: MetricItem[] =
    data && hasHistory
      ? [
          { label: t("twrr", { period: t(PERIOD_KEYS[period]) }), value: pct(data.twrr.period), tone: toneOf(data.twrr.period) },
          { label: t("annualized"), value: pct(data.twrr.annualized), tone: toneOf(data.twrr.annualized) },
          {
            label: t("mwrr"),
            value: data.mwrr.converged ? pct(data.mwrr.irr) : "—",
            tone: data.mwrr.converged ? toneOf(data.mwrr.irr) : "default",
          },
          {
            label: t("costBasis"),
            value: formatCurrency(series[series.length - 1].costBasis, currency, { decimals: 0 }),
          },
        ]
      : [];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        <TouchableOpacity style={styles.back} onPress={() => navigation.goBack()}>
          <Icon name="back" size={20} color={colors.primary} />
          <Text style={[styles.backText, { color: colors.primary }]}>{t("back")}</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]}>{t("title")}</Text>
        <View style={{ width: 70 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(period, true)} />}
      >
        <View style={[styles.seg, { backgroundColor: colors.secondary }]}>
          {PERIODS.map((p) => {
            const active = p === period;
            return (
              <TouchableOpacity
                key={p}
                style={[styles.segBtn, active && { backgroundColor: colors.primary }]}
                onPress={() => setPeriod(p)}
              >
                <Text
                  style={[styles.segText, { color: active ? colors.primaryForeground : colors.mutedForeground }]}
                >
                  {t(PERIOD_KEYS[p])}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {loading ? (
          <ActivityIndicator style={{ marginTop: 32 }} size="large" color={colors.primary} />
        ) : error ? (
          <Text style={[styles.empty, { color: colors.destructive }]}>{error}</Text>
        ) : (
          <>
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <PerformanceChart series={series} />
            </View>
            {hasHistory && <MetricGrid items={metrics} />}
            {hasHistory && (data?.gapsFilledDays ?? 0) > 0 && (
              <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                {t("gapFilled", { count: data!.gapsFilledDays })}
              </Text>
            )}
          </>
        )}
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
  back: { flexDirection: "row", alignItems: "center", gap: 2 },
  backText: { fontSize: 15, fontWeight: "600" },
  title: { fontSize: 17, fontWeight: "700" },
  scroll: { padding: 16, paddingBottom: 32 },
  seg: { flexDirection: "row", borderRadius: 10, padding: 3, marginBottom: 12 },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 7, alignItems: "center" },
  segText: { fontSize: 12, fontWeight: "600" },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 16, marginBottom: 12 },
  hint: { fontSize: 12, marginTop: 4 },
  empty: { fontSize: 14, textAlign: "center", paddingVertical: 32 },
});
