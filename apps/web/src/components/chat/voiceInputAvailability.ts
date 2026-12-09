import { resolveBetterT3FeatureFlag, type ServerConfig } from "@t3tools/contracts";

export function resolveAssemblyAiVoiceInputAvailability(input: {
  readonly featureEnabled: boolean;
  readonly environmentSettingsVersion: number | undefined;
  readonly apiKeyConfigured: boolean;
}): { readonly available: boolean; readonly configured: boolean } {
  const available = input.featureEnabled && (input.environmentSettingsVersion ?? 0) >= 1;
  return { available, configured: available && input.apiKeyConfigured };
}

export function environmentOffersAssemblyAi(
  config: Pick<ServerConfig, "environment" | "settings"> | null | undefined,
): boolean {
  // Only Better T3 servers advertise a settings version, so only they carry AssemblyAI settings.
  const environmentSettingsVersion = config?.environment.capabilities.environmentSettingsVersion;
  if (!config || environmentSettingsVersion === undefined) return false;
  const apiKey = config.settings.speechTranscription.assemblyAi.apiKey;
  return resolveAssemblyAiVoiceInputAvailability({
    featureEnabled: resolveBetterT3FeatureFlag(
      config.settings.betterT3Environment,
      "voice.assemblyAi",
    ),
    environmentSettingsVersion,
    apiKeyConfigured: apiKey.value.trim().length > 0 || apiKey.valueRedacted === true,
  }).configured;
}
