import { getBetterT3SettingsSubgroups } from "@t3tools/client-runtime/better-t3-settings-layout";
import { Link } from "@tanstack/react-router";
import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { environmentOffersAssemblyAi } from "../../components/chat/voiceInputAvailability";
import { ReadAloudSettingsSection } from "../../components/settings/ReadAloudSettingsSection";
import {
  DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL,
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type VoiceShortcutMode,
} from "@t3tools/contracts";
import { cloudSpeechLanguages } from "@t3tools/shared/speech";
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { T, useGT, useMessages } from "gt-react";

import { supportsAppleSpeechLocale, useAppleSpeechLocales } from "../../speech/appleSpeech";
import { cn } from "~/lib/utils";
import { microphoneOrder } from "../../speech/microphoneOrder";
import { useMicrophonePicker } from "../../components/chat/MicrophonePicker";
import { chooseTranscriptCleanup, useCleanupGrant } from "../../speech/voiceConsent";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useEnvironments } from "../../state/environments";
import {
  ASSEMBLY_AI_LABEL,
  useVoiceTranscriptionDestination,
} from "../../speech/useEnvironmentSpeechInput";
import { VoiceTranscriptionPicker } from "../../components/settings/VoiceTranscriptionPicker";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { MicrophoneOrderList } from "../../components/settings/MicrophoneOrderList";
import { MicrophoneTest } from "../../components/settings/MicrophoneTest";
import { OpenRouterDictationModel } from "../../components/settings/CloudVoiceConfiguration";
import { SpeechLanguageSelect } from "../../components/settings/SpeechLanguageSelect";
import { AdvancedSettings } from "../../components/settings/AdvancedSettings";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { useOptionalSettingsScope } from "../../components/settings/SettingsScopeContext";

import {
  SHORTCUT_MODES,
  DictionaryEditor,
  ProjectDictionaryRow,
  CleanupModelRow,
  useVoiceModels,
  AdvancedSpeechSettings,
  SpeechModelBrowser,
} from "../../components/settings/VoiceSettingsPanel";

const assemblyAiTargets = [
  "voice.assemblyAi",
  "voice.credentials",
  ...getBetterT3SettingsSubgroups("voice")
    .filter((group) => group.id !== "voice-access" && group.id !== "voice-transcript-transfer")
    .flatMap((group) => group.targetIds),
];

