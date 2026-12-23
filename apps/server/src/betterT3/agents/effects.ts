import {
  IsoDateTime,
  NodeId,
  PositiveInt,
  ProjectAgentMessageId,
  ProjectAgentMessageKind,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** The outbox effects only this fork writes. */
export const BETTER_T3_EFFECT_REQUESTS = [
  Schema.Struct({
    type: Schema.Literal("project-agent.message.deliver"),
    projectId: ProjectId,
    messageId: ProjectAgentMessageId,
    senderThreadId: ThreadId,
    senderTitle: Schema.String,
    kind: ProjectAgentMessageKind,
    body: Schema.String,
    sentAt: IsoDateTime,
    direction: Schema.Literals(["sent", "received"]),
    recipientCount: PositiveInt,
    wake: Schema.optional(Schema.Struct({ latestRunId: Schema.NullOr(RunId) })),
  }),
  Schema.Struct({
    type: Schema.Literal("general-subagent.deadline"),
    parentThreadId: ThreadId,
    taskId: NodeId,
  }),
] as const;

export const BETTER_T3_REPLAY_SAFE_EFFECT_TYPES = [
  "project-agent.message.deliver",
  "general-subagent.deadline",
] as const;

/** A deadline waits for minutes, so the thread's ordered effects must not queue behind it. */
export const BETTER_T3_UNORDERED_EFFECT_TYPES = [
  "thread-title.generate",
  "general-subagent.deadline",
] as const;
