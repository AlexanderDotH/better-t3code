import { resolveInterfaceLocaleSyncRecord } from "@t3tools/client-runtime/interface-language-sync";
import { resolveLocale, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import type { ClientSettings } from "@t3tools/contracts/settings";

import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];

export function resolveWebLanguagePreference(
  settings: Pick<
    ClientSettings,
    "language" | "interfaceLocaleLocalRecordV1" | "interfaceLanguageLocalRecord"
  >,
): string {
  // Legacy synchronized preferences can only express the original three languages or system.
  if (!["en", "de", "fr", SYSTEM_LANGUAGE].includes(settings.language)) return settings.language;
  return (
    resolveInterfaceLocaleSyncRecord({
      localeRecord: settings.interfaceLocaleLocalRecordV1,
      legacyRecord: settings.interfaceLanguageLocalRecord,
    })?.preference ?? settings.language
  );
}

export function resolveWebLocaleSelection(
  language: string,
  browserLocales: ReadonlyArray<string>,
  // Packaged desktop pins `navigator.languages` to en-US; the OS list matches the native menus.
  systemLocales: ReadonlyArray<string> = [],
) {
  const catalogLocale = resolveLocale(
    language,
    systemLocales.length > 0 ? systemLocales : browserLocales,
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  // Undefined formats with the host locale: "system", and English over a regional English browser.
  const keepEnglishRegion =
    language === DEFAULT_LOCALE && /^en(?:-|$)/i.test(browserLocales[0] ?? "");
  const formattingLocale = language === catalogLocale && !keepEnglishRegion ? language : undefined;
  return { catalogLocale, formattingLocale };
}