export function BetterT3VoiceSettingsPanel({
  chatProvider,
  assemblyAiFallback,
  assemblyAiSettings,
  environmentControl,
  transcriptTransfer,
  voiceMode,
}: {
  readonly voiceMode?: ReactNode;
  readonly chatProvider?: ReactNode;
  readonly assemblyAiFallback?: ReactNode;
  readonly assemblyAiSettings?: ReactNode;
  readonly environmentControl?: ReactNode;
  readonly transcriptTransfer?: ReactNode;
}) {
  const messages = useMessages();
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useClientSettings();
  const settingsScope = useOptionalSettingsScope();
  const destination = useVoiceTranscriptionDestination();
  const cleanupEnabled = useCleanupGrant() !== null;
  const appleSpeechLocales = useAppleSpeechLocales();
  const appleSpeechLanguages =
    !appleSpeechLocales.includes(settings.speechLanguage) &&
    supportsAppleSpeechLocale(appleSpeechLocales, settings.speechLanguage)
      ? [...appleSpeechLocales, settings.speechLanguage]
      : appleSpeechLocales;
  const { environments } = useEnvironments();
  const { picker, microphones, selectedMicrophone, refreshMicrophones } = useMicrophonePicker({
    manageOrder: true,
  });
  const [showOrder, setShowOrder] = useState(false);
  const prepared = destination.cloudProvider ? null : destination.prepared;
  const catalog = useVoiceModels(prepared);

  const modelStatus = catalog.status;
  const target = settingsScope?.target;
  const members = settingsScope?.scope.members;
  const project =
    members?.find(
      (member) => member.environmentId === target?.environmentId && member.id === target.projectId,
    ) ?? members?.[0];

  const order = microphoneOrder(settings);
  const assemblyAiActive = Boolean(
    destination.assemblyAiEnvironmentId ||
    (destination.offerFirstRunSetup &&
      environments.some((env) => environmentOffersAssemblyAi(env.serverConfig))),
  );
  const providerVoice = destination.providerVoice;
  const externalTranscription = Boolean(providerVoice || assemblyAiActive);
  const showAssemblyAi = assemblyAiActive || providerVoice?.assemblyAiFallback === true;
  const destinationId = providerVoice ? "voice.chatProvider" : "voice-transcription-destination";
  const model = prepared && modelStatus?.supported ? modelStatus : null;

  return (
    <SettingsPageContainer
      searchTargetFallbacks={{
        "voice-transcription-destination": providerVoice ? "voice.chatProvider" : undefined,
        "voice.assemblyAiFallback": providerVoice ? undefined : "voice.chatProvider",
        "better-t3-group-voice": "voice-input",
        "voice-dictionary": externalTranscription ? destinationId : undefined,
        "voice-cloud-model": destination.cloudProvider === "openrouter" ? undefined : destinationId,
        "speech-language":
          model || destination.cloudProvider || destination.device ? undefined : destinationId,
        "speech-models": prepared ? undefined : destinationId,
        "speech-hardware": prepared && model ? undefined : destinationId,
        "speech-streaming": prepared && model ? undefined : destinationId,
        "transcription-test": !prepared
          ? destinationId
          : !model || model.state === "missing-model"
            ? "speech-models"
            : undefined,
        "speech-dictionary": externalTranscription ? destinationId : undefined,
        "speech-project-dictionary": externalTranscription ? destinationId : undefined,
        "speech-post-processing": externalTranscription ? destinationId : undefined,
        "speech-post-processing-model": externalTranscription
          ? destinationId
          : cleanupEnabled && settingsScope
            ? undefined
            : "speech-post-processing",
        "speech-correction-word": externalTranscription
          ? destinationId
          : cleanupEnabled
            ? undefined
            : "speech-post-processing",
        "speech-silence-filtering":
          externalTranscription || destination.device || destination.cloudProvider === "openai"
            ? destinationId
            : undefined,
        "remove-filler-words":
          externalTranscription || destination.device ? destinationId : undefined,
      }}
    >
      <SettingsSection id="voice-input" title={gt`Input`}>
        <SettingsRow
          {...setting("voice-microphone")}
          title={gt`Microphone`}
          control={<div className="w-full min-w-0 @min-[32rem]/settings-row:w-72">{picker}</div>}
          description={
            <Button
              type="button"
              variant="link"
              size="xs"
              aria-expanded={showOrder}
              onClick={() => setShowOrder(!showOrder)}
            >
              <ChevronRightIcon className={cn("size-3.5", showOrder && "rotate-90")} />
              <T>Microphone priority</T>
            </Button>
          }
        >
          {showOrder && (
            <div className="mt-3 space-y-2 pb-2">
              <p className="text-xs text-muted-foreground">
                {gt`Voice input uses the first connected microphone in this list.`}
              </p>
              <MicrophoneOrderList order={order} devices={microphones} />
            </div>
          )}
        </SettingsRow>
        <MicrophoneTest
          key={selectedMicrophone}
          microphoneId={selectedMicrophone}
          onMicrophoneAccess={() => void refreshMicrophones()}
        />
        <SettingsRow
          {...setting("dictation-shortcut-mode")}
          title={gt`Dictation shortcut`}
          description={`${messages(SHORTCUT_MODES[settings.voiceShortcutMode].hint)}.`}
          control={
            <Select
              value={settings.voiceShortcutMode}
              onValueChange={(value) => {
                if (value)
                  void updateClientSettings({ voiceShortcutMode: value as VoiceShortcutMode });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Dictation shortcut mode`}>
                <SelectValue>
                  {messages(SHORTCUT_MODES[settings.voiceShortcutMode].label)}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(Object.keys(SHORTCUT_MODES) as VoiceShortcutMode[]).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    <span className="flex flex-col">
                      {messages(SHORTCUT_MODES[mode].label)}
                      <span className="text-xs text-muted-foreground">
                        {messages(SHORTCUT_MODES[mode].hint)}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>

      {voiceMode ? (
        <SettingsSection id={setting("voice-mode").id} title={setting("voice-mode").title}>
          {voiceMode}
        </SettingsSection>
      ) : null}

      <SettingsSection
        id="voice-transcription"
        title={gt`Transcription`}
        headerAction={
          <Button
            size="sm"
            variant="outline"
            render={
              <Link
                to="/settings/projects"
                hash="project-speech-context"
                hashScrollIntoView={false}
              />
            }
          >
            {setting("project-speech-context").title}
            <ArrowRightIcon aria-hidden />
          </Button>
        }
      >
        {chatProvider}
        {providerVoice ? (
          assemblyAiFallback
        ) : (
          <VoiceTranscriptionPicker
            destination={destination}
            appleSpeechAvailable={appleSpeechLocales.length > 0}
          />
        )}
        {!externalTranscription && (
          <>
            {destination.cloudProvider === "openrouter" && destination.environmentId && (
              <SettingsRow
                title={gt({ context: "speech-to-text model setting" })`Model`}
                description={gt`The OpenRouter model that transcribes your dictation.`}
                control={
                  <div className="w-64 max-w-full">
                    <OpenRouterDictationModel
                      environmentId={destination.environmentId}
                      model={destination.cloudModel ?? DEFAULT_OPENROUTER_TRANSCRIPTION_MODEL}
                    />
                  </div>
                }
              />
            )}
            {!destination.cloudProvider && !destination.device && catalog.loading ? (
              <SettingsRow
                title={gt`Language`}
                description={gt`Checking which languages the model supports…`}
                control={<Skeleton shape="card" className="h-8 w-40 sm:h-7" />}
              />
            ) : null}
            {(model || destination.cloudProvider || destination.device) && (
              <SettingsRow
                {...setting("speech-language")}
                title={gt`Language`}
                description={
                  destination.device
                    ? gt`Automatic uses your Mac’s language. The first use of a language downloads it.`
                    : destination.cloudProvider
                      ? gt`The provider detects your language automatically.`
                      : model?.supportsLanguageDetection
                        ? gt`${{ model: model.model }} detects the language automatically.`
                        : model
                          ? gt`${{ model: model.model }} uses one fixed language.`
                          : gt`This model uses one fixed language.`
                }
                control={
                  <SpeechLanguageSelect
                    automaticLabel={
                      destination.device
                        ? gt({ context: "automatic language detection" })`Auto`
                        : undefined
                    }
                    model={
                      destination.device
                        ? { languages: appleSpeechLanguages, supportsLanguageDetection: true }
                        : destination.cloudProvider
                          ? cloudSpeechLanguages
                          : model
                    }
                  />
                }
              />
            )}
            {model?.supportsTranslation ? (
              <SettingsRow
                title={gt`Translate to English`}
                description={gt`Speak any language and get English text.`}
                control={
                  <Switch
                    aria-label={gt`Translate to English`}
                    checked={settings.speechTranslateToEnglish}
                    onCheckedChange={(checked) =>
                      void updateClientSettings({ speechTranslateToEnglish: checked })
                    }
                  />
                }
              />
            ) : null}
            {!destination.device && destination.cloudProvider !== "openai" && (
              <SettingsRow
                {...setting("speech-silence-filtering")}
                title={gt`Silence filtering`}
                description={gt`Skip silence and background noise before transcribing.`}
                control={
                  <Switch
                    aria-label={gt`Silence filtering`}
                    checked={settings.speechSilenceFiltering}
                    onCheckedChange={(checked) =>
                      void updateClientSettings({ speechSilenceFiltering: checked })
                    }
                  />
                }
              />
            )}
            {!destination.device && (
              <SettingsRow
                {...setting("remove-filler-words")}
                title={gt`Remove filler words`}
                description={gt`Drop “um” and “uh” from transcripts.`}
                control={
                  <Switch
                    aria-label={gt`Remove filler words`}
                    checked={settings.speechRemoveFillerWords}
                    onCheckedChange={(checked) =>
                      void updateClientSettings({ speechRemoveFillerWords: checked })
                    }
                  />
                }
              />
            )}
            {prepared ? (
              <SpeechModelBrowser
                key={prepared.environmentId}
                prepared={prepared}
                catalog={catalog}
                testEnvironmentId={
                  project?.environmentId ?? target?.environmentId ?? prepared.environmentId
                }
                projectId={project?.id ?? null}
                projectName={project?.title ?? null}
              />
            ) : null}
            {prepared && <AdvancedSpeechSettings prepared={prepared} catalog={catalog} />}
          </>
        )}
        {assemblyAiSettings && (
          <AdvancedSettings
            defaultOpen={showAssemblyAi}
            targetIds={assemblyAiTargets}
            label={ASSEMBLY_AI_LABEL}
          >
            <div className="space-y-3 p-3">
              {environmentControl}
              {assemblyAiSettings}
            </div>
          </AdvancedSettings>
        )}
      </SettingsSection>

      {!externalTranscription && (
        <>
          <SettingsSection id="voice-dictionary" title={gt`Dictionary`}>
            <SettingsRow
              {...setting("speech-dictionary")}
              title={gt`Your dictionary`}
              description={gt`Names and terms to spell your way, saved on this device.`}
            >
              <div className="mt-3 pb-2">
                <DictionaryEditor
                  label="dictionary"
                  words={settings.speechCustomWords}
                  onChange={(words) => void updateClientSettings({ speechCustomWords: words })}
                />
              </div>
            </SettingsRow>
            <ProjectDictionaryRow />
          </SettingsSection>

          <SettingsSection id={setting("speech-post-processing").id} title={gt`Cleanup`}>
            <SettingsRow
              title={gt`Clean up transcripts`}
              description={gt`Off by default. Sends the transcript and nearby draft text, never audio, to the cleanup model.`}
              control={
                <Switch
                  aria-label={gt`Clean up transcripts`}
                  checked={cleanupEnabled}
                  onCheckedChange={chooseTranscriptCleanup}
                />
              }
            />
            {cleanupEnabled ? (
              <SettingsRow
                title={gt`Instructions`}
                description={
                  settings.speechPostProcessingPrompt.mode === "custom"
                    ? gt`Your own instructions for cleanup.`
                    : gt`Fix punctuation, numbers, lists, and spoken corrections.`
                }
                control={
                  <Select
                    value={settings.speechPostProcessingPrompt.mode}
                    onValueChange={(value) => {
                      if (value === "default" || value === "custom")
                        void updateClientSettings({
                          speechPostProcessingPrompt: {
                            mode: value,
                            customInstructions:
                              value === "custom" &&
                              !settings.speechPostProcessingPrompt.customInstructions.trim()
                                ? DEFAULT_SPEECH_POST_PROCESSING_PROMPT
                                : settings.speechPostProcessingPrompt.customInstructions,
                          },
                        });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Cleanup instructions`}>
                      <SelectValue>
                        {settings.speechPostProcessingPrompt.mode === "custom"
                          ? gt`Custom`
                          : gt`Built-in`}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value="default">
                        <T>Built-in</T>
                      </SelectItem>
                      <SelectItem value="custom">
                        <T>Custom</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                }
              >
                {settings.speechPostProcessingPrompt.mode === "custom" ? (
                  <div className="mt-3 pb-2">
                    <Textarea
                      aria-label={gt`Custom cleanup instructions`}
                      maxLength={10_000}
                      value={settings.speechPostProcessingPrompt.customInstructions}
                      onChange={(event) =>
                        void updateClientSettings({
                          speechPostProcessingPrompt: {
                            mode: "custom",
                            customInstructions: event.target.value,
                          },
                        })
                      }
                    />
                  </div>
                ) : null}
              </SettingsRow>
            ) : null}
            {cleanupEnabled && settingsScope !== null ? <CleanupModelRow /> : null}
            {cleanupEnabled ? (
              <SettingsRow
                {...setting("speech-correction-word")}
                title={gt`Correction cue`}
                description={gt`The phrase you say to fix a mistake, like “scratch that”.`}
                control={
                  <Input
                    key={settings.speechCorrectionWord}
                    defaultValue={settings.speechCorrectionWord}
                    maxLength={50}
                    placeholder="sorry"
                    aria-label={gt`Correction cue`}
                    className="@min-[32rem]/settings-row:w-40"
                    onBlur={(event) => {
                      const next = event.target.value.trim();
                      if (next !== settings.speechCorrectionWord)
                        void updateClientSettings({ speechCorrectionWord: next });
                    }}
                  />
                }
              />
            ) : null}
          </SettingsSection>
        </>
      )}
      <ReadAloudSettingsSection />
      {transcriptTransfer && <SettingsGroup>{transcriptTransfer}</SettingsGroup>}
    </SettingsPageContainer>
  );
}
