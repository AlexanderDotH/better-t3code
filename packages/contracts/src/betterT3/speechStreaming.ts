import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "../baseSchemas.ts";
import {
  AssemblyAiSpeechContext,
  AssemblyAiVoiceSettings,
  SpeechProcessDictationResult,
} from "./speech.ts";

export const AssemblyAiStreamingTokenResult = Schema.Struct({
  token: TrimmedNonEmptyString,
  websocketUrl: TrimmedNonEmptyString,
  expiresInSeconds: PositiveInt,
  sampleRate: PositiveInt,
  encoding: TrimmedNonEmptyString,
  speechModel: TrimmedNonEmptyString,
  context: AssemblyAiSpeechContext,
  options: Schema.optionalKey(AssemblyAiVoiceSettings),
});
export type AssemblyAiStreamingTokenResult = typeof AssemblyAiStreamingTokenResult.Type;

export const SpeechStreamingSessionId = TrimmedNonEmptyString.pipe(
  Schema.brand("SpeechStreamingSessionId"),
);
export type SpeechStreamingSessionId = typeof SpeechStreamingSessionId.Type;

export const SpeechStreamingSessionStartResult = Schema.Struct({
  sessionId: SpeechStreamingSessionId,
  advancedMode: Schema.optionalKey(Schema.Boolean),
});
export type SpeechStreamingSessionStartResult = typeof SpeechStreamingSessionStartResult.Type;

export const SpeechStreamingAudioInput = Schema.Struct({
  sessionId: SpeechStreamingSessionId,
  audio: Schema.Uint8Array,
});
export type SpeechStreamingAudioInput = typeof SpeechStreamingAudioInput.Type;

export const SpeechStreamingSessionInput = Schema.Struct({
  sessionId: SpeechStreamingSessionId,
});
export type SpeechStreamingSessionInput = typeof SpeechStreamingSessionInput.Type;

export const SpeechStreamingTranscriptResult = Schema.Struct({
  transcript: Schema.String,
  processed: Schema.optionalKey(SpeechProcessDictationResult),
});
export type SpeechStreamingTranscriptResult = typeof SpeechStreamingTranscriptResult.Type;

export class SpeechStreamingProxyError extends Schema.TaggedError<SpeechStreamingProxyError>()(
  "SpeechStreamingProxyError",
  { reason: TrimmedNonEmptyString },
) {
  override get message(): string {
    return `Voice streaming error: ${this.reason}`;
  }
}

export class AssemblyAiStreamingTokenError extends Schema.TaggedError<AssemblyAiStreamingTokenError>()(
  "AssemblyAiStreamingTokenError",
  {
    reason: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `AssemblyAI streaming token error: ${this.reason}`;
  }
}
