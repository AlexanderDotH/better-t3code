import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type ProviderInstanceId,
  ProviderSpeechError,
} from "@t3tools/contracts";
import { encodeSpeechPcmRequest } from "@t3tools/shared/speech";
import type { PreparedConnection } from "../connection/model.ts";
import { VoiceTranscriptionError } from "../voice-input/transcription.ts";
import { request } from "../voice-input/environment.ts";

const isProviderSpeechError = Schema.is(ProviderSpeechError);

/** Sends a recording to the speech service of the provider instance the draft talks to. */
export const transcribeProviderPcm = (
  prepared: PreparedConnection,
  instanceId: ProviderInstanceId,
  pcm: Uint8Array,
  canSend: () => boolean,
) =>
  request({
    group: "voice",
    prepared,
    method: "POST",
    canSend,
    timeoutMs: 130_000,
    path: (urls) => urls.transcribeProvider({ params: { instanceId } }),
    run: ({ client, headers }) =>
      client.transcribeProvider({
        headers,
        params: { instanceId },
        // The provider decides on language and wording, so personal options stay here.
        payload: encodeSpeechPcmRequest(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
      }),
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "RemoteEnvironmentAuthFetchError" && isProviderSpeechError(error.cause)
        ? new VoiceTranscriptionError({
            code: "transcription-failed",
            message: error.cause.message,
          })
        : error,
    ),
  );
