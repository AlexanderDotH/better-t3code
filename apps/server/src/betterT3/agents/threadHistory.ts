import {
  MessageId,
  type ModelSelection,
  type OrchestrationV2ContextCompactionCheckpoint,
  type OrchestrationV2ContextSourcePoint,
  type OrchestrationV2ContextTransfer,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  resolveBetterT3FeatureFlag,
  type RunId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { modelSelectionsEqual, stripAutoReasoning } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  CONTEXT_REPLACEMENT_RATIO,
  contextPrefixFingerprint,
  contextUsageRatio,
} from "../../contextCompaction/contextCompactionPolicy.ts";
import { isNativeMaintenanceCommand } from "../../orchestration-v2/CommandPolicy.ts";
import { messagesSinceContextBoundary } from "../../orchestration-v2/contextBoundary.ts";
import { visibleConversationItems } from "../../orchestration-v2/ContextHandoffService.ts";
import type { OrchestratorProjectionError } from "../../orchestration-v2/Orchestrator.ts";
import type * as ServerSettings from "../../serverSettings.ts";
import type { BetterT3MessageStart } from "./messageStart.ts";
import type {
  MessageDispatchCommand,
  OrchestratorTools,
  PendingEvents,
} from "./orchestratorTools.ts";

/** Makes upstream's import check pass: replaced history reaches the provider the way an import does. */
const AS_IMPORTED_HISTORY = {
  hasNativeHistory: false,
  hasCompletedRun: false,
  historyOrigin: "v1_import",
  legacyImportItemCount: 1,
} as const;

/** How a fork's first turn gets its history, beside upstream's own rules. */
export const betterT3ForkTransfer = (
  transfer: OrchestrationV2ContextTransfer | undefined,
  historyEdited: boolean,
) => {
  const exact =
    transfer?.sourcePoint.messageId !== undefined || transfer?.sourcePoint.planId !== undefined;
  return {
    /** The fork ends at one message or plan instead of at the end of a run. */
    exact,
    /** The provider's own copy holds more than the fork shows, or something else. */
    portable: exact || historyEdited,
  };
};

