import { SyncedSettingReset } from "./components/SyncedSettingReset";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGT } from "gt-react-native";
import { useLanguagePreference } from "../../i18n/I18nProvider";
import { SYSTEM_LANGUAGE, nativeLanguageName } from "@t3tools/client-runtime/locales";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";

/** General's row that opens the language picker, showing the current choice. */
export function LanguageSettingsSection() {
  const gt = useGT();
  const language = useLanguagePreference();
  return (
    <SettingsSection>
      <SettingsRow
        icon="globe"
        label={gt`Language`}
        value={
          SUPPORTED_LOCALES.includes(language) ? nativeLanguageName(language) : gt`System default`
        }
        target="SettingsLanguage"
      />
    </SettingsSection>
  );
}

export function SettingsLanguageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { interfaceLanguage } = useAppearancePreferences();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const language = useLanguagePreference();
  const syncStatus = [
    ...(interfaceLanguage.isSyncing ? [gt`Syncing with connected servers…`] : []),
    ...(interfaceLanguage.failedEnvironmentLabels.length > 0
      ? [
          gt`Couldn’t sync to ${{ environments: interfaceLanguage.failedEnvironmentLabels.join(", ") }}. Retrying automatically.`,
        ]
      : []),
    ...(interfaceLanguage.unsupportedEnvironmentLabels.length > 0
      ? [
          gt`Update ${{ environments: interfaceLanguage.unsupportedEnvironmentLabels.join(", ") }} to synchronize this setting.`,
        ]
      : []),
    ...(interfaceLanguage.deferredEnvironmentLabels.length > 0
      ? [
          gt`Waiting for ${{ environments: interfaceLanguage.deferredEnvironmentLabels.join(", ") }} to reconnect.`,
        ]
      : []),
  ];
  const options = [
    { language: SYSTEM_LANGUAGE, label: gt`System default` },
    ...SUPPORTED_LOCALES.map((locale) => ({ language: locale, label: nativeLanguageName(locale) })),
  ];

  return (
    <SettingsScreen title={gt`Language`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          {options.map((option, index) => (
            <SettingsChoiceRow
              key={option.language}
              label={option.label}
              selected={preferencesReady && language === option.language}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                const language = option.language;
                void savePreferences({ language });
                if (
                  language === "system" ||
                  language === "en" ||
                  language === "de" ||
                  language === "fr"
                ) {
                  interfaceLanguage.setPreference(language);
                }
              }}
            />
          ))}
          {language !== SYSTEM_LANGUAGE ? (
            <SyncedSettingReset
              label={gt`Language`}
              disabled={!preferencesReady}
              keys={["interfaceLocaleSyncRecordV1", "interfaceLanguageSyncRecord"]}
              status={interfaceLanguage}
              onReset={() => {
                void savePreferences({ language: SYSTEM_LANGUAGE });
                interfaceLanguage.setPreference(SYSTEM_LANGUAGE);
              }}
            />
          ) : null}
        </SettingsSection>
        {syncStatus.length > 0 ? (
          <View className="gap-1 px-2">
            {syncStatus.map((message) => (
              <AppText key={message} className="text-sm text-foreground-muted">
                {message}
              </AppText>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}
