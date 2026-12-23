import { resolveInterfaceLocaleSyncRecord } from "@t3tools/client-runtime/interface-language-sync";
import {
  bootstrapBetterT3SettingsV1,
  type BetterT3CompatibilityFlagV1,
  type ClientSettings,
} from "@t3tools/contracts";

const compatibilityFlags = (
  document: Readonly<Record<string, unknown>>,
  settings: ClientSettings,
): ReadonlyArray<BetterT3CompatibilityFlagV1> => {
  const flags: BetterT3CompatibilityFlagV1[] = [];
  const add = (
    key: keyof ClientSettings,
    featureId: BetterT3CompatibilityFlagV1["featureId"],
    enabled: boolean,
  ) => {
    if (Object.hasOwn(document, key)) flags.push({ featureId, enabled });
  };
  add("legacySidebarEnabled", "chat.classicSidebar", settings.legacySidebarEnabled);
  add("experimentalFetch", "agent.fetch", settings.experimentalFetch);
  add(
    "experimentalParallelPlanImplementation",
    "agent.parallelPlanImplementation",
    settings.experimentalParallelPlanImplementation,
  );
  add("planModeEnabled", "agent.planMode", settings.planModeEnabled);
  add("improvePromptBeforeSend", "agent.promptImprovement", settings.improvePromptBeforeSend);
  add(
    "showExpandedComposerControls",
    "agent.expandedComposerControls",
    settings.showExpandedComposerControls,
  );
  add("showReasoning", "agent.reasoningVisibility", settings.showReasoning);
  return flags;
};

/**
 * Finishes decoded client settings for Better T3: the language falls back to the interface
 * language record, and the device flags are bootstrapped from what the stored document holds.
 * `persisted` is the settings object as stored, before defaults were filled in.
 */
export function withBetterT3ClientSettings(
  settings: ClientSettings,
  persisted: Readonly<Record<string, unknown>>,
): ClientSettings {
  return {
    ...settings,
    language: Object.hasOwn(persisted, "language")
      ? settings.language
      : (resolveInterfaceLocaleSyncRecord({
          localeRecord: settings.interfaceLocaleLocalRecordV1,
          legacyRecord: settings.interfaceLanguageLocalRecord,
        })?.preference ?? settings.language),
    betterT3Device: bootstrapBetterT3SettingsV1({
      version: 1,
      initialization: "existing-install-migration",
      persistedSettings: Object.hasOwn(persisted, "betterT3Device")
        ? settings.betterT3Device
        : null,
      compatibilityFlags: compatibilityFlags(persisted, settings),
    }),
  };
}
