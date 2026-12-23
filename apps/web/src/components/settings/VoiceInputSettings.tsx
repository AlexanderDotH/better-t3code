import { msg } from "gt-react";
import { m } from "../../betterT3/messages";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useAtomValue } from "@effect/atom-react";
import {
  resolveAssemblyAiVoiceSettings,
  type AssemblyAiVoiceSettings,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { resolveVoiceTranslationModelSelection } from "@t3tools/shared/serverSettings";
import { useState, type ReactNode } from "react";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { toastManager } from "../ui/toast";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import {
  getCustomModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../../modelSelection";
import {
  isProviderInstancePickerReady,
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  sortProviderInstanceEntries,
} from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { SettingResetButton, SettingsRow, SettingsSearchTarget } from "./settingsLayout";
import { BetterT3SettingsSubgroup } from "./BetterT3SettingsSubgroup";
import { AssemblyAiVoiceSettingsForm } from "./AssemblyAiVoiceSettingsForm";
import { useSettingsMutation } from "./useSettingsMutation";

const EMPTY_SECRET_VALUE = { value: "", valueRedacted: false };

function useVoiceOptions(environmentId: EnvironmentId, disabled: boolean, projectId?: ProjectId) {
  const settings = useEnvironmentSettings(environmentId);
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const supportsOptions =
    config?.environment.capabilities.supportsSpeechDictationProcessing === true;
  const assemblyAi = settings.speechTranscription.assemblyAi;
  const needsModels = projectId === undefined || Boolean(assemblyAi.projectOverrides[projectId]);
  const modelsQuery = useEnvironmentQuery(
    needsModels && supportsOptions && !disabled
      ? serverEnvironment.assemblyAiModelsQuery({ environmentId, input: {} })
      : null,
  );
  const models = modelsQuery.data?.models ?? [];
  const modelsState: "loading" | "error" | "ready" = modelsQuery.error
    ? "error"
    : modelsQuery.isPending
      ? "loading"
      : "ready";
  const persistVoiceOptions = useStableCallback(
    async (voice: AssemblyAiVoiceSettings | null): Promise<boolean> => {
      if (disabled || !supportsOptions) return false;
      const result = await saveSettings({
        environmentId,
        input: {
          patch: {
            speechTranscription: {
              assemblyAi: projectId
                ? { projectOverrides: { [projectId]: voice } }
                : { voice: voice ?? assemblyAi.voice },
            },
          },
        },
      });
      return result._tag === "Success";
    },
  );

  const serverProviders = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const defaultModelSelection = resolveAppModelSelectionState(settings, serverProviders);
  const modelInstanceEntries = sortProviderInstanceEntries(
    applyProviderInstanceSettings(deriveProviderInstanceEntries(serverProviders), settings, null),
  );
  const cleanupModelPicker = {
    fallbackSelection: defaultModelSelection,
    instanceEntries: modelInstanceEntries,
    optionsByInstance: getCustomModelOptionsByInstance(
      settings,
      serverProviders,
      undefined,
      undefined,
      "text-generation",
    ),
  };
  return {
    settings,
    config,
    supportsOptions,
    assemblyAi,
    saveSettings,
    modelsQuery,
    models,
    modelsState,
    persistVoiceOptions,
    serverProviders,
    cleanupModelPicker,
  };
}

export function ProjectVoiceOptions({
  environmentId,
  projectId,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly disabled: boolean;
}) {
  const translate = useInterfaceTranslator().message;
  const {
    config,
    supportsOptions,
    assemblyAi,
    models,
    modelsState,
    cleanupModelPicker,
    persistVoiceOptions,
  } = useVoiceOptions(environmentId, disabled, projectId);
  const [failed, setFailed] = useState(false);
  const changeOverride = useSettingsMutation({
    mutationFn: (voice: AssemblyAiVoiceSettings | null) => persistVoiceOptions(voice),
    onMutate: () => setFailed(false),
    onError: () => setFailed(true),
    onSuccess: (saved) => setFailed(!saved),
  });
  if (!supportsOptions) return null;
  const customized = Boolean(assemblyAi.projectOverrides[projectId]);
  return (
    <div className="space-y-3 border-t border-border/60 pt-4">
      <h4 className="text-sm font-medium">{translate("settings.voice.options.project")}</h4>
      {!customized && (
        <p className="text-xs text-muted-foreground">
          {translate("settings.voice.options.inherited")}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || changeOverride.isPending}
        onClick={() => changeOverride.mutate(customized ? null : assemblyAi.voice)}
      >
        {translate(
          customized ? "settings.voice.options.inherit" : "settings.voice.options.override",
        )}
      </Button>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {translate("settings.voice.options.saveFailed")}
        </p>
      )}
      {customized && (
        <AssemblyAiVoiceSettingsForm
          environmentId={environmentId}
          advancedSupported={
            config?.environment.capabilities.supportsAdvancedVoiceDictation === true
          }
          value={resolveAssemblyAiVoiceSettings(assemblyAi, projectId)}
          grouped={false}
          models={models}
          modelsState={modelsState}
          t3Models={cleanupModelPicker}
          disabled={disabled || changeOverride.isPending}
          onSave={persistVoiceOptions}
        />
      )}
    </div>
  );
}

export function VoiceInputSettings({
  environmentId,
  disabled,
  assemblyAiSettings,
  translationSettings,
}: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly assemblyAiSettings?: ReactNode;
  readonly translationSettings?: ReactNode;
}) {
  const translator = useInterfaceTranslator();
  const translate = translator.message;
  const {
    settings,
    config,
    supportsOptions,
    assemblyAi,
    saveSettings,
    modelsQuery,
    models,
    modelsState,
    persistVoiceOptions,
    serverProviders,
    cleanupModelPicker,
  } = useVoiceOptions(environmentId, disabled);
  const { fallbackSelection: defaultModelSelection, instanceEntries: modelInstanceEntries } =
    cleanupModelPicker;
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const persistAssemblyAiKey = async (apiKey: { value: string; valueRedacted: boolean }) => {
    const result = await saveSettings({
      environmentId,
      input: { patch: { speechTranscription: { assemblyAi: { apiKey } } } },
    });
    if (result._tag === "Success") modelsQuery.refresh();
    else
      toastManager.add({ type: "error", title: m(msg("Could not save AssemblyAI credentials")) });
  };

  const assemblyAiApiKey = settings.speechTranscription.assemblyAi.apiKey;
  const assemblyAiApiKeyConfigured =
    assemblyAiApiKey.value.trim().length > 0 || Boolean(assemblyAiApiKey.valueRedacted);
  const resolvedVoiceTranslationModelSelection = resolveVoiceTranslationModelSelection(
    settings,
    serverProviders,
  );
  const voiceTranslationModelSelection =
    resolvedVoiceTranslationModelSelection === settings.textGenerationModelSelection
      ? defaultModelSelection
      : resolvedVoiceTranslationModelSelection;
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    serverProviders,
    voiceTranslationModelSelection.instanceId,
    voiceTranslationModelSelection.model,
    "text-generation",
  );
  const savedTranslationSelection = settings.voiceTranslationModelSelection;
  const savedTranslationModel = savedTranslationSelection
    ? modelOptionsByInstance
        .get(savedTranslationSelection.instanceId)
        ?.find((model) => model.slug === savedTranslationSelection.model)
    : undefined;
  const savedTranslationProvider = modelInstanceEntries.find(
    (entry) => entry.instanceId === savedTranslationSelection?.instanceId,
  );
  const savedTranslationIssue =
    savedTranslationSelection &&
    (!savedTranslationModel ||
      savedTranslationModel.isUnavailable ||
      !savedTranslationProvider ||
      !isProviderInstancePickerReady(savedTranslationProvider))
      ? `${savedTranslationModel?.name ?? savedTranslationSelection.model} · ${translate("settings.betterT3.value.unavailable")}`
      : null;
  return (
    <div className="space-y-3">
      <BetterT3SettingsSubgroup groupId="voice-access" hideTitle>
        {assemblyAiSettings}
        <SettingsRow
          id="voice.credentials"
          data-better-t3-feature="voice.credentials"
          title={translate("settings.voice.apiKey.title")}
          description={translate("settings.voice.apiKey.description")}
          status={translate(
            assemblyAiApiKeyConfigured
              ? "settings.voice.apiKey.configured"
              : "settings.voice.apiKey.missing",
          )}
          resetAction={
            assemblyAiApiKeyConfigured ? (
              <SettingResetButton
                ariaLabel={translate("settings.common.resetAria", {
                  label: translate("settings.voice.apiKey.title"),
                })}
                disabled={disabled}
                onClick={() => void persistAssemblyAiKey(EMPTY_SECRET_VALUE)}
              />
            ) : null
          }
          control={
            <DraftInput
              disabled={disabled}
              className="w-full @min-[32rem]/settings-row:w-72"
              nativeInput
              type="password"
              value={assemblyAiApiKey.value}
              placeholder={
                assemblyAiApiKey.valueRedacted
                  ? translate("settings.voice.apiKey.saved")
                  : "aai_..."
              }
              autoComplete="off"
              spellCheck={false}
              aria-label={translate("settings.voice.apiKey.title")}
              onCommit={(value) => void persistAssemblyAiKey({ value, valueRedacted: false })}
            />
          }
        />
      </BetterT3SettingsSubgroup>
      <BetterT3SettingsSubgroup groupId="voice-translation" collapsible>
        {translationSettings}
        <SettingsRow
          id="voice-translation-model"
          title={translate("settings.voice.model.title")}
          description={translate("settings.voice.model.description")}
          status={savedTranslationIssue}
          resetAction={
            settings.voiceTranslationModelSelection !== null ? (
              <SettingResetButton
                ariaLabel={translate("settings.common.resetAria", {
                  label: translate("settings.voice.model.resetLabel"),
                })}
                disabled={disabled}
                onClick={() => updateSettings({ voiceTranslationModelSelection: null })}
              />
            ) : null
          }
          control={
            <ProviderModelPicker
              environmentId={environmentId}
              disabled={disabled}
              activeInstanceId={voiceTranslationModelSelection.instanceId}
              model={voiceTranslationModelSelection.model}
              lockedProvider={null}
              instanceEntries={modelInstanceEntries}
              modelOptionsByInstance={modelOptionsByInstance}
              modelSelectionPurpose="text-generation"
              triggerVariant="outline"
              triggerClassName="min-w-0 max-w-none shrink-0 text-foreground/90 hover:text-foreground"
              triggerAriaLabel={translate("settings.voice.model.title")}
              onInstanceModelChange={(instanceId, model) =>
                updateSettings({
                  voiceTranslationModelSelection: createModelSelection(instanceId, model),
                })
              }
            />
          }
        />
      </BetterT3SettingsSubgroup>
      <SettingsSearchTarget id="voice-recording-options" className="space-y-3">
        {supportsOptions ? (
          <>
            <AssemblyAiVoiceSettingsForm
              environmentId={environmentId}
              advancedSupported={
                config?.environment.capabilities.supportsAdvancedVoiceDictation === true
              }
              key={environmentId}
              value={assemblyAi.voice}
              models={models}
              modelsState={modelsState}
              t3Models={cleanupModelPicker}
              disabled={disabled}
              onSave={persistVoiceOptions}
            />
            {modelsState !== "ready" ? (
              <div className="space-y-2 px-1 text-xs text-muted-foreground" role="status">
                <p>
                  {translate(
                    modelsState === "loading"
                      ? "settings.voice.options.modelsLoading"
                      : "settings.voice.options.modelsFailed",
                  )}
                </p>
                {modelsState === "error" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={modelsQuery.refresh}
                  >
                    {translate("settings.voice.options.modelsRetry")}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <p className="px-1 text-xs text-muted-foreground">
            {translate("settings.voice.options.unsupported")}
          </p>
        )}
      </SettingsSearchTarget>
    </div>
  );
}
