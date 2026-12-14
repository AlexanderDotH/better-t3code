import {
  AuthSettingsWriteScope,
  CLOUD_SPEECH_LABELS,
  CloudSpeechProvider,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { AudioLinesIcon, KeyRoundIcon, LaptopIcon, MonitorIcon, MicOffIcon } from "lucide-react";
import { useState } from "react";

import {
  APPLE_SPEECH_LABEL,
  ASSEMBLY_AI_LABEL,
  type useVoiceTranscriptionDestination,
} from "../../speech/useEnvironmentSpeechInput";
import { chooseAudioDestination } from "../../speech/voiceConsent";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { environmentOffersAssemblyAi } from "../chat/voiceInputAvailability";
import { Button } from "../ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { CloudVoiceConfiguration } from "./CloudVoiceConfiguration";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { SpeechProviderIcon as CloudSpeechLogo } from "./SpeechProviderIcon";

const OFF = "off";
const UNSET = "unset";
const DEVICE = "device";

export function VoiceTranscriptionPicker({
  destination,
  appleSpeechAvailable,
}: {
  readonly destination: ReturnType<typeof useVoiceTranscriptionDestination>;
  readonly appleSpeechAvailable: boolean;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const appleSpeechLabel = appleSpeechAvailable
    ? APPLE_SPEECH_LABEL
    : gt`Apple Speech (unavailable)`;
  const canManageKey = useEnvironmentScope(destination.environmentId, AuthSettingsWriteScope);
  const [pendingCloud, setPendingCloud] = useState<{
    provider: CloudSpeechProvider;
    environmentId: EnvironmentId;
  } | null>(null);
  const { environments } = useEnvironments();
  const environmentChoices = environments.map((environment) => ({
    environment,
    value: JSON.stringify(["environment", environment.environmentId]),
  }));
  const cloudGroups = environments
    .filter(
      (environment) => environment.serverConfig?.environment.capabilities.cloudVoiceTranscription,
    )
    .map((environment) => ({
      environment,
      choices: CloudSpeechProvider.literals.map((provider) => ({
        environment,
        provider,
        value: JSON.stringify(["cloud", environment.environmentId, provider]),
      })),
    }));
  const cloudChoices = cloudGroups.flatMap((group) => group.choices);
  const assemblyAiChoices = environments
    .filter((environment) => environmentOffersAssemblyAi(environment.serverConfig))
    .map((environment) => ({
      environment,
      value: JSON.stringify(["assembly-ai", environment.environmentId]),
    }));
  const destinationValue = destination.device
    ? DEVICE
    : destination.assemblyAiEnvironmentId
      ? JSON.stringify(["assembly-ai", destination.assemblyAiEnvironmentId])
      : destination.cloudProvider
        ? JSON.stringify(["cloud", destination.environmentId, destination.cloudProvider])
        : destination.environmentId
          ? JSON.stringify(["environment", destination.environmentId])
          : destination.offerFirstRunSetup
            ? UNSET
            : OFF;
  const cloudEnvironment = environments.find(
    (env) => env.environmentId === pendingCloud?.environmentId,
  );
  const manageLabel = gt`Manage key`;
  const chosenEnvironment = environments.find(
    (environment) => environment.environmentId === destination.environmentId,
  );
  const assemblyAiEnvironment = environments.find(
    (environment) => environment.environmentId === destination.assemblyAiEnvironmentId,
  );
  const chosenUnsupported =
    !destination.cloudProvider &&
    chosenEnvironment?.serverConfig != null &&
    chosenEnvironment.serverConfig.environment.capabilities.voiceTranscription !== true;
  return (
    <>
      <SettingsRow
        {...setting("voice-transcription-destination")}
        title={gt`Transcribe with`}
        description={
          destination.environmentId && chosenUnsupported
            ? gt`${{ label: chosenEnvironment.label }} can’t transcribe audio locally. Choose another destination.`
            : destination.offerFirstRunSetup && assemblyAiChoices.length > 0
              ? gt`Your previous ${{ provider: ASSEMBLY_AI_LABEL }} setting remains in use until you choose a transcription method here.`
              : gt`Where your speech is turned into text.`
        }
        control={
          <div className="flex w-full min-w-0 items-center gap-1.5 @min-[32rem]/settings-row:w-auto">
            <Select
              value={destinationValue}
              onValueChange={(value) => {
                if (!value) return;
                const cloud = cloudChoices.find((choice) => choice.value === value);
                if (cloud) {
                  setPendingCloud({
                    environmentId: cloud.environment.environmentId,
                    provider: cloud.provider,
                  });
                  return;
                }
                setPendingCloud(null);
                const chosen = environmentChoices.find((choice) => choice.value === value);
                const assemblyAi = assemblyAiChoices.find((choice) => choice.value === value);
                if (value === OFF) chooseAudioDestination(null);
                else if (value === DEVICE) chooseAudioDestination({ kind: "device" });
                else if (assemblyAi)
                  chooseAudioDestination({
                    kind: "assembly-ai",
                    environmentId: assemblyAi.environment.environmentId,
                  });
                else if (chosen)
                  chooseAudioDestination({
                    kind: "environment",
                    environmentId: chosen.environment.environmentId,
                  });
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={gt`Transcribe with`}
                className="min-w-0 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:max-w-72"
              >
                <SelectValue>
                  <span className="flex min-w-0 items-center gap-2">
                    {destination.device ? (
                      <LaptopIcon aria-hidden className="size-4" />
                    ) : destination.assemblyAiEnvironmentId ? (
                      <AudioLinesIcon aria-hidden className="size-4" />
                    ) : destination.cloudProvider ? (
                      <CloudSpeechLogo provider={destination.cloudProvider} />
                    ) : destination.environmentId ? (
                      <MonitorIcon aria-hidden className="size-4" />
                    ) : (
                      <MicOffIcon aria-hidden className="size-4" />
                    )}
                    <span className="truncate">
                      {destination.device
                        ? appleSpeechLabel
                        : destination.assemblyAiEnvironmentId
                          ? ASSEMBLY_AI_LABEL
                          : destination.cloudProvider
                            ? CLOUD_SPEECH_LABELS[destination.cloudProvider]
                            : destination.environmentId
                              ? (chosenEnvironment?.label ?? gt`Chosen environment (unavailable)`)
                              : destination.offerFirstRunSetup
                                ? gt`Not set`
                                : gt`Off`}
                      {(destination.cloudProvider || destination.assemblyAiEnvironmentId) && (
                        <span className="text-muted-foreground">
                          {" via "}
                          {(chosenEnvironment ?? assemblyAiEnvironment)?.label ??
                            gt`unavailable environment`}
                        </span>
                      )}
                    </span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={OFF}>
                  <span className="flex items-center gap-2">
                    <MicOffIcon aria-hidden className="size-4" />
                    <T>Off</T>
                  </span>
                </SelectItem>
                {assemblyAiChoices.length > 0 && (
                  <SelectGroup>
                    <SelectGroupLabel>{ASSEMBLY_AI_LABEL}</SelectGroupLabel>
                    {assemblyAiChoices.map(({ environment, value }) => (
                      <SelectItem
                        key={value}
                        value={value}
                        aria-label={`${ASSEMBLY_AI_LABEL} via ${environment.label}`}
                      >
                        <span className="flex items-center gap-2">
                          <AudioLinesIcon aria-hidden className="size-4" />
                          {environment.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {(appleSpeechAvailable || destination.device) && (
                  <SelectGroup>
                    <SelectGroupLabel>
                      <T>On this Mac</T>
                    </SelectGroupLabel>
                    <SelectItem value={DEVICE}>
                      <span className="flex items-center gap-2">
                        <LaptopIcon aria-hidden className="size-4" />
                        {appleSpeechLabel}
                      </span>
                    </SelectItem>
                  </SelectGroup>
                )}
                {environmentChoices.length > 0 && (
                  <SelectGroup>
                    <SelectGroupLabel>
                      <T>On an environment</T>
                    </SelectGroupLabel>
                    {environmentChoices.map(({ environment, value }) => (
                      <SelectItem key={value} value={value}>
                        <span className="flex items-center gap-2">
                          <MonitorIcon aria-hidden className="size-4" />
                          {environment.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {cloudGroups.map(({ environment, choices }) => (
                  <SelectGroup key={environment.environmentId}>
                    <SelectGroupLabel>
                      <T>
                        Cloud via <Var>{environment.label}</Var>
                      </T>
                    </SelectGroupLabel>
                    {choices.map(({ value, provider }) => (
                      <SelectItem
                        key={value}
                        value={value}
                        aria-label={`${CLOUD_SPEECH_LABELS[provider]} via ${environment.label}`}
                      >
                        <span className="flex items-center gap-2">
                          <CloudSpeechLogo provider={provider} />
                          {CLOUD_SPEECH_LABELS[provider]}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
                {(destination.environmentId &&
                  (!chosenEnvironment ||
                    (destination.cloudProvider &&
                      !cloudChoices.some((option) => option.value === destinationValue)))) ||
                (destination.assemblyAiEnvironmentId &&
                  !assemblyAiChoices.some((option) => option.value === destinationValue)) ? (
                  <SelectItem value={destinationValue}>
                    <T>Chosen environment (unavailable)</T>
                  </SelectItem>
                ) : null}
              </SelectPopup>
            </Select>
            {destination.cloudProvider && chosenEnvironment && canManageKey && (
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                    aria-label={manageLabel}
                    onClick={() => {
                      if (destination.cloudProvider)
                        setPendingCloud({
                          provider: destination.cloudProvider,
                          environmentId: chosenEnvironment.environmentId,
                        });
                    }}
                  >
                    <KeyRoundIcon aria-hidden className="size-4" />
                  </Button>
                }
                label={manageLabel}
              />
            )}
          </div>
        }
      />
      {pendingCloud && cloudEnvironment && (
        <CloudVoiceConfiguration
          key={JSON.stringify(pendingCloud)}
          provider={pendingCloud.provider}
          environment={cloudEnvironment}
          active={
            destination.environmentId === pendingCloud.environmentId &&
            destination.cloudProvider === pendingCloud.provider
          }
          close={() => setPendingCloud(null)}
        />
      )}
    </>
  );
}
