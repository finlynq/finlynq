// InboxCardList — the To-approve (Approve-each) / To-categorize (Auto-pilot)
// card body. One parameterized component covers both lenses (web ships two
// near-identical InboxToApproveTab / InboxToCategorizeTab files; the only real
// difference is the commit endpoint, which the parent picks by lens). Pure
// presentation — the parent owns the snapshot fetch, the category picker, and
// the commit/delete handlers.

import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useTheme } from "../../theme";
import { Icon } from "../icon";
import { RowCard } from "./RowCard";
import type { CardSuggestion, CardDuplicate } from "../../lib/inbox";
import type { AccountMode, ReconcileBankSnapshot } from "../../../../shared/types";
import { useT } from "../../i18n";

export function InboxCardList({
  lens,
  rows,
  suggestionByBank,
  duplicateByBank,
  busyBankId,
  bulkBusy,
  suggestedCount,
  onPrimary,
  onChooseCategory,
  onDelete,
  onLinkExisting,
  onApproveAll,
}: {
  /** 'approve' or 'auto' — only used for the empty-state + bulk-action copy. */
  lens: AccountMode;
  rows: ReconcileBankSnapshot[];
  suggestionByBank: Map<string, CardSuggestion>;
  /** Per-bank-row possible-ledger-duplicate map. A hit overrides the
   *  suggestion in the card (Link to existing vs Keep separate). */
  duplicateByBank: Map<string, CardDuplicate>;
  busyBankId: string | null;
  bulkBusy: boolean;
  suggestedCount: number;
  onPrimary: (bankId: string) => void;
  onChooseCategory: (bankId: string) => void;
  onDelete: (bankId: string) => void;
  /** Link a possible-duplicate bank row to its matched existing tx. */
  onLinkExisting: (bankId: string) => void;
  /** Approve-each only — bulk-approve every suggested row. */
  onApproveAll?: () => void;
}) {
  const { colors } = useTheme();
  const t = useT("inboxCardList");
  const duplicateCount = rows.reduce(
    (n, b) => n + (duplicateByBank.has(b.id) ? 1 : 0),
    0,
  );

  if (rows.length === 0) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Icon name="inbox" size={32} color={colors.mutedForeground} />
        <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
          {lens === "auto" ? t("emptyAutoTitle") : t("emptyApproveTitle")}
        </Text>
        <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
          {lens === "auto" ? t("emptyAutoBody") : t("emptyApproveBody")}
        </Text>
      </View>
    );
  }

  return (
    <View>
      <View style={styles.headerRow}>
        <Text style={[styles.count, { color: colors.mutedForeground }]}>
          {[
            t("waiting", { count: rows.length }),
            suggestedCount > 0 ? t("withSuggestion", { count: suggestedCount }) : null,
            duplicateCount > 0 ? t("possibleDuplicates", { count: duplicateCount }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {/* i18n-ignore: a mode value, not text */}
        {lens === "approve" && suggestedCount > 0 && onApproveAll && (
          <TouchableOpacity
            style={[styles.bulkBtn, { backgroundColor: colors.primary }, bulkBusy && styles.disabled]}
            onPress={onApproveAll}
            disabled={bulkBusy}
          >
            <Icon name="check" size={14} color={colors.primaryForeground} />
            <Text style={[styles.bulkText, { color: colors.primaryForeground }]}>
              {t("approveAll", { count: suggestedCount })}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {rows.map((b) => (
        <RowCard
          key={b.id}
          bank={{ id: b.id, date: b.date, amount: b.amount, currency: b.currency, payee: b.payee }}
          suggestion={suggestionByBank.get(b.id) ?? null}
          duplicate={duplicateByBank.get(b.id) ?? null}
          busy={busyBankId === b.id || bulkBusy}
          onPrimary={() => onPrimary(b.id)}
          onChooseCategory={() => onChooseCategory(b.id)}
          onDelete={() => onDelete(b.id)}
          onLinkExisting={() => onLinkExisting(b.id)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 24,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: { fontSize: 15, fontWeight: "700", marginTop: 4, textAlign: "center" },
  emptySub: { fontSize: 12, textAlign: "center", lineHeight: 18 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 8,
  },
  count: { flex: 1, fontSize: 12 },
  bulkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  bulkText: { fontSize: 12, fontWeight: "700" },
  disabled: { opacity: 0.5 },
});
