import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { throwIfVoiceTranscriptionAborted } from "@t3tools/client-runtime/voice-input";
import {
  resolveBetterT3FeatureFlag,
  type EnvironmentId,
  type ProjectId,
  type ServerConfig,
  type SpeechProcessDictationResult,
  type ThreadId,
} from "@t3tools/contracts";
import { appendVoiceFileContext } from "@t3tools/shared/voiceFileContext";
import { AudioModule } from "expo-audio";

import * as Dialog from "../../components/ui/Dialog";
import { currentInterfaceTranslator } from "../../localization/currentInterfaceTranslator";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { processNativeDictation } from "../threads/native-dictation-draft";
import { createNativeServerSpeechSession } from "../threads/native-server-speech-transport";
import { assemblyAiStreamingEnvironmentAtom } from "./voiceDestination";
import type { VoiceInputCaptureFactory } from "./voiceInputSession";

export function assemblyAiCaptureConfigured(
  config: Pick<ServerConfig, "settings"> | null,
): boolean {
  const key = config?.settings.speechTranscription.assemblyAi.apiKey;
  return (
    config !== null &&
    resolveBetterT3FeatureFlag(config.settings.betterT3Environment, "voice.assemblyAi") &&
    (key?.valueRedacted === true || (key?.value.trim().length ?? 0) > 0) &&
    typeof AudioModule.AudioStream === "function"
  );
}

