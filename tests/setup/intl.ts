/**
 * Vitest setup (docs/localization.md): components that call next-intl's
 * hooks render with the real English catalog, without each test wrapping
 * them in a NextIntlClientProvider. So a component test that asserts English
 * text keeps passing once its strings move into messages/en.json.
 */
import { vi } from "vitest";
import en from "../../messages/en.json";

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>();
  const translator = (namespace?: string) =>
    actual.createTranslator({ locale: "en", messages: en, namespace } as Parameters<typeof actual.createTranslator>[0]);
  return {
    ...actual,
    useTranslations: (namespace?: string) => translator(namespace),
    useLocale: () => "en",
    useMessages: () => en,
  };
});
