import * as Effect from "effect/Effect";
import {
  type ChatAttachment,
  type CommandId,
  type MessageId,
  type MessageReplyReference,
  type ModelSelection,
  type OrchestrationV2Command,
  type ProviderInteractionMode,
  type RuntimeMode,
  type SubagentId,
  type ThreadForkBoundary,
  type ThreadForkWorkspace,
  type ThreadId,
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { remapComposerContextAttachments } from "@t3tools/shared/composerContextReferences";
import type { StartThreadTurnInput, ThreadCommandInput } from "../operations/commands.ts";

type CommandMetadata = Omit<ThreadCommandInput, "threadId">;

export interface BetterT3ThreadTurnInput {
  readonly allowAgentPlanMode?: boolean;
  readonly voiceMode?: boolean;
  readonly deepPlanning?: boolean;
  readonly fetchMode?: "repository-exploration";
  readonly replyTo?: MessageReplyReference;
  readonly replyTopicId?: SubagentId;
  readonly idleGuard?: Extract<
    OrchestrationV2Command,
    { readonly type: "message.dispatch" }
  >["idleGuard"];
}

export type StartThreadReplyInput = Omit<
  Extract<OrchestrationV2Command, { readonly type: "message.reply.start" }>,
  "type" | "commandId" | "createdAt" | "attachments" | "createdBy" | "creationSource"
> &
  CommandMetadata & {
    readonly attachments?: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  };

export type EditThreadMessageInput = Omit<
  Extract<OrchestrationV2Command, { readonly type: "message.edit" }>,
  "type" | "commandId" | "attachments"
> &
  CommandMetadata & {
    readonly attachments?: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  };

export interface ForkThreadInput extends ThreadCommandInput {
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode;
  readonly sourceThreadId: ThreadId;
  readonly boundary: ThreadForkBoundary;
  readonly workspace: ThreadForkWorkspace;
  readonly title?: string;
}

export function betterT3MessageFields(input: StartThreadTurnInput) {
  return {
    ...(input.interactionMode === "default" && input.allowAgentPlanMode === true
      ? { allowAgentPlanMode: true }
      : {}),
    ...(input.interactionMode === "plan" ? { deepPlanning: input.deepPlanning === true } : {}),
    ...(input.voiceMode === true ? { voiceMode: true } : {}),
    ...(input.fetchMode === undefined ? {} : { fetchMode: input.fetchMode }),
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    ...(input.replyTopicId === undefined ? {} : { replyTopicId: input.replyTopicId }),
    ...(input.idleGuard === undefined ? {} : { idleGuard: input.idleGuard }),
  };
}

export function betterT3DispatchFields(input: StartThreadTurnInput) {
  return {
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    ...betterT3MessageFields(input),
  };
}

export function betterT3ThreadOperations<A, E, R, IdE, IdR, UploadE, UploadR>(operations: {
  readonly allocateCommandId: (input: CommandMetadata) => Effect.Effect<CommandId, IdE, IdR>;
  readonly dispatch: (command: OrchestrationV2Command) => Effect.Effect<A, E, R>;
  readonly persistAttachments: (
    threadId: ThreadId,
    messageId: MessageId,
    attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>,
  ) => Effect.Effect<ReadonlyArray<ChatAttachment>, UploadE, UploadR>;
}) {
  const { allocateCommandId, dispatch, persistAttachments } = operations;

  const retryThreadTurn = Effect.fn("EnvironmentCommands.retryThreadTurn")(function* (
    input: Extract<OrchestrationV2Command, { readonly type: "message.retry" }>,
  ) {
    return yield* dispatch(input);
  });

  const startThreadReply = Effect.fn("EnvironmentCommands.startThreadReply")(function* (
    input: StartThreadReplyInput,
  ) {
    const attachments = yield* persistAttachments(
      input.targetThreadId,
      input.messageId,
      input.attachments ?? [],
    );
    const context = remapComposerContextAttachments(
      input.context,
      input.attachments ?? [],
      attachments,
    );
    const { createdAt: _createdAt, attachments: _attachments, ...command } = input;
    return yield* dispatch({
      ...command,
      type: "message.reply.start",
      createdBy: "user",
      creationSource: input.creationSource ?? "web",
      commandId: yield* allocateCommandId(input),
      attachments,
      ...(context === undefined ? {} : { context }),
    });
  });

  const editThreadMessage = Effect.fn("EnvironmentCommands.editThreadMessage")(function* (
    input: EditThreadMessageInput,
  ) {
    const attachments =
      input.attachments === undefined
        ? undefined
        : yield* persistAttachments(input.threadId, input.messageId, input.attachments);
    const { createdAt: _createdAt, attachments: _attachments, ...command } = input;
    return yield* dispatch({
      ...command,
      type: "message.edit",
      commandId: yield* allocateCommandId(input),
      ...(attachments === undefined ? {} : { attachments }),
    });
  });

  const forkThread = Effect.fn("EnvironmentCommands.forkThread")(function* (
    input: ForkThreadInput,
  ) {
    return yield* dispatch({
      type: "thread.fork",
      commandId: yield* allocateCommandId(input),
      createdBy: "user",
      creationSource: input.creationSource ?? "web",
      ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
      ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
      ...(input.interactionMode === undefined ? {} : { interactionMode: input.interactionMode }),
      sourceThreadId: input.sourceThreadId,
      targetThreadId: input.threadId,
      sourcePoint:
        input.boundary.kind === "message"
          ? { type: "message", messageId: input.boundary.messageId }
          : { type: "proposed_plan", planId: input.boundary.planId },
      workspaceStrategy:
        input.workspace.mode === "worktree"
          ? {
              type: "worktree",
              baseRef: input.workspace.baseBranch ?? "HEAD",
              startFromOrigin: input.workspace.startFromOrigin,
            }
          : { type: "root" },
      ...(input.title === undefined ? {} : { title: input.title }),
    });
  });

  return { retryThreadTurn, startThreadReply, editThreadMessage, forkThread };
}
