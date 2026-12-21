/** Settings pages a Settings row opens. */
export const SETTINGS_PAGE_TARGETS = [
  "SettingsBetterT3",
  "SettingsAgents",
  "SettingsProjects",
  "SettingsBetterT3ResourceDiagnostics",
  "SettingsBetterT3TranscriptPortability",
  "SettingsEnvironments",
  "SettingsSecrets",
  "SettingsNotifications",
  "SettingsThreads",
  "SettingsAbout",
  "SettingsArchive",
  "SettingsAppearance",
  "SettingsLanguage",
  "SettingsNavigation",
  "SettingsThreadRows",
  "SettingsOrganization",
  "SettingsProjectOverview",
  "SettingsEnvironmentSourceControl",
  "SettingsWorktrees",
  "SettingsDevices",
  "SettingsDiffs",
  "SettingsProjectScripts",
  "SettingsLabs",
  "SettingsEnvironmentMaintenance",
  "SettingsProviderAccounts",
  "SettingsKeyboard",
  "SettingsVoice",
  "SettingsFollowUp",
  "SettingsScheduledTasks",
  "SettingsProjectGrouping",
  "SettingsClientStorage",
  "SettingsDiagnostics",
  "SettingsServerDiagnostics",
  "SettingsUpdateEverything",
  "SettingsOpenSourceLicenses",
  "SettingsUsage",
  "SettingsApps",
  "SettingsExtensions",
] as const;

export type SettingsPageTarget = (typeof SETTINGS_PAGE_TARGETS)[number];

export type SettingsLegalDocumentTarget = "SettingsLegal";

const mergedPages: ReadonlyMap<string, SettingsPageTarget> = new Map([
  ["general", "SettingsOrganization"],
  ["appearance", "SettingsAppearance"],
  ["chat", "SettingsFollowUp"],
  ["voice", "SettingsVoice"],
]);

export function mergedSettingsPage(category: string) {
  return mergedPages.get(category);
}

export function settingsIndexRowId(
  route: { readonly name: string; readonly params?: object } | null | undefined,
): string | null {
  if (!route) return null;
  if (route.name === "SettingsProjectGrouping") return "SettingsOrganization";
  if (
    route.name === "SettingsEnvironmentNewThreads" ||
    route.name === "SettingsEnvironmentAgentBehavior"
  )
    return "SettingsThreads";
  if (route.name === "SettingsBetterT3Category") {
    const category = (route.params as { readonly category?: unknown } | undefined)?.category;
    if (typeof category === "string")
      return mergedSettingsPage(category) ?? `${route.name}:${category}`;
  }
  return route.name;
}
