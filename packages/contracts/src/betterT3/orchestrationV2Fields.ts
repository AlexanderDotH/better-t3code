import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AgentAppId } from "../agentApps.ts";
import {
  CommandId,
  MessageId,
  NonNegativeInt,
  PlanId,
  RunAttemptId,
  RunId,
  SubagentId,
  ThreadId,
  TrimmedNonEmptyString,
} from "../baseSchemas.ts";
import { ChatAttachment } from "../chatAttachment.ts";
import { OrchestrationMessageContext } from "../composerContext.ts";
import {
  ClientThreadDeepPlanUpdateCommand,
  DeepPlanExecutionContext,
  DeepPlanRunId,
  DeepPlanRunReference,
  StoredDeepPlanRun,
  ThreadDeepPlanAdvanceCommand,
  ThreadDeepPlanStartCommand,
  ThreadDeepPlanUpdateCommand,
} from "../deepPlanning.ts";
import { OrchestrationHarnessSyncState } from "../harnessChatSync.ts";
import { MessageReplyReference } from "../messageReplies.ts";
import { ModelSelection } from "../modelSelection.ts";
import { ProviderInstanceId } from "../providerInstance.ts";
import { ProviderInteractionMode, RuntimeMode } from "../providerPolicy.ts";
import type { OrchestrationV2Actor, OrchestrationV2CreationSource } from "../orchestrationV2.ts";
import {
  OrchestrationV2AutoReasoningDiagnostic,
  OrchestrationV2ContextCompactionCheckpoint,
  OrchestrationV2MessageReply,
} from "./orchestrationV2.ts";

const LenientDeepPlanExecution = Schema.UndefinedOr(DeepPlanExecutionContext).pipe(
  Schema.catchDecoding(() => Effect.succeedSome(undefined)),
);

const FetchWorkerContext = Schema.Struct({
  commandExecutionPolicy: Schema.Literal("deny"),
  deepPlanRunId: Schema.optional(DeepPlanRunId),
});

const threadFields = {
  contextCompaction: Schema.optional(
    Schema.Struct({
      checkpoint: OrchestrationV2ContextCompactionCheckpoint,
      state: Schema.Literals(["prepared", "applied"]),
    }),
  ),
  pendingHistoryEdit: Schema.optional(CommandId),
  deepPlanExecution: Schema.optional(LenientDeepPlanExecution),
  fetchWorker: Schema.optional(FetchWorkerContext),
  generalSubagent: Schema.optional(Schema.Literal(true)),
  deepPlan: Schema.optional(Schema.NullOr(StoredDeepPlanRun)),
  harnessSync: Schema.optional(Schema.NullOr(OrchestrationHarnessSyncState)),
  messageReply: Schema.optional(OrchestrationV2MessageReply),
};

export const BetterT3AppThreadFields = {
  ...threadFields,
  forkHistoryItemCount: Schema.optional(NonNegativeInt),
  editedAppId: Schema.optionalKey(AgentAppId),
};

export const BetterT3ThreadShellFields = {
  ...threadFields,
  editedAppId: BetterT3AppThreadFields.editedAppId,
  replyRetryMessageId: Schema.optional(MessageId),
};

const AdditionalRunContext = Schema.String.check(Schema.isMaxLength(128_000));

export const BetterT3RunFields = {
  allowAgentPlanMode: Schema.optional(Schema.Literal(true)),
  voiceMode: Schema.optional(Schema.Literal(true)),
  planModeContinuationOfRunId: Schema.optional(RunId),
  interactionMode: Schema.optional(ProviderInteractionMode),
  additionalContext: Schema.optional(AdditionalRunContext),
  resolvedModelSelection: Schema.optional(ModelSelection),
  autoReasoning: Schema.optional(OrchestrationV2AutoReasoningDiagnostic),
  fetchContext: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
  deepPlanRunId: Schema.optional(DeepPlanRunId),
};

export const BetterT3MessageReplyFields = {
  replyTo: Schema.optional(MessageReplyReference),
  replyTopicId: Schema.optional(SubagentId),
};

