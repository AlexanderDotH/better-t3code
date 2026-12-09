import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { nativeLanguageName, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import { resolveWebLanguagePreference, SUPPORTED_LOCALES } from "../../i18n/locales";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  interfaceLanguageSyncStatusText,
  isInterfaceLanguagePreference,
  useInterfaceLanguage,
  useInterfaceLanguageSyncStatus,
  useSetInterfaceLanguagePreference,
} from "../../interfaceLanguageSync";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function InterfaceLanguageSettings({ standard = false }: { standard?: boolean }) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const language = useClientSettings(resolveWebLanguagePreference);
  const preference = SUPPORTED_LOCALES.includes(language) ? language : SYSTEM_LANGUAGE;
  const setLegacyPreference = useSetInterfaceLanguagePreference();
  const locale = useInterfaceLanguage();
  const syncStatus = useInterfaceLanguageSyncStatus();
  const syncMessage = interfaceLanguageSyncStatusText(locale.language, syncStatus);
  const title = standard ? setting("language").title : gt`Interface language`;
  const setPreference = (value: string) => {
    void updateClientSettings({ language: value });
    if (isInterfaceLanguagePreference(value)) setLegacyPreference(value);
  };
  return (
    <SettingsRow
      id={standard ? setting("language").id : "interface-language"}
      title={title}
      description={syncMessage ?? gt`System default follows your browser or OS language.`}
      resetAction={
        preference !== DEFAULT_CLIENT_SETTINGS.language ? (
          <SettingResetButton
            ariaLabel={gt`Reset language to default`}
            onClick={() => setPreference(DEFAULT_CLIENT_SETTINGS.language)}
          />
        ) : null
      }
      control={
        <Select
          value={preference}
          onValueChange={(value) => {
            if (
              value === SYSTEM_LANGUAGE ||
              (typeof value === "string" && SUPPORTED_LOCALES.includes(value))
            ) {
              setPreference(value);
            }
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={title}>
            <SelectValue>
              {preference === SYSTEM_LANGUAGE ? gt`System default` : nativeLanguageName(preference)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={SYSTEM_LANGUAGE}>
              {gt`System default`}
            </SelectItem>
            {SUPPORTED_LOCALES.map((value) => (
              <SelectItem hideIndicator key={value} value={value}>
                {nativeLanguageName(value)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
