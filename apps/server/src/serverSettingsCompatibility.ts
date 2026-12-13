import {
  BetterT3SettingsV1,
  bootstrapBetterT3SettingsV1,
  omitRetiredBetterT3Flags,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const isBetterT3SettingsV1 = Schema.is(BetterT3SettingsV1);

function normalizeBetterT3Compatibility(settings: Readonly<Record<string, unknown>>): unknown {
  const persisted = settings.betterT3Environment;
  if (Object.hasOwn(settings, "betterT3Environment") && !isBetterT3SettingsV1(persisted)) {
    return persisted;
  }
  const bootstrapped = bootstrapBetterT3SettingsV1({
    version: 1,
    initialization: "existing-install-migration",
    persistedSettings: isBetterT3SettingsV1(persisted) ? persisted : null,
    compatibilityFlags: [],
  });
  return { ...bootstrapped, flags: omitRetiredBetterT3Flags(bootstrapped.flags) };
}

function hasRetiredAgentEnhancementSettings(settings: Readonly<Record<string, unknown>>): boolean {
  const persisted = settings.betterT3Environment;
  const agentEnhancement = settings.agentEnhancement;
  return (
    (isBetterT3SettingsV1(persisted) &&
      Object.keys(omitRetiredBetterT3Flags(persisted.flags)).length !==
        Object.keys(persisted.flags).length) ||
    (agentEnhancement !== null &&
      typeof agentEnhancement === "object" &&
      (Object.hasOwn(agentEnhancement, "deepThinking") ||
        Object.hasOwn(agentEnhancement, "cavemanMode")))
  );
}

export function normalizePersistedSettingsCompatibility(input: unknown): unknown {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return input;
  }

  const settings = input as Record<string, unknown>;
  const { enableAssistantStreaming, enableLegacyTokenStreaming, ...canonicalSettings } = settings;
  const nextSettings: Record<string, unknown> = {
    ...canonicalSettings,
    betterT3Environment: normalizeBetterT3Compatibility(settings),
  };
  const legacyLocale = settings.interfaceLanguageSyncRecord;
  if (
    !Object.hasOwn(settings, "interfaceLocaleSyncRecordV1") &&
    legacyLocale !== null &&
    typeof legacyLocale === "object" &&
    !Array.isArray(legacyLocale)
  ) {
    nextSettings.interfaceLocaleSyncRecordV1 = { version: 1, ...legacyLocale };
  }
  if (!Object.hasOwn(settings, "responseStreamingMode")) {
    const legacyStreaming =
      typeof enableLegacyTokenStreaming === "boolean"
        ? enableLegacyTokenStreaming
        : enableAssistantStreaming;
    if (typeof legacyStreaming === "boolean") {
      nextSettings.responseStreamingMode = legacyStreaming ? "token" : "turn";
    }
  }
  return nextSettings;
}

export function persistedSettingsNeedsCompatibilityWrite(input: unknown): boolean {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return false;
  const settings = input as Record<string, unknown>;
  return (
    !Object.hasOwn(settings, "betterT3Environment") ||
    hasRetiredAgentEnhancementSettings(settings) ||
    (Object.hasOwn(settings, "interfaceLanguageSyncRecord") &&
      !Object.hasOwn(settings, "interfaceLocaleSyncRecordV1")) ||
    Object.hasOwn(settings, "enableAssistantStreaming") ||
    Object.hasOwn(settings, "enableLegacyTokenStreaming")
  );
}
