import type { LocaleCode } from "@/lib/i18n/locales";
import type en from "../../messages/en.json";

// Typed message keys: `t("nav.dashboard")` fails the typecheck when the key
// isn't in messages/en.json.
declare module "next-intl" {
  interface AppConfig {
    Locale: LocaleCode;
    Messages: typeof en;
  }
}