export function createAssemblyAiCapture(input: {
  /** Streams the audio; differs from the chat's environment for a destination chosen elsewhere. */
  readonly environmentId: EnvironmentId;
  readonly chatEnvironmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId;
  readonly processingSupported: boolean;
  readonly outputLanguage: "english" | "native";
}): VoiceInputCaptureFactory {
  return (events) => {
    const { environmentId, chatEnvironmentId, projectId, threadId } = input;
    // The chat's project and thread exist only on the chat's own environment.
    const ownsProject = environmentId === chatEnvironmentId;
    const processingSupported = input.processingSupported && ownsProject;
    const permitted = () =>
      appAtomRegistry.get(assemblyAiStreamingEnvironmentAtom(chatEnvironmentId)) ===
        environmentId &&
      appAtomRegistry.get(
        serverEnvironment.startSpeechStreamingSession.permissionAtom(environmentId),
      ) &&
      assemblyAiCaptureConfigured(
        appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)) ?? null,
      );
    if (!permitted()) return null;

    const translate = currentInterfaceTranslator();
    const rpc = async <W, A, E>(
      command: AtomCommand<W, A, E>,
      value: W,
      signal?: AbortSignal,
    ): Promise<A> => {
      const result = await runAtomCommand(appAtomRegistry, command, value, {
        signal,
        reportFailure: false,
        reportDefect: false,
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      return result.value;
    };
    let transcript = "";
    let processed: SpeechProcessDictationResult | undefined;
    let metering: number | undefined;
    let startedAt: number | undefined;
    let capture: {
      stream: InstanceType<typeof AudioModule.AudioStream>;
      detach: () => void;
    } | null = null;
    let startPending: Promise<void> | null = null;
    let stopPending: Promise<void> | null = null;
    let finishTimer: ReturnType<typeof setTimeout> | null = null;
    const denied = () => new Error(translate.message("mobile.ui.couldNotStreamMicrophoneAudio"));
    const speech = createNativeServerSpeechSession({
      startSession: () =>
        rpc(serverEnvironment.startSpeechStreamingSession, {
          environmentId,
          input: {
            supportsAdvancedMode: true,
            ...(ownsProject
              ? { projectId, ...(processingSupported && threadId ? { threadId } : {}) }
              : {}),
          },
        }),
      pushAudio: (audio) => {
        if (!permitted()) return Promise.reject(denied());
        return rpc(serverEnvironment.pushSpeechStreamingAudio, { environmentId, input: audio });
      },
      finishSession: (session) =>
        rpc(serverEnvironment.finishSpeechStreamingSession, {
          environmentId,
          input: session,
        }),
      cancelSession: async (session) => {
        await rpc(serverEnvironment.cancelSpeechStreamingSession, {
          environmentId,
          input: session,
        });
      },
      onTranscript: (text) => {
        transcript = text;
        events.partial(text);
      },
      onAudioLevel: (level) => {
        metering = level > 0 ? 20 * Math.log10(level) : undefined;
      },
      onError: events.interrupt,
    });

    const stopCapture = () => {
      if (stopPending !== null) return stopPending;
      if (!capture) return Promise.resolve();
      const current = capture;
      capture = null;
      current.detach();
      if (finishTimer !== null) clearTimeout(finishTimer);
      startedAt = undefined;
      stopPending = (startPending ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => {
          try {
            current.stream.stop();
          } finally {
            current.stream.release();
          }
        });
      return stopPending;
    };

    return {
      recorder: {
        uri: null,
        async prepareToRecordAsync(signal) {
          if (signal) throwIfVoiceTranscriptionAborted(signal);
          const stream = new AudioModule.AudioStream({
            sampleRate: 16_000,
            channels: 1,
            encoding: "int16",
          });
          const onBuffer = stream.addListener("audioStreamBuffer", (buffer) => {
            if (!permitted()) {
              events.interrupt(denied());
              return;
            }
            speech.pushAudio(buffer);
          });
          const onStatus = stream.addListener("audioStreamStatus", (status) => {
            if (capture && startedAt !== undefined && !status.isStreaming)
              events.interrupt(denied());
          });
          capture = {
            stream,
            detach: () => {
              onBuffer.remove();
              onStatus.remove();
            },
          };
        },
        record({ forDuration }) {
          const current = capture;
          if (!current) throw denied();
          startPending = current.stream.start();
          void startPending.then(
            () => {
              if (capture !== current) return;
              startedAt = Date.now();
              finishTimer = setTimeout(events.finish, forDuration * 1_000);
            },
            (error: unknown) => {
              if (capture === current) events.interrupt(error instanceof Error ? error : denied());
            },
          );
        },
        stop: stopCapture,
      },
      transcriber: {
        async prepare({ signal }) {
          if (!permitted()) throw denied();
          signal.addEventListener(
            "abort",
            () => {
              speech.cancel();
            },
            { once: true },
          );
          await speech.connect(signal);
          const finish = async () => {
            const result = await speech.stop();
            processed = result?.processed;
            return result?.transcript.trim() || transcript.trim();
          };
          return { locale: "", transcribe: finish, streaming: { finish } };
        },
      },
      sampleRecording: () =>
        startedAt === undefined ? null : { durationMillis: Date.now() - startedAt, metering },
      postProcess: (raw, { signal }) => {
        if (!permitted()) return null;
        if (!processed && !processingSupported && input.outputLanguage !== "english") return null;
        return processNativeDictation({
          transcript: raw,
          signal,
          processed,
          ...(processingSupported
            ? {
                process: (transcript) =>
                  rpc(
                    serverEnvironment.processSpeechDictation,
                    {
                      environmentId,
                      input: { projectId, ...(threadId ? { threadId } : {}), transcript },
                    },
                    signal,
                  ),
              }
            : {}),
          ...(input.outputLanguage === "english"
            ? {
                translate: async (text) =>
                  (
                    await rpc(
                      serverEnvironment.translateSpeechTranscript,
                      {
                        environmentId: chatEnvironmentId,
                        input: { projectId, text },
                      },
                      signal,
                    )
                  ).text,
              }
            : {}),
        }).then((result) => {
          if (result.warning && !signal.aborted)
            Dialog.alert(translate.message("mobile.ui.voiceProcessingFailed"), result.warning);
          return appendVoiceFileContext(result.text, result.references);
        });
      },
    };
  };
}
