import {
  chatVisualModeToLegacyRecord,
  isProviderAvailable,
  isUnconfiguredDefaultInstanceEnabled,
  ModelSelection,
  omitRetiredBetterT3Flags,
  type ProjectChatSettings,
  type ProjectId,
  ProviderInstanceId,
  resolveChatVisualModeRecord,
  resolveProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { createModelSelection } from "../model.ts";

/** @deprecated Read `resolveProjectSettings(...).settings.enableAgentBrowserAccess`. */
export function resolveProjectAgentBrowserAccess(
  settings: Pick<
    ServerSettings,
    "enableAgentBrowserAccess" | "projectAgentBrowserAccessOverrides" | "projectSettingsOverrides"
  >,
  projectId: ProjectId,
): boolean {
  return (
    settings.projectSettingsOverrides[projectId]?.enableAgentBrowserAccess ??
    settings.projectAgentBrowserAccessOverrides[projectId] ??
    settings.enableAgentBrowserAccess
  );
}

/** @deprecated Read `resolveProjectSettings(...).settings.defaultAutoPull`. */
export function resolveProjectAutoPull(
  settings: Pick<
    ServerSettings,
    "defaultAutoPull" | "projectAutoPullOverrides" | "projectSettingsOverrides"
  >,
  projectId: ProjectId,
  legacyAutoPull: boolean | undefined,
): boolean {
  // Existing opt-ins stay enabled until explicitly overridden or reset.
  return (
    settings.projectSettingsOverrides[projectId]?.defaultAutoPull ??
    settings.projectAutoPullOverrides[projectId] ??
    (legacyAutoPull === true || settings.defaultAutoPull)
  );
}

export function isProviderInstanceEnabled(settings: ServerSettings, instanceId: string): boolean {
  const instance = settings.providerInstances[ProviderInstanceId.make(instanceId)];
  if (instance !== undefined) return resolveProviderInstanceEnabled(instance);
  const legacyDriver = settings.providers;
  return Object.hasOwn(legacyDriver, instanceId)
    ? Object.entries(legacyDriver).some(([driver, value]) => driver === instanceId && value.enabled)
    : isUnconfiguredDefaultInstanceEnabled(ProviderInstanceId.make(instanceId));
}

export const betterT3VoiceTranslationModelSelection =
  (
    isModelSelectionProviderEnabled: (
      settings: ServerSettings,
      selection: ModelSelection,
    ) => boolean,
  ) =>
  (settings: ServerSettings, providers?: ReadonlyArray<ServerProvider>): ModelSelection => {
    const selection = settings.voiceTranslationModelSelection;
    if (!selection || !isModelSelectionProviderEnabled(settings, selection)) {
      return settings.textGenerationModelSelection;
    }
    if (providers === undefined) {
      return selection;
    }

    const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
    return provider?.enabled === true && isProviderAvailable(provider)
      ? selection
      : settings.textGenerationModelSelection;
  };

type OptionValues = ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;

interface UpstreamMerges {
  readonly mergeModelSelectionOptionsById: (input: {
    current: OptionValues | undefined;
    patch: OptionValues | undefined;
  }) => OptionValues | undefined;
  readonly mergeSettingsEntries: <Value>(
    current: Readonly<Record<string, Value>>,
    patch: Readonly<Record<string, Value | null>>,
  ) => Record<string, Value>;
}

type ModelSelectionPatch = NonNullable<ServerSettingsPatch["textGenerationModelSelection"]>;

function shouldReplaceModelSelection(patch: ModelSelectionPatch | undefined): boolean {
  return Boolean(patch && (patch.instanceId !== undefined || patch.model !== undefined));
}

function applyModelSelectionPatch(
  current: ModelSelection,
  patch: ModelSelectionPatch,
  mergeModelSelectionOptionsById: UpstreamMerges["mergeModelSelectionOptionsById"],
): ModelSelection {
  const instanceId = patch.instanceId ?? current.instanceId;
  const model = patch.model ?? current.model;
  const options = shouldReplaceModelSelection(patch)
    ? patch.options
    : mergeModelSelectionOptionsById({ current: current.options, patch: patch.options });
  return createModelSelection(instanceId, model, options);
}

const sameProjectDefaultModel = Schema.toEquivalence(
  Schema.UndefinedOr(Schema.NullOr(ModelSelection)),
);

function applyProjectChatSettingsPatch(
  current: ServerSettings,
  patch: ServerSettingsPatch,
  mergeSettingsEntries: UpstreamMerges["mergeSettingsEntries"],
): ServerSettings["projectChatSettings"] {
  if (patch.projectSettingsOverrides === undefined && patch.projectChatSettings === undefined) {
    return current.projectChatSettings;
  }
  const entries: Record<string, ProjectChatSettings> = { ...current.projectChatSettings };
  for (const [projectId, overrides] of Object.entries(patch.projectSettingsOverrides ?? {})) {
    const previous = current.projectSettingsOverrides[projectId as ProjectId];
    const resetModel = !sameProjectDefaultModel(
      previous?.defaultModelSelection,
      overrides?.defaultModelSelection,
    );
    const resetRuntime = previous?.defaultRuntimeMode !== overrides?.defaultRuntimeMode;
    if (!resetModel && !resetRuntime) continue;

    const remembered = { ...entries[projectId] };
    if (resetModel) delete remembered.modelSelection;
    if (resetRuntime) delete remembered.runtimeMode;
    // Keep an empty entry so clients do not bootstrap stale choices from old threads.
    entries[projectId] = remembered;
  }
  return patch.projectChatSettings === undefined
    ? entries
    : mergeSettingsEntries(entries, patch.projectChatSettings);
}

type LegacyLocaleRecord = ServerSettings["interfaceLanguageSyncRecord"];
type LocaleRecordV1 = ServerSettings["interfaceLocaleSyncRecordV1"];

function syncRecordIsNewer(
  candidate: { readonly updatedAt: number; readonly updateId: string },
  current: { readonly updatedAt: number; readonly updateId: string } | undefined,
): boolean {
  if (current === undefined) return true;
  if (candidate.updatedAt !== current.updatedAt) return candidate.updatedAt > current.updatedAt;
  return candidate.updateId > current.updateId;
}

function resolveChatVisualModePatch(
  current: ServerSettings,
  patch: {
    readonly chatVisualModeSyncRecord: ServerSettings["chatVisualModeSyncRecord"];
    readonly chatVisualModeSyncRecordV2: ServerSettings["chatVisualModeSyncRecordV2"];
  },
): Pick<ServerSettings, "chatVisualModeSyncRecord" | "chatVisualModeSyncRecordV2"> {
  if (
    patch.chatVisualModeSyncRecord === undefined &&
    patch.chatVisualModeSyncRecordV2 === undefined
  ) {
    return {};
  }
  const legacy =
    patch.chatVisualModeSyncRecord !== undefined &&
    syncRecordIsNewer(patch.chatVisualModeSyncRecord, current.chatVisualModeSyncRecord)
      ? patch.chatVisualModeSyncRecord
      : current.chatVisualModeSyncRecord;
  const incomingV2 = patch.chatVisualModeSyncRecordV2;
  const currentV2 = current.chatVisualModeSyncRecordV2;
  // A client may have promoted the Current mirror before learning its Better T3 source.
  const restoresBetterT3 =
    incomingV2?.mode === "better-t3" &&
    currentV2?.mode === "current" &&
    incomingV2.updatedAt === currentV2.updatedAt &&
    incomingV2.updateId === currentV2.updateId;
  const v2 =
    incomingV2 !== undefined && (syncRecordIsNewer(incomingV2, currentV2) || restoresBetterT3)
      ? incomingV2
      : currentV2;
  const record = resolveChatVisualModeRecord(legacy, v2);
  if (record === null) return {};
  return {
    chatVisualModeSyncRecord: chatVisualModeToLegacyRecord(record),
    // Keep legacy writes distinct so a later V2 record can supersede its own mirror.
    ...(v2 === undefined ? {} : { chatVisualModeSyncRecordV2: v2 }),
  };
}

function resolveInterfaceLocalePatch(
  current: ServerSettings,
  patch: {
    readonly interfaceLanguageSyncRecord: LegacyLocaleRecord;
    readonly interfaceLocaleSyncRecordV1: LocaleRecordV1;
  },
): Partial<Pick<ServerSettings, "interfaceLanguageSyncRecord" | "interfaceLocaleSyncRecordV1">> {
  if (patch.interfaceLocaleSyncRecordV1 !== undefined) {
    const nextV1 = patch.interfaceLocaleSyncRecordV1;
    if (!syncRecordIsNewer(nextV1, current.interfaceLocaleSyncRecordV1)) {
      return {
        ...(current.interfaceLanguageSyncRecord === undefined
          ? {}
          : { interfaceLanguageSyncRecord: current.interfaceLanguageSyncRecord }),
        ...(current.interfaceLocaleSyncRecordV1 === undefined
          ? {}
          : { interfaceLocaleSyncRecordV1: current.interfaceLocaleSyncRecordV1 }),
      };
    }
    if (nextV1.preference === "fr") {
      return {
        ...(current.interfaceLanguageSyncRecord === undefined
          ? {}
          : { interfaceLanguageSyncRecord: current.interfaceLanguageSyncRecord }),
        interfaceLocaleSyncRecordV1: nextV1,
      };
    }
    return {
      interfaceLanguageSyncRecord: {
        preference: nextV1.preference,
        updatedAt: nextV1.updatedAt,
        updateId: nextV1.updateId,
      },
      interfaceLocaleSyncRecordV1: nextV1,
    };
  }

  const legacy = patch.interfaceLanguageSyncRecord;
  if (legacy === undefined) {
    return {
      ...(current.interfaceLanguageSyncRecord === undefined
        ? {}
        : { interfaceLanguageSyncRecord: current.interfaceLanguageSyncRecord }),
      ...(current.interfaceLocaleSyncRecordV1 === undefined
        ? {}
        : { interfaceLocaleSyncRecordV1: current.interfaceLocaleSyncRecordV1 }),
    };
  }
  const nextLegacy = syncRecordIsNewer(legacy, current.interfaceLanguageSyncRecord)
    ? legacy
    : current.interfaceLanguageSyncRecord;
  const nextV1 = syncRecordIsNewer(legacy, current.interfaceLocaleSyncRecordV1)
    ? { version: 1 as const, ...legacy }
    : current.interfaceLocaleSyncRecordV1;
  return {
    ...(nextLegacy === undefined ? {} : { interfaceLanguageSyncRecord: nextLegacy }),
    ...(nextV1 === undefined ? {} : { interfaceLocaleSyncRecordV1: nextV1 }),
  };
}

/**
 * Takes the fork's settings out of a patch. Upstream merges `patch` into `current`; `replacements`
 * are the values that must not go through its deep merge.
 */
export function betterT3ServerSettingsPatch(
  settings: ServerSettings,
  rawPatch: ServerSettingsPatch,
  { mergeModelSelectionOptionsById, mergeSettingsEntries }: UpstreamMerges,
) {
  const {
    betterT3Environment,
    enableAssistantStreaming,
    enableLegacyTokenStreaming,
    responseStreamingMode,
    chatVisualModeSyncRecord,
    chatVisualModeSyncRecordV2,
    interfaceLanguageSyncRecord,
    interfaceLocaleSyncRecordV1,
    mcpServerProviders,
    speechTranscription,
    projectChatSettings: _projectChatSettings,
    ...patch
  } = rawPatch;
  const {
    enableAssistantStreaming: _formerAssistantStreaming,
    enableLegacyTokenStreaming: _formerTokenStreaming,
    ...current
  } = settings;
  const legacyStreamingChoice = enableLegacyTokenStreaming ?? enableAssistantStreaming;
  const nextStreamingMode =
    responseStreamingMode ??
    (legacyStreamingChoice === undefined ? undefined : legacyStreamingChoice ? "token" : "turn");
  const { assemblyAi: assemblyAiPatch, ...speechPatch } = speechTranscription ?? {};
  return {
    current,
    patch: {
      ...patch,
      ...(speechTranscription === undefined ? {} : { speechTranscription: speechPatch }),
      ...(nextStreamingMode === undefined ? {} : { responseStreamingMode: nextStreamingMode }),
    },
    replacements: (next: ServerSettings) => ({
      ...(assemblyAiPatch !== undefined
        ? {
            speechTranscription: {
              ...next.speechTranscription,
              assemblyAi: {
                ...settings.speechTranscription.assemblyAi,
                ...assemblyAiPatch,
                apiKey: {
                  ...settings.speechTranscription.assemblyAi.apiKey,
                  ...assemblyAiPatch.apiKey,
                },
                projectOverrides: mergeSettingsEntries(
                  settings.speechTranscription.assemblyAi.projectOverrides,
                  assemblyAiPatch.projectOverrides ?? {},
                ),
              },
            },
          }
        : {}),
      ...(betterT3Environment !== undefined
        ? {
            betterT3Environment: {
              ...settings.betterT3Environment,
              flags: omitRetiredBetterT3Flags({
                ...settings.betterT3Environment.flags,
                ...betterT3Environment.flags,
              }),
            },
          }
        : {}),
      ...resolveInterfaceLocalePatch(settings, {
        interfaceLanguageSyncRecord,
        interfaceLocaleSyncRecordV1,
      }),
      ...resolveChatVisualModePatch(settings, {
        chatVisualModeSyncRecord,
        chatVisualModeSyncRecordV2,
      }),
      projectChatSettings: applyProjectChatSettingsPatch(settings, rawPatch, mergeSettingsEntries),
      ...(mcpServerProviders !== undefined || rawPatch.mcpServers !== undefined
        ? {
            mcpServerProviders: mergeSettingsEntries(settings.mcpServerProviders, {
              ...mcpServerProviders,
              ...Object.fromEntries(
                Object.entries(rawPatch.mcpServers ?? {})
                  .filter(([, server]) => server === null)
                  .map(([name]) => [name, null]),
              ),
            }),
          }
        : {}),
      ...(rawPatch.contextCompactionModelSelection !== undefined
        ? { contextCompactionModelSelection: rawPatch.contextCompactionModelSelection }
        : {}),
      ...(rawPatch.fetchModelSelection !== undefined
        ? { fetchModelSelection: rawPatch.fetchModelSelection }
        : {}),
      ...(rawPatch.voiceTranslationModelSelection !== undefined
        ? { voiceTranslationModelSelection: rawPatch.voiceTranslationModelSelection }
        : {}),
      ...(rawPatch.mcp?.servers !== undefined
        ? { mcp: { ...next.mcp, servers: rawPatch.mcp.servers } }
        : {}),
      ...(rawPatch.skills?.disabledSkillIds !== undefined
        ? { skills: { ...next.skills, disabledSkillIds: rawPatch.skills.disabledSkillIds } }
        : {}),
      ...(rawPatch.parallelPlanReviewModelSelection !== undefined
        ? {
            parallelPlanReviewModelSelection: applyModelSelectionPatch(
              settings.parallelPlanReviewModelSelection,
              rawPatch.parallelPlanReviewModelSelection,
              mergeModelSelectionOptionsById,
            ),
          }
        : {}),
    }),
  };
}