export const makeBetterT3ThreadHistory = (
  tools: OrchestratorTools & {
    readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
    readonly readHandoffItems: (
      threadId: ThreadId,
      runIds?: ReadonlyArray<RunId | null>,
    ) => Effect.Effect<ReadonlyArray<OrchestrationV2TurnItem>, OrchestratorProjectionError>;
  },
) => {
  const { emit, mapDispatchError, projectionStore, readHandoffItems, serverSettings } = tools;

  const readCompactedHistory = Effect.fn("Orchestrator.readCompactedHistory")(function* (
    projection: OrchestrationV2ThreadProjection,
    checkpoint: OrchestrationV2ContextCompactionCheckpoint,
  ) {
    const { id: threadId, activeProviderThreadId } = projection.thread;
    const usage = projection.providerTurns.findLast(
      (turn) => turn.providerThreadId === activeProviderThreadId && turn.tokenUsage !== undefined,
    )?.tokenUsage;
    if (
      !usage?.maxTokens ||
      contextUsageRatio({ usedTokens: usage.usedTokens, maxTokens: usage.maxTokens }) <
        CONTEXT_REPLACEMENT_RATIO
    )
      return;
    const settings = yield* serverSettings.getSettings;
    if (
      !resolveBetterT3FeatureFlag(settings.betterT3Environment, "agent.contextCompaction") ||
      (settings.contextCompactionModelSelection !== null &&
        !modelSelectionsEqual(
          stripAutoReasoning(settings.contextCompactionModelSelection),
          checkpoint.modelSelection,
        ))
    )
      return;

    // The command projection contains only user messages. Preparation fingerprints both roles.
    const records = yield* projectionStore.getThreadRecords(threadId, ["messages"]);
    const messages = messagesSinceContextBoundary({ ...projection, messages: records.messages });
    const retained = messages[checkpoint.prefixMessageCount];
    if (
      !retained ||
      contextPrefixFingerprint(messages, checkpoint.prefixMessageCount) !==
        checkpoint.prefixFingerprint
    )
      return;
    // Earlier runs can contain thousands of tool results already covered by the summary.
    const firstRun = projection.runs.find((run) => run.id === retained.runId);
    const tailRuns = firstRun
      ? projection.runs.filter((run) => run.ordinal >= firstRun.ordinal).map((run) => run.id)
      : [null, ...projection.runs.map((run) => run.id)];
    const items = visibleConversationItems(projection, yield* readHandoffItems(threadId, tailRuns));
    const boundary = items.findIndex(
      (item) =>
        (item.type === "user_message" || item.type === "assistant_message") &&
        item.messageId === retained.id,
    );
    if (boundary < 0) return;
    const summary: OrchestrationV2TurnItem = {
      id: TurnItemId.make(`context-summary:${checkpoint.prefixFingerprint}`),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: "Saved context",
      startedAt: null,
      completedAt: null,
      updatedAt: yield* DateTime.now,
      type: "assistant_message",
      messageId: MessageId.make(`context-summary:${checkpoint.prefixFingerprint}`),
      text: checkpoint.summary,
      streaming: false,
    };
    return [summary, ...items.slice(boundary)];
  });

  const readExactForkHistory = Effect.fn("Orchestrator.readExactForkHistory")(function* (
    threadId: ThreadId,
    point: Pick<OrchestrationV2ContextSourcePoint, "messageId" | "planId">,
  ) {
    const items: OrchestrationV2TurnItem[] = [];
    let afterPosition = -1;
    while (true) {
      const page = yield* projectionStore.getTimelinePage(threadId, {
        afterPosition,
        limit: 128,
        view: "activity",
      });
      for (const row of page.items) {
        items.push(row.item);
        if (
          (point.messageId !== undefined &&
            (row.item.type === "user_message" || row.item.type === "assistant_message") &&
            row.item.messageId === point.messageId) ||
          (point.planId !== undefined &&
            row.item.type === "proposed_plan" &&
            row.item.planId === point.planId)
        )
          return items;
      }
      if (!page.hasMore || page.items.length === 0)
        return yield* tools.projectionError(threadId, "The selected fork boundary is unavailable.");
      afterPosition = page.items.at(-1)!.position;
    }
  });

  /** A saved summary or an edited conversation takes the place of the provider's own history. */
  const replaceHistory = Effect.fn("Orchestrator.replaceHistory")(function* (input: {
    readonly command: MessageDispatchCommand;
    readonly events: PendingEvents;
    readonly projection: OrchestrationV2ThreadProjection;
    readonly start: BetterT3MessageStart;
    readonly modelSelection: ModelSelection;
    readonly providerThread: OrchestrationV2ProviderThread | undefined;
    readonly hasTransfer: boolean;
    readonly now: DateTime.Utc;
  }) {
    const { command, events, modelSelection, now, providerThread, start } = input;
    let { projection } = input;
    const savedContext = projection.thread.contextCompaction;
    const compactedHistory =
      savedContext?.state === "prepared" &&
      providerThread?.driver === "codex" &&
      providerThread.id === projection.thread.activeProviderThreadId &&
      projection.thread.lineage.relationshipToParent !== "subagent" &&
      start.interactionMode !== "chat" &&
      command.freshContext !== true &&
      !isNativeMaintenanceCommand(command) &&
      !input.hasTransfer &&
      modelSelectionsEqual(savedContext.checkpoint.agentModelSelection, modelSelection)
        ? yield* readCompactedHistory(projection, savedContext.checkpoint).pipe(
            mapDispatchError(command),
          )
        : undefined;
    if (compactedHistory && savedContext) {
      const thread = {
        ...projection.thread,
        contextCompaction: { checkpoint: savedContext.checkpoint, state: "applied" as const },
      };
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: thread.id,
        occurredAt: now,
        payload: thread,
      });
      projection = { ...projection, thread };
    }
    const items =
      compactedHistory ??
      (start.historyEdited
        ? visibleConversationItems(
            projection,
            yield* readHandoffItems(command.threadId, [
              null,
              ...projection.runs.map((run) => run.id),
            ]),
          )
        : undefined);
    return {
      projection,
      activeProviderThread: compactedHistory ? undefined : providerThread,
      items,
      importCheck: items === undefined ? {} : AS_IMPORTED_HISTORY,
    };
  });

  /** What a portable fork hands over: frozen as the fork shows it, and cut at its exact end. */
  const readForkItems = Effect.fn("Orchestrator.readForkItems")(function* (input: {
    readonly command: MessageDispatchCommand;
    readonly transfer: OrchestrationV2ContextTransfer | undefined;
    readonly fork: ReturnType<typeof betterT3ForkTransfer>;
    readonly requiresPortableFork: boolean;
    readonly sourceThreadId: ThreadId | undefined;
    readonly sourceRun: OrchestrationV2Run | null;
    /** What upstream reads for a fork of a whole run. */
    readonly runItems: ReadonlyArray<OrchestrationV2TurnItem>;
  }) {
    const { command, fork, sourceThreadId, transfer } = input;
    if (!input.requiresPortableFork || sourceThreadId === undefined) return [];
    const point = transfer?.sourcePoint;
    const items =
      fork.exact && point !== undefined
        ? yield* readExactForkHistory(sourceThreadId, point).pipe(mapDispatchError(command))
        : input.sourceRun === null
          ? (yield* projectionStore
              .getThreadRecords(sourceThreadId, ["turnItems"])
              .pipe(mapDispatchError(command))).turnItems
          : input.runItems;
    return yield* projectionStore
      .freezeConversationItems(command.threadId, items)
      .pipe(mapDispatchError(command));
  });

  return { replaceHistory, readForkItems };
};
