import React, { useState } from "react";
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import { useTheme } from "../theme";
import { getServerUrl } from "../api/client";
import { logger } from "../lib/logger";
import { formatCurrency as formatCurrencyBase } from "../lib/format";
import { useT } from "../i18n";
import { ltrIsolate } from "../i18n/active";

interface PreviewRow {
  date: string;
  account: string;
  amount: number;
  payee: string;
  category?: string;
  currency?: string;
  note?: string;
  hash?: string;
  rowIndex?: number;
}

interface PreviewResult {
  type: string;
  valid?: PreviewRow[];
  duplicates?: PreviewRow[];
  errors?: Array<{ rowIndex: number; message: string }>;
  transactionCount?: number;
  transactions?: PreviewRow[];
}

interface ImportResult {
  total: number;
  imported: number;
  skippedDuplicates: number;
  errors?: string[];
}

function formatCurrency(amount: number, currency = "USD"): string {
  return formatCurrencyBase(amount, currency);
}

export default function ImportScreen() {
  const theme = useTheme();
  const colors = theme.colors;
  const t = useT("import");
  const tc = useT("common");

  const [step, setStep] = useState<"pick" | "preview" | "result">("pick");
  const [loading, setLoading] = useState(false);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);

  const pickAndPreview = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "text/csv",
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/pdf",
          "application/x-ofx",
          "application/ofx",
          "*/*",
        ],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.length) return;

      const file = result.assets[0];
      setFileName(file.name);
      setLoading(true);

      const formData = new FormData();
      formData.append("file", {
        uri: file.uri,
        name: file.name,
        type: file.mimeType || "application/octet-stream",
      } as unknown as Blob);

      const res = await fetch(`${getServerUrl()}/api/import/preview`, {
        method: "POST",
        body: formData,
      });
      // /api/import/preview returns BARE JSON (no { success, data } envelope) —
      // success is the HTTP status, the body IS the PreviewResult.
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        logger.info("import", "preview ok", { type: data?.type, status: res.status });
        setPreview(data as PreviewResult);
        setStep("preview");
      } else {
        logger.warn("import", "preview rejected", { status: res.status, error: data?.error });
        Alert.alert(t("previewErrorTitle"), data?.error || t("previewFailed"));
      }
    } catch (err) {
      const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      logger.error("import", "preview threw", { detail });
      Alert.alert(tc("error"), t("previewNetworkError"));
    } finally {
      setLoading(false);
    }
  };

  const executeImport = async () => {
    if (!preview) return;

    const rows = [
      ...(preview.valid || []),
      ...(preview.transactions || []),
      ...(includeDuplicates ? preview.duplicates || [] : []),
    ];

    if (rows.length === 0) {
      Alert.alert(t("noRowsTitle"), t("noRowsBody"));
      return;
    }

    setLoading(true);
    try {
      const forceIndices = includeDuplicates
        ? (preview.duplicates || []).map((_, i) => (preview.valid?.length || 0) + i)
        : undefined;

      const res = await fetch(`${getServerUrl()}/api/import/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows,
          forceImportIndices: forceIndices,
        }),
      });
      // /api/import/execute returns BARE JSON — the body IS the ImportResult.
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        logger.info("import", "execute ok", {
          imported: data?.imported,
          total: data?.total,
        });
        setImportResult(data as ImportResult);
        setStep("result");
      } else {
        logger.warn("import", "execute rejected", { status: res.status, error: data?.error });
        Alert.alert(t("importErrorTitle"), data?.error || t("importFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("import", "execute threw", { detail });
      Alert.alert(tc("error"), t("networkError"));
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setStep("pick");
    setPreview(null);
    setImportResult(null);
    setFileName("");
    setIncludeDuplicates(false);
  };

  const validCount = preview?.valid?.length || preview?.transactionCount || preview?.transactions?.length || 0;
  const dupCount = preview?.duplicates?.length || 0;
  const errCount = preview?.errors?.length || 0;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <Text style={[styles.header, { color: colors.foreground }]}>{t("title")}</Text>

      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Step: Pick File (i18n-ignore: step names, not text) */}
        {step === "pick" && (
          <View style={styles.pickContainer}>
            <View
              style={[
                styles.dropZone,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.dropIcon, { color: colors.primary }]}>↓</Text>
              <Text style={[styles.dropTitle, { color: colors.foreground }]}>
                {t("pickTitle")}
              </Text>
              <Text style={[styles.dropSubtitle, { color: colors.mutedForeground }]}>
                {t("pickSubtitle")}
              </Text>
              <TouchableOpacity
                style={[styles.pickBtn, { backgroundColor: colors.primary }]}
                onPress={pickAndPreview}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color={colors.primaryForeground} />
                ) : (
                  <Text style={[styles.pickBtnText, { color: colors.primaryForeground }]}>
                    {t("chooseFile")}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Step: Preview (i18n-ignore: step names, not text) */}
        {step === "preview" && preview && (
          <View>
            <View
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>{t("preview")}</Text>
              <Text style={[styles.fileName, { color: colors.mutedForeground }]}>{fileName}</Text>

              {/* Stats */}
              <View style={styles.statsRow}>
                <View style={[styles.stat, { backgroundColor: colors.pos + "15" }]}>
                  <Text style={[styles.statNum, { color: colors.pos }]}>{validCount}</Text>
                  <Text style={[styles.statLabel, { color: colors.pos }]}>{t("valid")}</Text>
                </View>
                {dupCount > 0 && (
                  <View style={[styles.stat, { backgroundColor: colors.chart4 + "15" }]}>
                    <Text style={[styles.statNum, { color: colors.chart4 }]}>{dupCount}</Text>
                    <Text style={[styles.statLabel, { color: colors.chart4 }]}>{t("duplicates")}</Text>
                  </View>
                )}
                {errCount > 0 && (
                  <View style={[styles.stat, { backgroundColor: colors.destructive + "15" }]}>
                    <Text style={[styles.statNum, { color: colors.destructive }]}>{errCount}</Text>
                    <Text style={[styles.statLabel, { color: colors.destructive }]}>{t("errors")}</Text>
                  </View>
                )}
              </View>
            </View>

            {/* Transaction preview list */}
            <View
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[styles.cardTitle, { color: colors.foreground }]}>
                {t("toImport")}
              </Text>
              {(preview.valid || preview.transactions || []).slice(0, 10).map((row, i) => (
                <View
                  key={i}
                  style={[styles.previewRow, { borderBottomColor: colors.border }]}
                >
                  <View style={styles.previewLeft}>
                    <Text style={[styles.previewPayee, { color: colors.foreground }]} numberOfLines={1}>
                      {row.payee || "—"}
                    </Text>
                    <Text style={[styles.previewDate, { color: colors.mutedForeground }]}>
                      {ltrIsolate(row.date)} • {row.account || "—"}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.previewAmount,
                      { color: row.amount >= 0 ? colors.pos : colors.foreground },
                    ]}
                  >
                    {formatCurrency(row.amount)}
                  </Text>
                </View>
              ))}
              {validCount > 10 && (
                <Text style={[styles.moreText, { color: colors.mutedForeground }]}>
                  {t("moreRows", { count: validCount - 10 })}
                </Text>
              )}
            </View>

            {/* Duplicates toggle */}
            {dupCount > 0 && (
              <TouchableOpacity
                style={[
                  styles.dupToggle,
                  {
                    backgroundColor: includeDuplicates ? colors.chart4 + "20" : colors.secondary,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => setIncludeDuplicates(!includeDuplicates)}
              >
                <Text style={[styles.dupToggleText, { color: colors.foreground }]}>
                  {includeDuplicates ? "✓" : "○"} {t("includeDuplicates", { count: dupCount })}
                </Text>
              </TouchableOpacity>
            )}

            {/* Error list */}
            {errCount > 0 && (
              <View
                style={[
                  styles.card,
                  { backgroundColor: colors.destructive + "10", borderColor: colors.destructive + "30" },
                ]}
              >
                <Text style={[styles.cardTitle, { color: colors.destructive }]}>{t("errors")}</Text>
                {(preview.errors || []).slice(0, 5).map((err, i) => (
                  <Text key={i} style={[styles.errText, { color: colors.destructive }]}>
                    {t("rowError", { row: err.rowIndex + 1, message: err.message })}
                  </Text>
                ))}
              </View>
            )}

            {/* Actions */}
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.cancelBtn, { borderColor: colors.border }]}
                onPress={reset}
              >
                <Text style={[styles.cancelBtnText, { color: colors.foreground }]}>{tc("cancel")}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.importBtn, { backgroundColor: colors.primary }]}
                onPress={executeImport}
                disabled={loading || validCount === 0}
              >
                {loading ? (
                  <ActivityIndicator color={colors.primaryForeground} />
                ) : (
                  <Text style={[styles.importBtnText, { color: colors.primaryForeground }]}>
                    {t("importRows", { count: validCount + (includeDuplicates ? dupCount : 0) })}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Step: Result (i18n-ignore: step names, not text) */}
        {step === "result" && importResult && (
          <View>
            <View
              style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[styles.successIcon, { color: colors.pos }]}>✓</Text>
              <Text style={[styles.successTitle, { color: colors.foreground }]}>
                {t("completeTitle")}
              </Text>
              <Text style={[styles.successSubtitle, { color: colors.mutedForeground }]}>
                {t("importedOf", { imported: importResult.imported, total: importResult.total })}
              </Text>
              {importResult.skippedDuplicates > 0 && (
                <Text style={[styles.resultDetail, { color: colors.chart4 }]}>
                  {t("duplicatesSkipped", { count: importResult.skippedDuplicates })}
                </Text>
              )}
              {importResult.errors && importResult.errors.length > 0 && (
                <Text style={[styles.resultDetail, { color: colors.destructive }]}>
                  {t("errorCount", { count: importResult.errors.length })}
                </Text>
              )}
            </View>
            <TouchableOpacity
              style={[styles.importBtn, { backgroundColor: colors.primary }]}
              onPress={reset}
            >
              <Text style={[styles.importBtnText, { color: colors.primaryForeground }]}>
                {t("importAnother")}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    fontSize: 28,
    fontWeight: "800",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  scroll: { padding: 16, paddingBottom: 32 },
  pickContainer: { flex: 1 },
  dropZone: {
    borderRadius: 12,
    borderWidth: 2,
    borderStyle: "dashed",
    padding: 32,
    alignItems: "center",
  },
  dropIcon: { fontSize: 48, marginBottom: 12 },
  dropTitle: { fontSize: 20, fontWeight: "700", marginBottom: 8 },
  dropSubtitle: { fontSize: 14, textAlign: "center", marginBottom: 20, lineHeight: 20 },
  pickBtn: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
    minWidth: 160,
    alignItems: "center",
  },
  pickBtnText: { fontSize: 16, fontWeight: "700" },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    marginBottom: 12,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", marginBottom: 8 },
  fileName: { fontSize: 13, marginBottom: 12 },
  statsRow: { flexDirection: "row", gap: 10 },
  stat: {
    flex: 1,
    borderRadius: 8,
    padding: 12,
    alignItems: "center",
  },
  statNum: { fontSize: 24, fontWeight: "800" },
  statLabel: { fontSize: 11, fontWeight: "600", marginTop: 2 },
  previewRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  previewLeft: { flex: 1, marginEnd: 12 },
  previewPayee: { fontSize: 14, fontWeight: "500" },
  previewDate: { fontSize: 12, marginTop: 2 },
  previewAmount: { fontSize: 14, fontWeight: "600" },
  moreText: { fontSize: 12, textAlign: "center", marginTop: 8 },
  dupToggle: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    marginBottom: 12,
    alignItems: "center",
  },
  dupToggleText: { fontSize: 14, fontWeight: "600" },
  errText: { fontSize: 13, marginBottom: 4 },
  actionRow: { flexDirection: "row", gap: 12, marginTop: 4 },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  cancelBtnText: { fontSize: 15, fontWeight: "600" },
  importBtn: {
    flex: 2,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
  },
  importBtnText: { fontSize: 15, fontWeight: "700" },
  successIcon: { fontSize: 48, textAlign: "center", marginBottom: 8 },
  successTitle: { fontSize: 22, fontWeight: "700", textAlign: "center" },
  successSubtitle: { fontSize: 15, textAlign: "center", marginTop: 4 },
  resultDetail: { fontSize: 14, textAlign: "center", marginTop: 4 },
});
