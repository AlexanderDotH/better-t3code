import {
  isOrchestrationV2WorkActive,
  isProviderNativeSubagentThread,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  resolveResultlessRetryTarget,
  type ThreadId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { buildMessageReplyHandoff } from "../../messageReplies/MessageReplyPrompt.ts";
import { isActiveRun } from "../../orchestration-v2/CommandPolicy.ts";
import type { PendingOrchestrationEffectV2 } from "../../orchestration-v2/EffectOutbox.ts";
import { assertReplySourceAvailable } from "../../orchestration-v2/ReplyThreadScope.ts";
import { supportsAgentPlanMode } from "../../provider/DeepPlanSupport.ts";
import type {
  CommandOf,
  CommandTools,
  MessageDispatchCommand,
  PendingEffects,
  PendingEvents,
} from "./orchestratorTools.ts";
import { withMessageOptions } from "./messageStart.ts";

export const makeBetterT3MessageCommands = (tools: CommandTools) => {
  const {
    dispatchMessage,
    emit,
    findThread,
    getProjectionWithPendingEvents,
    mapDispatchError,
    projectionStore,
    providerAdapters,
    refuse,
  } = tools;

  const editMessage = Effect.fn("Orchestrator.editMessage")(function* (
    command: CommandOf<"message.edit">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(
        command.threadId,
        ["messages", "runs", "turnItems", "providerTurns", "subagents", "providerThreads"],
        {
          messageIds: [command.messageId],
          turnItemTypes: ["user_message", "assistant_message", "run_interrupt_request"],
        },
      )
      .pipe(mapDispatchError(command));
    const message = projection.messages.find((candidate) => candidate.id === command.messageId);
    if (
      message === undefined ||
      projection.thread.archivedAt !== null ||
      projection.thread.deletedAt !== null ||
      message.role === "system" ||
      message.streaming ||
      projection.thread.harnessSync != null ||
      projection.providerTurns.some((turn) => turn.status === "running") ||
      projection.subagents.some((task) => isOrchestrationV2WorkActive(task.status)) ||
      projection.providerThreads.some((thread) =>
        backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []),
      ) ||
      projection.turnItems.some(
        (item) => item.type === "run_interrupt_request" && isOrchestrationV2WorkActive(item.status),
      ) ||
      message.text !== command.expectedText ||
      projection.runs.some(
        (run) => isActiveRun(run) || run.status === "queued" || run.status === "preparing",
      )
    )
      return yield* refuse(command, "The message changed or its run is still active.");
    const now = yield* DateTime.now;
    const attachments = command.attachments ?? message.attachments;
    // Older forks resolve this immutable pre-edit message instead of copying the full history.
    yield* emit(
      events,
      command,
    )({
      type: "message.updated",
      threadId: command.threadId,
      occurredAt: now,
      payload: message,
    });
    yield* emit(
      events,
      command,
    )({
      type: "thread.metadata-updated",
      threadId: command.threadId,
      occurredAt: now,
      payload: { ...projection.thread, pendingHistoryEdit: command.commandId, updatedAt: now },
    });
    yield* emit(
      events,
      command,
    )({
      type: "message.updated",
      threadId: command.threadId,
      occurredAt: now,
      payload: { ...message, text: command.text, attachments, updatedAt: now },
    });
    for (const item of projection.turnItems) {
      if (
        (item.type === "user_message" || item.type === "assistant_message") &&
        item.messageId === command.messageId
      )
        yield* emit(
          events,
          command,
        )({
          type: "turn-item.updated",
          threadId: command.threadId,
          occurredAt: now,
          payload: { ...item, text: command.text, attachments, updatedAt: now },
        });
    }
    const retainedAttachmentIds = new Set(attachments.map((attachment) => attachment.id));
    const removedAttachments = message.attachments
      .filter((attachment) => !retainedAttachmentIds.has(attachment.id))
      .map((attachment) => attachment.id);
    if (removedAttachments.length > 0)
      yield* Ref.update(effects, (current) => [
        ...current,
        {
          id: `effect:${command.commandId}:attachment.cleanup`,
          commandId: command.commandId,
          threadId: command.threadId,
          request: { type: "attachment.cleanup", attachmentIds: removedAttachments },
        } satisfies PendingOrchestrationEffectV2,
      ]);
  });

  const startReply = Effect.fn("Orchestrator.startMessageReply")(function* (
    command: CommandOf<"message.reply.start">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["messages"])
      .pipe(mapDispatchError(command));
    yield* assertReplySourceAvailable(projection.thread, findThread).pipe(
      mapDispatchError(command),
    );
    const sourceTopic =
      command.replyTo.replyTopicId === undefined
        ? null
        : (yield* projectionStore
            .getShellSnapshot({ familyOf: command.threadId })
            .pipe(mapDispatchError(command))).threads.find(
            (candidate) =>
              candidate.messageReply?.sourceThreadId === command.threadId &&
              candidate.messageReply.replyTopicId === command.replyTo.replyTopicId,
          );
    const source = yield* projectionStore
      .getVisibleConversationMessage(sourceTopic?.id ?? command.threadId, command.replyTo.messageId)
      .pipe(mapDispatchError(command));
    if (
      source === null ||
      source.role !== command.replyTo.role ||
      projection.thread.deletedAt !== null ||
      projection.thread.archivedAt !== null ||
      command.targetThreadId === command.threadId
    )
      return yield* refuse(command, "The reply source is unavailable.");
    if ((yield* findThread(command.targetThreadId)) !== null)
      return yield* tools.threadExists(command, command.targetThreadId);
    const now = yield* DateTime.now;
    const child: OrchestrationV2AppThread = {
      ...projection.thread,
      id: command.targetThreadId,
      title: command.text.trim().slice(0, 120) || "Reply",
      createdBy: command.createdBy,
      creationSource: "server",
      providerInstanceId: command.modelSelection.instanceId,
      modelSelection: command.modelSelection,
      runtimeMode: command.runtimeMode,
      interactionMode: command.interactionMode,
      activeProviderThreadId: null,
      lineage: {
        parentThreadId: command.threadId,
        relationshipToParent: "subagent",
        rootThreadId: projection.thread.lineage.rootThreadId,
      },
      forkedFrom: null,
      forkHistoryItemCount: undefined,
      historyOrigin: undefined,
      pendingHistoryEdit: undefined,
      contextCompaction: undefined,
      deepPlanExecution: undefined,
      fetchWorker: undefined,
      generalSubagent: undefined,
      deepPlan: null,
      harnessSync: null,
      messageReply: {
        replyTopicId: command.replyTopicId,
        sourceThreadId: command.threadId,
        messageId: source.id,
      },
      guestShare: null,
      pullRequests: [],
      titleRegeneration: null,
      limitRecovery: null,
      archivedAt: null,
      deletedAt: null,
      settledAt: null,
      settledOverride: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      opens: null,
      snoozedUntil: null,
      snoozedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    yield* emit(
      events,
      command,
    )({ type: "thread.created", threadId: child.id, occurredAt: now, payload: child });
    const asReplyMessage = (message: OrchestrationV2ConversationMessage) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      attachments: message.attachments,
      context: message.context,
      turnId: null,
      streaming: message.streaming,
      createdAt: DateTime.formatIso(message.createdAt),
      updatedAt: DateTime.formatIso(message.updatedAt),
    });
    const recentConversation = (threadId: ThreadId) =>
      projectionStore.getThreadSnapshotWindow(threadId, { rowLimit: 64 }).pipe(
        mapDispatchError(command),
        Effect.map((recent) =>
          recent.projection.visibleTurnItems
            .flatMap(({ item }) =>
              item.type === "user_message" || item.type === "assistant_message"
                ? [
                    {
                      id: item.messageId,
                      role:
                        item.type === "user_message" ? ("user" as const) : ("assistant" as const),
                      text: item.text,
                      attachments: item.attachments,
                      context: item.type === "user_message" ? item.context : undefined,
                      turnId: null,
                      streaming: item.type === "assistant_message" && item.streaming,
                      createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
                      updatedAt: DateTime.formatIso(item.updatedAt),
                    },
                  ]
                : [],
            )
            .slice(-32),
        ),
      );
    const mainMessages = yield* recentConversation(command.threadId);
    const topicRoot =
      sourceTopic?.messageReply === undefined
        ? null
        : yield* projectionStore
            .getVisibleConversationMessage(command.threadId, sourceTopic.messageReply.messageId)
            .pipe(mapDispatchError(command));
    const rootReplyTo =
      topicRoot === null || topicRoot.role === "system"
        ? command.replyTo
        : { messageId: topicRoot.id, role: topicRoot.role, text: topicRoot.text };
    const topicMessages = sourceTopic == null ? [] : yield* recentConversation(sourceTopic.id);
    const handoff = buildMessageReplyHandoff({
      replyTo: command.replyTo,
      rootReplyTo,
      sourceMessages: [
        asReplyMessage(source),
        ...(topicRoot === null ? [] : [asReplyMessage(topicRoot)]),
      ],
      currentMessage: {
        id: command.messageId,
        role: "user",
        text: command.text,
        attachments: command.attachments,
        turnId: null,
        streaming: false,
        createdAt: DateTime.formatIso(now),
        updatedAt: DateTime.formatIso(now),
      },
      mainMessages,
      topicMessages,
    });
    yield* dispatchMessage(
      {
        type: "message.dispatch",
        commandId: command.commandId,
        threadId: child.id,
        messageId: command.messageId,
        text: command.text,
        additionalContext: handoff.text,
        attachments: [...command.attachments, ...(handoff.attachments ?? [])],
        context: command.context,
        replyTo: command.replyTo,
        replyTopicId: command.replyTopicId,
        modelSelection: command.modelSelection,
        createdBy: command.createdBy,
        creationSource: "server",
        dispatchMode: { type: "start_immediately" },
      },
      events,
      effects,
    );
  });

  const enterPlanMode = Effect.fn("Orchestrator.enterPlanMode")(function* (
    command: CommandOf<"thread.plan-mode.enter">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["runs", "turnItems"], {
        turnItemTypes: ["run_interrupt_request"],
        turnItemRunIds: [command.runId],
      })
      .pipe(Effect.mapError((cause) => tools.projectionError(command.threadId, cause)));
    const { thread } = projection;
    const run = projection.runs.find((run) => run.id === command.runId);
    if (
      thread.interactionMode !== "default" ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.deepPlanExecution !== undefined ||
      thread.messageReply !== undefined ||
      thread.lineage.relationshipToParent === "subagent" ||
      run?.status !== "running" ||
      run.interactionMode !== "default" ||
      run.allowAgentPlanMode !== true ||
      run.deepPlanRunId !== undefined ||
      run.activeAttemptId !== command.attemptId ||
      run.providerInstanceId !== command.providerInstanceId ||
      !modelSelectionsEqual(run.modelSelection, thread.modelSelection) ||
      projection.turnItems.some((item) => item.type === "run_interrupt_request")
    ) {
      return yield* refuse(
        command,
        "Only the current Build turn can enter Plan Mode when the user has enabled it.",
      );
    }
    const capabilities = yield* providerAdapters.get(run.providerInstanceId).pipe(
      Effect.flatMap((adapter) => adapter.getCapabilities()),
      mapDispatchError(command),
    );
    if (!supportsAgentPlanMode(capabilities)) {
      return yield* refuse(
        command,
        "This provider does not support entering read-only Plan Mode from an agent turn.",
      );
    }
    yield* dispatchMessage(
      {
        type: "message.dispatch",
        commandId: command.commandId,
        threadId: command.threadId,
        messageId: MessageId.make(`message:enter-plan-mode:${run.id}`),
        text: "Prepare an implementation plan for the user's request. Present the plan for review before implementing.",
        attachments: [],
        interactionMode: "plan",
        deepPlanning: false,
        modelSelection: run.modelSelection,
        createdBy: "agent",
        creationSource: "server",
        dispatchMode: { type: "queue_after_active" },
      },
      events,
      effects,
    ).pipe(withMessageOptions({ planModeContinuationOfRunId: run.id }));
  });

  const retryMessage = Effect.fn("Orchestrator.retryMessage")(function* (
    command: CommandOf<"message.retry">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* getProjectionWithPendingEvents(command.threadId, events);
    const target = resolveResultlessRetryTarget(projection);
    if (
      isProviderNativeSubagentThread(projection.thread) ||
      target === null ||
      target.messageId !== command.messageId ||
      target.runId !== command.runId
    ) {
      return yield* refuse(command, "This message is no longer an idle, resultless retry target.");
    }
    const originalMessage = projection.messages.find((message) => message.id === target.messageId)!;
    const originalItem = projection.turnItems.find(
      (item) => item.type === "user_message" && item.messageId === target.messageId,
    )!;
    if (
      yield* projectionStore
        .hasRetryAssistantOutput({
          threadId: command.threadId,
          runId: target.runId,
          createdAt: originalMessage.createdAt,
          afterOrdinal: originalItem.ordinal,
        })
        .pipe(mapDispatchError(command))
    ) {
      return yield* refuse(
        command,
        "This message already has assistant output and cannot be retried.",
      );
    }
    const sourceRun = projection.runs.find((run) => run.id === target.runId);
    const fetchMode =
      command.fetchMode === undefined ? originalMessage.fetchMode : command.fetchMode;
    const retryCommand: MessageDispatchCommand = {
      type: "message.dispatch",
      commandId: command.commandId,
      threadId: command.threadId,
      messageId: target.messageId,
      ...(sourceRun?.interactionMode === undefined
        ? {}
        : { interactionMode: sourceRun.interactionMode }),
      createdBy: originalMessage.createdBy,
      creationSource: originalMessage.creationSource,
      text: originalMessage.text,
      attachments: originalMessage.attachments,
      ...(originalMessage.context === undefined ? {} : { context: originalMessage.context }),
      ...(originalMessage.replyTo === undefined ? {} : { replyTo: originalMessage.replyTo }),
      ...(originalMessage.replyTopicId === undefined
        ? {}
        : { replyTopicId: originalMessage.replyTopicId }),
      ...(fetchMode == null ? {} : { fetchMode }),
      modelSelection:
        command.modelSelection ?? sourceRun?.modelSelection ?? projection.thread.modelSelection,
      ...(sourceRun?.allowAgentPlanMode === true ? { allowAgentPlanMode: true } : {}),
      ...(sourceRun?.voiceMode === true ? { voiceMode: true } : {}),
      ...(sourceRun?.interactionMode === "plan"
        ? { deepPlanning: sourceRun.deepPlanRunId !== undefined }
        : {}),
      ...(sourceRun?.sourcePlanRef === undefined ? {} : { sourcePlanRef: sourceRun.sourcePlanRef }),
      ...(sourceRun?.additionalContext === undefined
        ? {}
        : { additionalContext: sourceRun.additionalContext }),
      dispatchMode: { type: "start_immediately" },
    };
    yield* dispatchMessage(retryCommand, events, effects).pipe(
      withMessageOptions({ retrying: true }),
    );
    yield* Ref.update(events, (events) =>
      events.map((event) => {
        if (event.type === "message.updated" && event.payload.id === originalMessage.id) {
          const { fetchMode: _fetch, ...original } = originalMessage;
          return {
            ...event,
            payload: {
              ...original,
              updatedAt: event.payload.updatedAt,
              ...(fetchMode == null ? {} : { fetchMode }),
            },
          };
        }
        if (
          event.type === "turn-item.updated" &&
          event.payload.type === "user_message" &&
          event.payload.messageId === originalMessage.id
        ) {
          return {
            ...event,
            payload: { ...originalItem, updatedAt: event.payload.updatedAt },
          };
        }
        return event;
      }),
    );
    yield* tools.recordSubagentFollowup(retryCommand, events).pipe(mapDispatchError(command));
  });

  return { editMessage, startReply, enterPlanMode, retryMessage };
};
