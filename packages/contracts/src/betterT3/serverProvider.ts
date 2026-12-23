import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "../baseSchemas.ts";

export const ProviderAuthFlow = Schema.Literals(["browser", "device-code"]);
export type ProviderAuthFlow = typeof ProviderAuthFlow.Type;

export const ServerProviderAuthCredential = Schema.Struct({
  kind: Schema.Literal("api-key"),
  label: TrimmedNonEmptyString,
  placeholder: Schema.optional(TrimmedNonEmptyString),
});
export type ServerProviderAuthCredential = typeof ServerProviderAuthCredential.Type;

export const ServerProviderAuthCapabilities = Schema.Struct({
  flows: Schema.Array(ProviderAuthFlow),
  canDisconnect: Schema.Boolean,
  credential: Schema.optional(ServerProviderAuthCredential),
});
export type ServerProviderAuthCapabilities = typeof ServerProviderAuthCapabilities.Type;

export const ServerProviderPlan = Schema.Struct({
  id: Schema.optional(TrimmedNonEmptyString),
  label: TrimmedNonEmptyString,
});
export type ServerProviderPlan = typeof ServerProviderPlan.Type;

export const ServerProviderRateLimitStatus = Schema.Literals([
  "available",
  "limited",
  "exhausted",
  "unknown",
]);
export type ServerProviderRateLimitStatus = typeof ServerProviderRateLimitStatus.Type;

export const ServerProviderRateLimit = Schema.Struct({
  status: ServerProviderRateLimitStatus,
  limit: Schema.optional(NonNegativeInt),
  remaining: Schema.optional(NonNegativeInt),
  resetsAt: Schema.optional(IsoDateTime),
  retryAfterSeconds: Schema.optional(NonNegativeInt),
  message: Schema.optional(TrimmedNonEmptyString),
});
export type ServerProviderRateLimit = typeof ServerProviderRateLimit.Type;

export const ServerProviderNativeSubagents = Schema.Struct({
  toolName: TrimmedNonEmptyString,
  maxRecommendedSubagents: PositiveInt,
});
export type ServerProviderNativeSubagents = typeof ServerProviderNativeSubagents.Type;

export const ServerProviderFetchWorkerCommandExecutionPolicy = Schema.Literals([
  "read-only-sandbox",
  "deny",
]);
export type ServerProviderFetchWorkerCommandExecutionPolicy =
  typeof ServerProviderFetchWorkerCommandExecutionPolicy.Type;

export const ServerProviderFetchWorkers = Schema.Struct({
  maxRecommendedWorkers: PositiveInt,
  commandExecutionPolicy: ServerProviderFetchWorkerCommandExecutionPolicy,
});
export type ServerProviderFetchWorkers = typeof ServerProviderFetchWorkers.Type;

export const ServerProviderRuntimeCapabilities = Schema.Struct({
  nativeThreadFork: Schema.optional(Schema.Boolean),
  manualCompaction: Schema.optional(Schema.Boolean),
});
export type ServerProviderRuntimeCapabilities = typeof ServerProviderRuntimeCapabilities.Type;

/** What a provider can do with a recording of the user's voice. Absent means nothing. */
export const ServerProviderVoiceInput = Schema.Struct({
  /** Its own speech service transcribes a finished recording, on the account signed in now. */
  transcription: Schema.optional(Schema.Boolean),
  /** Audio attachments reach the model as sound, for models whose input modalities include audio. */
  audioMessages: Schema.optional(Schema.Boolean),
});
export type ServerProviderVoiceInput = typeof ServerProviderVoiceInput.Type;
