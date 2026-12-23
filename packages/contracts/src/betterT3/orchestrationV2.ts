import * as Schema from "effect/Schema";
import {
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  SubagentId,
  ThreadId,
  TrimmedNonEmptyString,
} from "../baseSchemas.ts";
import { DecisionUsage } from "../decision.ts";
import { ModelSelection } from "../modelSelection.ts";

export const OrchestrationV2DeepPlanCapability = Schema.Union([
  Schema.Struct({
    supported: Schema.Literal(true),
    readOnlyPlan: Schema.Literals(["sandbox", "native", "harness"]),
  }),
  Schema.Struct({ supported: Schema.Literal(false), reason: Schema.String }),
]);
export type OrchestrationV2DeepPlanCapability = typeof OrchestrationV2DeepPlanCapability.Type;

export const OrchestrationV2MessageReply = Schema.Struct({
  replyTopicId: SubagentId,
  sourceThreadId: ThreadId,
  messageId: MessageId,
});
export type OrchestrationV2MessageReply = typeof OrchestrationV2MessageReply.Type;

// Checkpoints contain opaque references only. The next turn resolves their current source.
export const OrchestrationV2CompactionReferences = Schema.Struct({
  projectId: ProjectId,
  workspaceFingerprint: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  revision: NonNegativeInt,
  ids: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(512))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(12),
  ),
});
export type OrchestrationV2CompactionReferences = typeof OrchestrationV2CompactionReferences.Type;

export const OrchestrationV2ContextCompactionCheckpoint = Schema.Struct({
  version: Schema.Literal(1),
  prefixMessageCount: PositiveInt,
  prefixFingerprint: Schema.String,
  summary: Schema.String.check(Schema.isMaxLength(32_000)),
  modelSelection: ModelSelection,
  summaryModelSelection: Schema.optional(ModelSelection),
  agentModelSelection: ModelSelection,
  mode: Schema.Literals(["summary", "selection"]),
  cwd: Schema.String,
  sourceRuntimeSessionId: Schema.NullOr(Schema.String),
  projectReferences: Schema.optionalKey(OrchestrationV2CompactionReferences),
});
export type OrchestrationV2ContextCompactionCheckpoint =
  typeof OrchestrationV2ContextCompactionCheckpoint.Type;

export const OrchestrationV2AutoReasoningDiagnostic = Schema.Struct({
  routerModel: Schema.NullOr(Schema.Struct({ instanceId: Schema.String, model: Schema.String })),
  effort: Schema.String,
  durationMs: Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0)),
  fallback: Schema.Boolean,
  usage: Schema.optional(DecisionUsage),
});
export type OrchestrationV2AutoReasoningDiagnostic =
  typeof OrchestrationV2AutoReasoningDiagnostic.Type;

export const OrchestrationV2SubagentUsage = Schema.Struct({
  totalTokens: NonNegativeInt,
  inputTokens: Schema.optional(NonNegativeInt),
  cachedInputTokens: Schema.optional(NonNegativeInt),
  outputTokens: Schema.optional(NonNegativeInt),
  reasoningOutputTokens: Schema.optional(NonNegativeInt),
  toolUses: Schema.optional(NonNegativeInt),
  durationMs: Schema.optional(NonNegativeInt),
});
export type OrchestrationV2SubagentUsage = typeof OrchestrationV2SubagentUsage.Type;

/**
 * Set when the card asks the user to approve an action instead of typing a secret.
 * The server composes `lines`; they never hold a secret value.
 */
export const OrchestrationV2SecretRequestConfirm = Schema.Struct({
  kind: Schema.Literals(["vault_write", "vault_refresh"]),
  lines: Schema.Array(Schema.String),
});
export type OrchestrationV2SecretRequestConfirm = typeof OrchestrationV2SecretRequestConfirm.Type;
