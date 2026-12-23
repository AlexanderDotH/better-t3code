import {
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
  transcribeProviderPcm,
} from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type {
  AssemblyAiStreamingTokenResult,
  CloudSpeechModelId,
  CloudSpeechProvider,
  ProviderInstanceId,
  SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { msg } from "gt-react";

import { m } from "../betterT3/messages";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "./appleSpeech";
import { voiceRecordingFile } from "./browserVoiceInput";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";

/** Where voice mode may send audio: the destination chosen in Voice settings, resolved for one chat. */
export type VoiceModeRoute =
  | {
      readonly kind: "assembly-ai";
      readonly grantId: string;
      readonly createToken: () => Promise<AssemblyAiStreamingTokenResult>;
    }
  | {
      readonly kind: "provider";
      readonly grantId: string;
      readonly connection: PreparedConnection;
      readonly instanceId: ProviderInstanceId;
    }
  | {
      readonly kind: "audio-message";
      readonly grantId: string;
      readonly instanceId: ProviderInstanceId;
      readonly model: string;
    }
  | { readonly kind: "device"; readonly grantId: string }
  | {
      readonly kind: "environment";
      readonly grantId: string;
      readonly prepared: PreparedConnection;
      readonly cloudProvider?: CloudSpeechProvider | undefined;
      readonly cloudModel?: CloudSpeechModelId | undefined;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

export type VoiceSentence =
  | string
  | { readonly file: File; readonly instanceId: ProviderInstanceId; readonly model: string };

export type VoiceModeTranscriber =
  | {
      readonly kind: "streaming";
      readonly createToken: () => Promise<AssemblyAiStreamingTokenResult>;
    }
  | {
      readonly kind: "sentences";
      readonly transcribe: (pcm: Float32Array, signal: AbortSignal) => Promise<VoiceSentence>;
    };

/** One string per route, so a changed destination or grant ends a running session. */
export function voiceModeRouteKey(route: VoiceModeRoute): string {
  switch (route.kind) {
    case "unavailable":
      return "unavailable";
    case "environment":
      return `${route.kind}:${route.grantId}:${route.cloudProvider ?? ""}:${route.cloudModel ?? ""}`;
    case "audio-message":
      return JSON.stringify([route.kind, route.grantId, route.instanceId, route.model]);
    case "provider":
      return `${route.kind}:${route.grantId}:${route.instanceId}`;
    default:
      return `${route.kind}:${route.grantId}`;
  }
}

const pcmBytes = (pcm: Float32Array) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** Uses the same transcription calls as dictation, minus the optional cleanup model. */
export function createVoiceModeTranscriber(
  route: Exclude<VoiceModeRoute, { kind: "unavailable" }>,
  input: {
    readonly hasAudioConsent: () => boolean;
    readonly readOptions: () => SpeechTranscriptionOptions;
  },
): VoiceModeTranscriber {
  const { hasAudioConsent } = input;
  switch (route.kind) {
    case "assembly-ai":
      return { kind: "streaming", createToken: route.createToken };
    case "audio-message":
      return {
        kind: "sentences",
        transcribe: async (pcm) => ({
          file: voiceRecordingFile(encodeSpeechWav(pcm)),
          instanceId: route.instanceId,
          model: route.model,
        }),
      };
    case "provider":
      return {
        kind: "sentences",
        transcribe: async (pcm, signal) =>
          (
            await runEnvironmentSpeech(
              transcribeProviderPcm(
                route.connection,
                route.instanceId,
                pcmBytes(pcm),
                hasAudioConsent,
              ),
              { signal },
            )
          ).text,
      };
    case "environment":
      return {
        kind: "sentences",
        transcribe: async (pcm, signal) =>
          (
            await runEnvironmentSpeech(
              route.cloudProvider
                ? transcribeCloudPcm(
                    route.prepared,
                    route.cloudProvider,
                    pcmBytes(pcm),
                    input.readOptions(),
                    hasAudioConsent,
                    route.cloudModel,
                  )
                : transcribeEnvironmentPcm(
                    route.prepared,
                    pcmBytes(pcm),
                    input.readOptions(),
                    hasAudioConsent,
                  ),
              { signal },
            )
          ).text,
      };
    case "device": {
      let locale: Promise<string> | null = null;
      return {
        kind: "sentences",
        transcribe: async (pcm, signal) => {
          const appleSpeech = window.desktopBridge?.appleSpeech;
          if (!appleSpeech) throw new Error(m(msg("Apple Speech is not available on this Mac.")));
          locale ??= appleSpeech
            .prepare(
              resolveAppleSpeechLocale(
                readAppleSpeechLocales(),
                input.readOptions().speechLanguage,
                window.desktopBridge?.getPreferredSystemLanguages?.() ?? [],
              ) ?? navigator.language,
            )
            .then((prepared) => {
              if (prepared.ok) return prepared.value;
              locale = null;
              throw new Error(m(msg("Apple Speech is not available on this Mac.")));
            });
          const prepared = await locale;
          signal.throwIfAborted();
          if (!hasAudioConsent()) throw new Error(m(msg("Voice transcription was cancelled.")));
          const result = await appleSpeech.transcribe({ locale: prepared, pcm: pcmBytes(pcm) });
          signal.throwIfAborted();
          if (!result.ok) throw new Error("Apple Speech could not transcribe.");
          return result.value;
        },
      };
    }
  }
}
