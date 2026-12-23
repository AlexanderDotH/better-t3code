import * as Schema from "effect/Schema";
import { NonNegativeInt, TrimmedNonEmptyString } from "../baseSchemas.ts";

export const UsageSpeed = Schema.Literals(["standard", "fast", "ultrafast"]);
export type UsageSpeed = typeof UsageSpeed.Type;

const UsageProject = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
});
export type UsageProject = typeof UsageProject.Type;

/** Best-effort attribution for one provider model call. */
export const UsageCallKind = Schema.Literals([
  "root",
  "subagent",
  "metadata",
  "auto-reasoning",
  "unknown",
]);
export type UsageCallKind = typeof UsageCallKind.Type;

/**
 * Content-free context diagnostics observed in provider transcripts.
 *
 * These counters deliberately contain no session ids, prompts, summaries, or
 * project-memory text.
 */
export const UsageContextDiagnostics = Schema.Struct({
  nativeForks: NonNegativeInt,
  compactHandoffs: NonNegativeInt,
  totalHandoffChars: NonNegativeInt,
  compactionEvents: NonNegativeInt,
  maxContextTokens: NonNegativeInt,
  instructionChars: Schema.optional(NonNegativeInt),
  memoryInjectionChars: Schema.optional(NonNegativeInt),
  toolSchemaChars: Schema.optional(NonNegativeInt),
  subagentResultChars: Schema.optional(NonNegativeInt),
  toolDigestChars: Schema.optional(NonNegativeInt),
  autoRoutingChars: Schema.optional(NonNegativeInt),
});
export type UsageContextDiagnostics = typeof UsageContextDiagnostics.Type;

export const BetterT3UsageBucketFields = {
  speed: Schema.optional(UsageSpeed),
  project: Schema.optional(UsageProject),
  /** Missing on older servers and mapped to `unknown` by current clients. */
  callKind: Schema.optional(UsageCallKind),
  /** Present only when the provider transcript exposes content-free signals. */
  diagnostics: Schema.optional(UsageContextDiagnostics),
};

export const BetterT3UsageSourceFields = {
  distinctSessionsBySpeed: Schema.optional(Schema.Record(UsageSpeed, NonNegativeInt)),
  action: Schema.optionalKey(Schema.Literal("enableCursorKeychain")),
};
