import React, { useState, useEffect, useMemo } from "react";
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
import { CATEGORY_TYPES } from "../lib/constants";
import { categoryFormFromCategory } from "../lib/edit-prefill";
import type { Category } from "../../../shared/types";
import type { MoreStackParamList } from "../navigation/MoreStack";
import { useT } from "../i18n";

type CategoryType = "E" | "I" | "R";

export default function AddCategoryScreen() {
  const { colors } = useTheme();
  const t = useT("addCategory");
  const tc = useT("common");
  const navigation = useNavigation<{ goBack: () => void }>();
  const route = useRoute<RouteProp<MoreStackParamList, "AddCategory">>();
  const editCategory = route.params?.category ?? null;
  const isEdit = !!editCategory;
  const init = useMemo(() => categoryFormFromCategory(editCategory), [editCategory]);

  const [name, setName] = useState(init.name);
  const [type, setType] = useState<CategoryType>(init.type);
  const [group, setGroup] = useState(init.group);
  const [note, setNote] = useState(init.note);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Existing categories drive the group suggestions. `group` is a plaintext
  // column (not encrypted), so values are usable directly. `customGroup` toggles
  // the free-text input that lets the user create a brand-new group.
  const [categories, setCategories] = useState<Category[]>([]);
  const [customGroup, setCustomGroup] = useState(false);

  useEffect(() => {
    endpoints
      .getCategories()
      .then((res) => {
        if (res.success) {
          setCategories(res.data);
          // No categories yet → nothing to pick from, start in "new group" mode.
          if (res.data.length === 0) setCustomGroup(true);
        } else {
          logger.warn("add-category", "categories fetch failed", { error: res.error });
          setCustomGroup(true);
        }
      })
      .catch((e) => {
        const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        logger.error("add-category", "categories load threw", { detail });
        setCustomGroup(true);
      });
  }, []);

  // Suggest groups that already exist for the selected category type.
  const existingGroups = useMemo(
    () =>
      [...new Set(categories.filter((c) => c.type === type).map((c) => c.group).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b)
      ),
    [categories, type]
  );

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert(tc("error"), t("nameRequired"));
      return;
    }
    if (!group.trim()) {
      Alert.alert(tc("error"), t("groupRequired"));
      return;
    }
    setSaving(true);
    try {
      const fields = {
        name: name.trim(),
        type,
        group: group.trim(),
        note: note.trim() || undefined,
      };
      const res =
        isEdit && editCategory
          ? await endpoints.updateCategory({ id: editCategory.id, ...fields })
          : await endpoints.createCategory(fields);
      if (res.success) {
        logger.info("add-category", isEdit ? "category updated" : "category created", { type });
        navigation.goBack();
      } else {
        logger.warn("add-category", "save rejected", { error: res.error });
        Alert.alert(tc("error"), "error" in res ? res.error : t("saveFailed"));
      }
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      logger.error("add-category", "save threw", { detail });
      Alert.alert(tc("error"), t("cannotConnect"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!editCategory) return;
    Alert.alert(t("deleteTitle"), t("deleteBody"), [
      { text: tc("cancel"), style: "cancel" },
      {
        text: tc("delete"),
        style: "destructive",
        onPress: async () => {
          setDeleting(true);
          try {
            const res = await endpoints.deleteCategory(editCategory.id);
            if (res.success) {
              logger.info("add-category", "category deleted", { id: editCategory.id });
              navigation.goBack();
            } else {
              // 409 when transactions still reference it — surface the message
              // ("Cannot delete: N transactions reference this category").
              logger.warn("add-category", "delete rejected", { error: res.error });
              Alert.alert(t("deleteFailedTitle"), res.error || t("deleteFailedBody"));
            }
          } catch (e) {
            const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
            logger.error("add-category", "delete threw", { detail });
            Alert.alert(tc("error"), t("cannotConnect"));
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        // i18n-ignore: keyboard behavior value
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backBtn, { color: colors.primary }]}>{tc("cancel")}</Text>
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {isEdit ? t("editTitle") : t("addTitle")}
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

            {/* Type */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("typeLabel")}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={fieldStyles.chipRow}>
                {CATEGORY_TYPES.map((opt) => {
                  const active = opt.value === type;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      onPress={() => setType(opt.value)}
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
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Group — pick an existing group or create a new one (required) */}
            <View style={fieldStyles.container}>
              <Text style={[fieldStyles.label, { color: colors.mutedForeground }]}>{t("groupLabel")}</Text>
              <View style={fieldStyles.groupChips}>
                {existingGroups.map((g) => {
                  const active = !customGroup && group === g;
                  return (
                    <TouchableOpacity
                      key={g}
                      onPress={() => {
                        setCustomGroup(false);
                        setGroup(g);
                      }}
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
                      >
                        {g}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  onPress={() => {
                    setCustomGroup(true);
                    setGroup("");
                  }}
                  style={[
                    fieldStyles.chip,
                    {
                      backgroundColor: customGroup ? colors.primary : colors.secondary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      fieldStyles.chipText,
                      { color: customGroup ? colors.primaryForeground : colors.foreground },
                    ]}
                  >
                    {t("newGroup")}
                  </Text>
                </TouchableOpacity>
              </View>
              {customGroup && (
                <TextInput
                  style={[
                    fieldStyles.input,
                    { marginTop: 10, color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.border },
                  ]}
                  value={group}
                  onChangeText={setGroup}
                  placeholder={t("groupPlaceholder")}
                  placeholderTextColor={colors.mutedForeground}
                />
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
                <Text style={[styles.deleteText, { color: colors.destructive }]}>
                  {t("deleteButton")}
                </Text>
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
  groupChips: { flexDirection: "row", flexWrap: "wrap", rowGap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginEnd: 8,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
});
