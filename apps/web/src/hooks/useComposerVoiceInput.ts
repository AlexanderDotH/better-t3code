import { useAtomValue } from "@effect/atom-react";
import {
  resolveAssemblyAiVoiceSettings,
  type EnvironmentId,
  type ProjectId,
  type SpeechProcessDictationResult,
  type ThreadId,
  type VoiceFileReference,
  type UnifiedSettings,
  type SpeechStreamingAudioInput,
  type SpeechStreamingSessionInput,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";

import { useComposerDraftStore, type ComposerThreadTarget } from "../composerDraftStore";
import type { AssemblyAiVoiceInput } from "../speech/assemblyAiVoiceInput";
import { useVoiceTranscriptionDestination } from "../speech/useEnvironmentSpeechInput";
import { environmentOffersAssemblyAi } from "../components/chat/voiceInputAvailability";
import { toastManager } from "../components/ui/toast";
import { useEnvironment } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

export function useComposerAssemblyAiVoiceInput(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly draftTarget: ComposerThreadTarget;
  readonly settings: UnifiedSettings;
}): AssemblyAiVoiceInput | null {
  // AssemblyAI chosen in Voice settings streams for drafts on every environment; before any
  // choice, the draft's own environment does. Project context exists only on the draft's own.
  const streamingEnvironmentId =
    useVoiceTranscriptionDestination().assemblyAiEnvironmentId ?? input.environmentId;
  const ownsProject = streamingEnvironmentId === input.environmentId;
  const config = useAtomValue(serverEnvironment.configValueAtom(streamingEnvironmentId));
  const connected = useEnvironment(streamingEnvironmentId)?.connection.phase === "connected";
  const canStartVoice = useAtomValue(
    serverEnvironment.createAssemblyAiStreamingToken.permissionAtom(streamingEnvironmentId),
  );
  const configured = environmentOffersAssemblyAi(config) && connected && canStartVoice;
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
    ownsProject && config?.environment.capabilities.supportsSpeechDictationProcessing === true;
  const advancedMode =
    ownsProject &&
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
  if (!configured || input.projectId === null) return null;
  return {
    commitReferences: (references: ReadonlyArray<VoiceFileReference>) => {
      const store = useComposerDraftStore.getState();
      const original = store.getComposerDraft(input.draftTarget)?.voiceFileReferences ?? [];
      store.setVoiceFileReferences(input.draftTarget, [...original, ...references]);
    },
    warn: (warning) => toastManager.add({ type: "warning", title: warning }),
    createToken: async () => {
      const target = context();
      const result = await createToken({
        environmentId: streamingEnvironmentId,
        input: !ownsProject ? {} : supportsProcessing ? target : { projectId: target.projectId },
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
        text: completed?.processed?.text ?? completed?.transcript ?? transcript,
        references: completed?.processed?.references ?? [],
        ...(completed?.processed?.warning ? { warning: completed.processed.warning } : {}),
      };
      if (supportsProcessing && !completed?.processed) {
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
  };
}
