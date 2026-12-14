import { EnvironmentSpeechTranscriptionResult, ProviderSpeechError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

/** ChatGPT's dictation endpoint; the Codex app and CLI send their recordings here. */
export const CHATGPT_TRANSCRIBE_URL = "https://chatgpt.com/backend-api/transcribe";

export const OPENAI_TRANSCRIPTION = {
  url: "https://api.openai.com/v1/audio/transcriptions",
  model: "gpt-transcribe",
};

export function recordingForm(wav: ArrayBuffer, fields: Readonly<Record<string, string>> = {}) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set("file", new Blob([wav], { type: "audio/wav" }), "audio.wav");
  return form;
}

/** Sends a recording with the provider's credential, which never follows a redirect. */
export const sendRecording = Effect.fn("sendRecording")(function* (
  provider: string,
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.mapError((cause) => new ProviderSpeechError({ provider, reason: "unavailable", cause })),
  );
});

export const readTranscript = Effect.fn("readTranscript")(function* (
  provider: string,
  response: HttpClientResponse.HttpClientResponse,
) {
  if (response.status < 200 || response.status >= 300)
    return yield* new ProviderSpeechError({
      provider,
      reason:
        response.status === 429
          ? "rate-limit"
          : response.status === 401 || response.status === 403
            ? "signed-out"
            : "unavailable",
      cause: response.status,
    });
  const { text } = yield* HttpClientResponse.schemaBodyJson(EnvironmentSpeechTranscriptionResult)(
    response,
  ).pipe(
    Effect.mapError((cause) => new ProviderSpeechError({ provider, reason: "unavailable", cause })),
  );
  return text.trim();
});

export const transcribeWithOpenAiKey = Effect.fn("transcribeWithOpenAiKey")(function* (input: {
  readonly provider: string;
  readonly apiKey: Redacted.Redacted<string>;
  readonly wav: ArrayBuffer;
}) {
  const response = yield* sendRecording(
    input.provider,
    HttpClientRequest.post(OPENAI_TRANSCRIPTION.url).pipe(
      HttpClientRequest.bearerToken(input.apiKey),
      HttpClientRequest.bodyFormData(
        recordingForm(input.wav, { model: OPENAI_TRANSCRIPTION.model }),
      ),
    ),
  );
  return yield* readTranscript(input.provider, response);
});