export const BetterT3UserMessageFields = {
  ...BetterT3MessageReplyFields,
  /** The user spoke this message in voice mode. */
  voiceMode: Schema.optional(Schema.Literal(true)),
};

export const BetterT3ConversationMessageFields = {
  ...BetterT3UserMessageFields,
  fetchMode: Schema.optional(Schema.Literal("repository-exploration")),
};

export const BetterT3MessageDispatchFields = {
  allowAgentPlanMode: Schema.optional(Schema.Boolean),
  voiceMode: Schema.optional(Schema.Boolean),
  deepPlanning: Schema.optional(Schema.Boolean),
  ...BetterT3MessageReplyFields,
  fetchMode: Schema.optional(Schema.Literal("repository-exploration")),
  idleGuard: Schema.optional(
    Schema.Struct({
      latestRunId: Schema.optional(Schema.NullOr(RunId)),
      latestUserMessageId: Schema.optional(Schema.NullOr(MessageId)),
    }),
  ),
};

export const BetterT3MessageDispatchCommandFields = {
  ...BetterT3MessageDispatchFields,
  additionalContext: Schema.optional(AdditionalRunContext),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
};

export const BetterT3SourcePlanReference = Schema.Struct({
  threadId: ThreadId,
  planId: PlanId,
  deepPlan: Schema.optional(DeepPlanRunReference),
});

export const BetterT3DelegatedTaskFields = {
  fetchWorker: Schema.optional(FetchWorkerContext),
  generalSubagent: Schema.optional(Schema.Literal(true)),
};

export const betterT3Commands = (creationFields: {
  readonly createdBy: typeof OrchestrationV2Actor;
  readonly creationSource: typeof OrchestrationV2CreationSource;
}) =>
  [
    ThreadDeepPlanStartCommand,
    ClientThreadDeepPlanUpdateCommand,
    Schema.Struct({
      type: Schema.Literal("message.edit"),
      commandId: CommandId,
      threadId: ThreadId,
      messageId: MessageId,
      expectedText: Schema.String,
      text: TrimmedNonEmptyString,
      attachments: Schema.optional(Schema.Array(ChatAttachment)),
    }),
    Schema.Struct({
      type: Schema.Literal("message.reply.start"),
      ...creationFields,
      commandId: CommandId,
      threadId: ThreadId,
      messageId: MessageId,
      replyTopicId: SubagentId,
      targetThreadId: ThreadId,
      text: Schema.String,
      replyTo: MessageReplyReference,
      attachments: Schema.Array(ChatAttachment),
      context: Schema.optional(OrchestrationMessageContext),
      modelSelection: ModelSelection,
      runtimeMode: RuntimeMode,
      interactionMode: ProviderInteractionMode,
    }),
    Schema.Struct({
      type: Schema.Literal("message.retry"),
      commandId: CommandId,
      threadId: ThreadId,
      messageId: MessageId,
      runId: Schema.NullOr(RunId),
      modelSelection: Schema.optional(ModelSelection),
      fetchMode: Schema.optional(Schema.NullOr(Schema.Literal("repository-exploration"))),
    }),
  ] as const;

export const BetterT3InternalCommands = [
  Schema.Struct({
    type: Schema.Literal("thread.plan-mode.enter"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    attemptId: RunAttemptId,
    providerInstanceId: ProviderInstanceId,
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.reasoning.complete"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    selection: ModelSelection,
    diagnostic: Schema.optional(OrchestrationV2AutoReasoningDiagnostic),
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.voice-model.complete"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    selection: ModelSelection,
  }),
  Schema.Struct({
    type: Schema.Literal("thread.context-compaction.update"),
    commandId: CommandId,
    threadId: ThreadId,
    checkpoint: OrchestrationV2ContextCompactionCheckpoint,
    savedState: Schema.Literals(["prepared", "applied"]),
  }),
  Schema.Struct({
    type: Schema.Literal("prepared-run.fetch.complete"),
    commandId: CommandId,
    threadId: ThreadId,
    runId: RunId,
    context: Schema.optional(Schema.String.check(Schema.isMaxLength(64_000))),
  }),
  ThreadDeepPlanUpdateCommand,
  ThreadDeepPlanAdvanceCommand,
] as const;
