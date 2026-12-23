import { useGT, useMessages } from "gt-react-native";

import { isMobileSecretsFeatureEnabled } from "../../features/settings/secret-provider-settings";
import { useSettingsEnvironmentFilter } from "../../features/settings/settings-environment-filter";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { betterT3SettingsSections } from "./betterT3SettingsSections";

type Sections = Parameters<typeof betterT3SettingsSections>[0];

export function useBetterT3Settings() {
  const gt = useGT();
  const resolve = useMessages();
  const translator = useMobileInterfaceTranslator();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  return (sections: Sections) =>
    betterT3SettingsSections(sections, {
      labels: {
        connections: gt`Connections`,
        code: gt`Code`,
        notifications: gt`Notifications`,
        projectOverview: gt`Project overview`,
        projectScripts: gt`Project scripts`,
        apps: gt({ context: "settings row, list of saved agent apps" })`Apps`,
        manageExtensions: gt`Manage extensions`,
        statistics: gt`Costs, tokens & limits`,
        costs: gt`Costs`,
        tokens: gt`Tokens`,
        limits: gt`Limits`,
        secrets: gt`Secrets`,
        updateEverything: gt`Update everything`,
        serverDiagnostics: gt`Server diagnostics`,
      },
      resolve,
      translate: translator.message,
      noServerTargets: selectedTargets.length === 0,
      environmentId: selectedTargets.length === 1 ? selectedTargets[0]!.environmentId : undefined,
      secretsEnabled: isMobileSecretsFeatureEnabled,
    });
}
