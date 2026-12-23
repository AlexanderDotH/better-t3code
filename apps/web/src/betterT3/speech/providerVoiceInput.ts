import type { ProviderVoiceInput } from "../../speech/browserVoiceInput";
import { type PreparedConnection } from "@t3tools/client-runtime/connection";
import { type VoiceInputErrorCode } from "@t3tools/client-runtime/voice-input";
import { VoiceTranscriptionError } from "@t3tools/client-runtime/voice-input";
import { createBrowserPcmCapture } from "../../speech/browserPcmCapture";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { m } from "../../i18n/messages";
import { msg } from "gt-react";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { throwIfVoiceTranscriptionAborted } from "@t3tools/client-runtime/voice-input";
import { transcribeProviderPcm } from "@t3tools/client-runtime/voice-input";
/**
 * Records for the chat's own provider: its model hears the recording, or its speech service
 * transcribes it. The route is read when the recording ends, so switching the model while
 * speaking never hands a recording to a model that cannot hear it.
 */
export function createProviderVoiceInputPlatform(input: {
  readonly getProvider: () => ProviderVoiceInput | null;
  /** The draft environment's current connection; a reconnect during the recording replaces it. */
  readonly getConnection: () => PreparedConnection | null;
  readonly attachRecording: (wav: ArrayBuffer) => Promise<void>;
  readonly hasAudioConsent: () => boolean;
  readonly getMicrophoneId: () => string | Promise<string>;
  readonly onLevel: (level: number) => void;
  readonly onDurationLimit: () => void;
  readonly onError: (message: string, code?: VoiceInputErrorCode) => void;
}) {
  return createBrowserPcmCapture(input, async () => {
    return {
      locale: "auto",
      transcribe: async (uri, { signal }) => {
        const provider = input.getProvider();
        if (!provider)
          throw new VoiceTranscriptionError({
            code: "transcription-failed",
            message: m(
              msg("The selected model can’t take this recording. Switch models, then try again."),
            ),
          });
        const audio = await (await fetch(uri, { signal })).arrayBuffer();
        throwIfVoiceTranscriptionAborted(signal);
        if (!input.hasAudioConsent())
          throw new VoiceTranscriptionError({
            code: "cancelled",
            message: m(msg("Voice transcription was cancelled.")),
          });
        if (provider.route === "audio-message") {
          await input.attachRecording(encodeSpeechWav(new Float32Array(audio)));
          return null;
        }
        const connection = input.getConnection();
        if (!connection)
          throw new VoiceTranscriptionError({
            code: "transcription-failed",
            message: m(msg("Reconnect to this chat’s environment, then try again.")),
          });
        const result = await runEnvironmentSpeech(
          transcribeProviderPcm(
            connection,
            provider.instanceId,
            new Uint8Array(audio),
            input.hasAudioConsent,
          ),
          { signal },
        );
        throwIfVoiceTranscriptionAborted(signal);
        return result.text;
      },
    };
  });
}
