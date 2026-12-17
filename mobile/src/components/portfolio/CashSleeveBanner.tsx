// Amber prerequisite banner — buy/sell/fx/income hard-fail without a matching
// (account, currency) cash sleeve. One tap provisions it (409-dup treated as
// success by the caller). Shown both proactively (client precheck) and
// reactively (server `cash_sleeve_not_found`).
import React from "react";
import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from "react-native";
import { useTheme } from "../../theme";
import { useT } from "../../i18n";
import { ltrIsolate } from "../../i18n/active";

/** Stands in for the bold currency code while the sentence is split around it. */
const SLOT = "\uE000";

export function CashSleeveBanner({
  currency,
  creating,
  onCreate,
}: {
  currency: string;
  creating: boolean;
  onCreate: () => void;
}) {
  const { colors } = useTheme();
  const t = useT("cashSleeveBanner");
  // One translated sentence; the currency code inside it is shown in bold.
  const [before, after = ""] = t("missing", { currency: SLOT }).split(SLOT);
  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: colors.primary + "1A", borderColor: colors.primary + "59" },
      ]}
    >
      <Text style={[styles.text, { color: colors.foreground }]}>
        {before}
        <Text style={styles.bold}>{ltrIsolate(currency)}</Text>
        {after}
      </Text>
      <TouchableOpacity
        style={[styles.btn, { backgroundColor: colors.primary }]}
        onPress={onCreate}
        disabled={creating}
      >
        {creating ? (
          <ActivityIndicator size="small" color={colors.primaryForeground} />
        ) : (
          <Text style={[styles.btnText, { color: colors.primaryForeground }]}>
            {t("create", { currency: ltrIsolate(currency) })}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    marginBottom: 12,
  },
  text: { fontSize: 13, lineHeight: 18 },
  bold: { fontWeight: "800" },
  btn: {
    marginTop: 10,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
  },
  btnText: { fontSize: 14, fontWeight: "700" },
});
