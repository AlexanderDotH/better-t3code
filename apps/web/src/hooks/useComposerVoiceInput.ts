import { useAtomValue } from "@effect/atom-react";
import { isAssemblyAiDictationProcessing } from "@t3tools/client-runtime/assembly-ai";
import {
  resolveBetterT3FeatureFlag,
  resolveAssemblyAiVoiceSettings,
  type EnvironmentId,
  type ProjectId,
  type SpeechProcessDictationResult,
  type ThreadId,
  type UnifiedSettings,
  type SpeechStreamingAudioInput,
  type SpeechStreamingSessionInput,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";

import type { ComposerThreadTarget } from "../composerDraftStore";
import type { ComposerDictationSurface } from "../lib/composerDictation";
import { resolveAssemblyAiVoiceInputAvailability } from "../components/chat/voiceInputAvailability";
import { toastManager } from "../components/ui/toast";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { useAssemblyAiDictation } from "./useAssemblyAiDictation";

export function useComposerVoiceInput(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly draftTarget: ComposerThreadTarget;
  readonly settings: UnifiedSettings;
  readonly draftText: string;
  readonly surface: ComposerDictationSurface;
}) {
  const config = useAtomValue(serverEnvironment.configValueAtom(input.environmentId));
  const apiKey = input.settings.speechTranscription.assemblyAi.apiKey;
  const canStartVoice = useAtomValue(
    serverEnvironment.createAssemblyAiStreamingToken.permissionAtom(input.environmentId),
  );
  const configured =
    resolveAssemblyAiVoiceInputAvailability({
      featureEnabled: resolveBetterT3FeatureFlag(
        input.settings.betterT3Environment,
        "voice.assemblyAi",
      ),
      environmentSettingsVersion: config?.environment.capabilities.environmentSettingsVersion,
      apiKeyConfigured: apiKey.value.trim().length > 0 || apiKey.valueRedacted === true,
    }).configured && canStartVoice;
  const createToken = useAtomCommand(serverEnvironment.createAssemblyAiStreamingToken, {
    reportFailure: false,
  });
  const processDictation = useAtomCommand(serverEnvironment.processSpeechDictation, {
    reportFailure: false,
  });
  const startSession = useAtomCommand(serverEnvironment.startSpeechStreamingSession, {
    reportFailure: false,
  });
  const pushAudio = useAtomCommand(serverEnvironment.pushSpeechStreamingAudio, {
    reportFailure: false,
  });
  const finishSession = useAtomCommand(serverEnvironment.finishSpeechStreamingSession, {
    reportFailure: false,
  });
  const cancelSession = useAtomCommand(serverEnvironment.cancelSpeechStreamingSession, {
    reportFailure: false,
  });
  const translateTranscript = useAtomCommand(serverEnvironment.translateSpeechTranscript, {
    reportFailure: false,
  });
  const supportsProcessing =
    config?.environment.capabilities.supportsSpeechDictationProcessing === true;
  const advancedMode =
    config?.environment.capabilities.supportsAdvancedVoiceDictation === true &&
    input.projectId !== null &&
    resolveAssemblyAiVoiceSettings(input.settings.speechTranscription.assemblyAi, input.projectId)
      .advancedMode;
  const context = () => {
    if (input.projectId === null)
      throw new Error("Project context is unavailable for voice input.");
    return {
      projectId: input.projectId,
      ...(input.threadId === null ? {} : { threadId: input.threadId }),
    };
  };
  const dictation = useAssemblyAiDictation({
    configured,
    draftText: input.draftText,
    target: input.draftTarget,
    chat:
      input.threadId === null
        ? input.draftTarget
        : scopeThreadRef(input.environmentId, input.threadId),
    ...input.surface,
    onNotice: ({ title, error }) =>
      toastManager.add({
        type: "error",
        title,
        description: error.message,
        ...(title === "Could not process voice input" || title === "Voice input"
          ? { timeout: 0 }
          : {}),
      }),
    createToken: async () => {
      const target = context();
      const result = await createToken({
        environmentId: input.environmentId,
        input: supportsProcessing ? target : { projectId: target.projectId },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      return result.value;
    },
    ...(advancedMode
      ? {
          serverTransport: {
            startSession: async () => {
              const result = await startSession({
                environmentId: input.environmentId,
                input: { ...context(), supportsAdvancedMode: true },
              });
              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
              return result.value;
            },
            pushAudio: async (audioInput: SpeechStreamingAudioInput) => {
              const result = await pushAudio({
                environmentId: input.environmentId,
                input: audioInput,
              });
              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
              return result.value;
            },
            finishSession: async (sessionInput: SpeechStreamingSessionInput) => {
              const result = await finishSession({
                environmentId: input.environmentId,
                input: sessionInput,
              });
              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
              return result.value;
            },
            cancelSession: async (sessionInput: SpeechStreamingSessionInput) => {
              const result = await cancelSession({
                environmentId: input.environmentId,
                input: sessionInput,
              });
              if (result._tag === "Failure") throw squashAtomCommandFailure(result);
            },
          },
        }
      : {}),
    transformTranscript: async (transcript, completed) => {
      const target = context();
      let processed: SpeechProcessDictationResult = {
        text: completed?.text ?? transcript,
        references: completed?.references ?? [],
        ...(completed?.warning ? { warning: completed.warning } : {}),
      };
      if (supportsProcessing && !completed) {
        const result = await processDictation({
          environmentId: input.environmentId,
          input: { ...target, transcript },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        processed = result.value;
      }
      if (input.settings.voiceInputOutputLanguage !== "english" || processed.warning)
        return processed;
      try {
        return await translateVoiceDictationResult(processed, async (text) => {
          const result = await translateTranscript({
            environmentId: input.environmentId,
            input: { projectId: target.projectId, text },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
          return result.value.text;
        });
      } catch {
        return {
          ...processed,
          warning: "Could not translate voice input. The original language was kept.",
        };
      }
    },
  });
  return {
    ...dictation,
    processing: isAssemblyAiDictationProcessing(dictation.state),
    configured,
    visible: configured || dictation.active || dictation.canRestoreOriginal,
  };
}
