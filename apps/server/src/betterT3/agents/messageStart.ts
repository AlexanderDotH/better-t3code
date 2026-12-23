import {
  type DeepPlanRunId,
  isDeepPlanRun,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type ProviderInteractionMode,
  type RunId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { latestExecutedRun, runRanAfter } from "@t3tools/shared/orchestrationV2ThreadError";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { invalidDeepPlanCommand } from "../../deepPlanning/deepPlanDecision.ts";
import { isActiveRun, isNativeMaintenanceCommand } from "../../orchestration-v2/CommandPolicy.ts";
import type { OrchestratorV2Error } from "../../orchestration-v2/Orchestrator.ts";
import { assertReplySourceAvailable } from "../../orchestration-v2/ReplyThreadScope.ts";
import type {
  MessageDispatchCommand,
  OrchestratorTools,
  PendingEvents,
} from "./orchestratorTools.ts";

interface MessageOptions {
  readonly retrying?: boolean;
  readonly trustedDeepPlanRunId?: DeepPlanRunId;
  readonly planModeContinuationOfRunId?: RunId;
}

const MessageOptions = Context.Reference<MessageOptions>("t3/betterT3/agents/MessageOptions", {
  defaultValue: () => ({}),
});

/** Tells the message dispatched inside `effect` what upstream's command cannot say. */
export const withMessageOptions =
  (options: MessageOptions) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, MessageOptions, options);

/** A voice run keeps its live model while a steer changes nothing about the selection. */
export const betterT3LiveVoiceModel = (run: OrchestrationV2Run) =>
  run.voiceMode === true && run.resolvedModelSelection !== undefined
    ? { modelSelection: run.resolvedModelSelection }
    : {};

/** Shells list a run cancelled before it started as latest; only executed work makes a guard stale. */
function ranAfterIdleGuard(
  runs: ReadonlyArray<OrchestrationV2Run>,
  latestRunId: RunId | null,
): boolean {
  const latest = latestExecutedRun(runs);
  if (latestRunId === null || latest === null) return latest !== null;
  if (latest.id === latestRunId) return false;
  const seen = runs.find((run) => run.id === latestRunId);
  return seen === undefined || runRanAfter(latest, seen);
}

export type BetterT3MessageStart = Effect.Success<
  ReturnType<ReturnType<typeof makeBetterT3MessageStart>>
>;

export const makeBetterT3MessageStart = (
  tools: OrchestratorTools & {
    readonly refuseAboveDispatchModeLimit: (
      command: MessageDispatchCommand,
      threadId: ThreadId,
      modes: {
        readonly runtimeMode: RuntimeMode;
        readonly interactionMode: ProviderInteractionMode;
      },
    ) => Effect.Effect<void, OrchestratorV2Error>;
  },
) => {
  const { emit, findThread, mapDispatchError, refuse } = tools;

  /** Settles the modes a message runs in and what its run and message record. */
  return Effect.fn("Orchestrator.startBetterT3Message")(function* (
    command: MessageDispatchCommand,
    loaded: OrchestrationV2ThreadProjection,
    events: PendingEvents,
  ) {
    const {
      retrying = false,
      trustedDeepPlanRunId,
      planModeContinuationOfRunId,
    } = yield* MessageOptions;
    let projection = loaded;
    // An edited conversation or its saved summary is handed over whole, not only its recent runs.
    if (
      projection.thread.pendingHistoryEdit !== undefined ||
      (projection.thread.contextCompaction?.state === "prepared" &&
        projection.thread.lineage.relationshipToParent !== "subagent")
    ) {
      projection = yield* tools.getProjectionWithPendingEvents(command.threadId, events);
    }
    if (projection.thread.messageReply !== undefined)
      yield* assertReplySourceAvailable(projection.thread, findThread).pipe(
        mapDispatchError(command),
      );
    const previousMode = projection.thread.interactionMode;
    const continuationRunId =
      command.restartContinuationOfRunId ??
      command.usageLimitContinuationOfRunId ??
      command.manualContinuationOfRunId ??
      command.delegatedCompletion?.parentRunId;
    const continuationRun =
      continuationRunId === undefined
        ? undefined
        : projection.runs.find((run) => run.id === continuationRunId);
    const interactionMode =
      command.interactionMode ?? continuationRun?.interactionMode ?? previousMode;
    const allowAgentPlanMode =
      interactionMode === "default" &&
      command.createdBy === "user" &&
      command.scheduledTaskId === undefined &&
      !command.text.trimStart().startsWith("/") &&
      (command.allowAgentPlanMode ?? continuationRun?.allowAgentPlanMode) === true;
    const spokenInVoiceMode =
      command.voiceMode === true &&
      command.createdBy === "user" &&
      command.scheduledTaskId === undefined &&
      !command.text.trimStart().startsWith("/");
    // Wake-ups, continuations and retries of a voice run stay on the live model.
    const voiceMode =
      spokenInVoiceMode ||
      (retrying && command.voiceMode === true) ||
      continuationRun?.voiceMode === true;
    const ownedDeepPlan = projection.thread.deepPlan;
    const deepPlanRunId =
      trustedDeepPlanRunId ??
      ((command.createdBy === "user" || continuationRun?.deepPlanRunId !== undefined) &&
      command.deepPlanning !== false &&
      !isNativeMaintenanceCommand(command) &&
      interactionMode === "plan" &&
      isDeepPlanRun(ownedDeepPlan) &&
      ownedDeepPlan.threadId === command.threadId &&
      (continuationRun === undefined || continuationRun.deepPlanRunId === ownedDeepPlan.id) &&
      (ownedDeepPlan.phase === "planning" ||
        ownedDeepPlan.phase === "awaitingApproval" ||
        ownedDeepPlan.phase === "paused")
        ? ownedDeepPlan.id
        : undefined);
    if (command.deepPlanning === true && deepPlanRunId === undefined) {
      return yield* refuse(command, "The selected Deep Plan is no longer available for planning.");
    }
    if (
      projection.thread.deepPlanExecution?.phase === "review" &&
      trustedDeepPlanRunId === undefined
    ) {
      return yield* refuse(
        command,
        "Deep Plan review threads only accept turns scheduled by the Deep Plan.",
      );
    }
    if (
      command.idleGuard !== undefined &&
      (projection.runs.some(
        (run) => isActiveRun(run) || run.status === "queued" || run.status === "preparing",
      ) ||
        projection.runtimeRequests.some((request) => request.status === "pending") ||
        (command.idleGuard.latestUserMessageId !== undefined &&
          projection.messages.findLast((message) => message.role === "user")?.id !==
            (command.idleGuard.latestUserMessageId ?? undefined)) ||
        (command.idleGuard.latestRunId !== undefined &&
          ranAfterIdleGuard(projection.runs, command.idleGuard.latestRunId)))
    ) {
      return yield* refuse(
        command,
        trustedDeepPlanRunId === undefined
          ? "The thread is no longer idle at the requested run."
          : invalidDeepPlanCommand(
              command,
              "The Deep Plan target thread is no longer idle.",
              "target-busy",
            ),
      );
    }
    const runtimeMode = command.runtimeMode ?? projection.thread.runtimeMode;
    yield* tools.refuseAboveDispatchModeLimit(command, command.threadId, {
      runtimeMode,
      interactionMode,
    });
    const runtimeChanged = runtimeMode !== projection.thread.runtimeMode;
    const interactionChanged =
      !retrying &&
      command.interactionMode !== undefined &&
      interactionMode !== previousMode &&
      !projection.messages.some((message) => message.id === command.messageId);
    if (runtimeChanged || interactionChanged) {
      const now = yield* DateTime.now;
      const thread = {
        ...projection.thread,
        runtimeMode,
        interactionMode: interactionChanged ? interactionMode : previousMode,
        updatedAt: now,
      };
      const emitEvent = emit(events, command);
      if (runtimeChanged)
        yield* emitEvent({
          type: "thread.runtime-mode-updated",
          threadId: command.threadId,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: now,
          payload: thread,
        });
      if (interactionChanged)
        yield* emitEvent({
          type: "thread.interaction-mode-updated",
          threadId: command.threadId,
          providerInstanceId: thread.providerInstanceId,
          occurredAt: now,
          payload: thread,
        });
      projection = { ...projection, thread };
    }
    const pendingHistoryEdit = projection.thread.pendingHistoryEdit !== undefined;
    if (pendingHistoryEdit) {
      const { pendingHistoryEdit: _edit, ...thread } = projection.thread;
      yield* emit(
        events,
        command,
      )({
        type: "thread.metadata-updated",
        threadId: thread.id,
        occurredAt: yield* DateTime.now,
        payload: thread,
      });
      projection = { ...projection, thread };
    }
    const live = {
      ...(spokenInVoiceMode ? { voiceMode: true as const } : {}),
      ...(command.fetchMode === undefined || command.text.trimStart().startsWith("/")
        ? {}
        : { fetchMode: command.fetchMode }),
    };
    const run = {
      interactionMode,
      ...(allowAgentPlanMode ? { allowAgentPlanMode: true as const } : {}),
      ...(voiceMode ? { voiceMode: true as const } : {}),
      ...(deepPlanRunId === undefined ? {} : { deepPlanRunId }),
      ...(command.additionalContext === undefined
        ? {}
        : { additionalContext: command.additionalContext }),
    };
    return {
      projection,
      retrying,
      interactionMode,
      historyEdited: pendingHistoryEdit,
      run,
      queuedRun: {
        ...run,
        ...(planModeContinuationOfRunId === undefined ? {} : { planModeContinuationOfRunId }),
      },
      message: {
        ...(command.replyTo === undefined ? {} : { replyTo: command.replyTo }),
        ...(command.replyTopicId === undefined ? {} : { replyTopicId: command.replyTopicId }),
        ...live,
      },
      messageInFork: live,
      /** A running turn keeps its mode, so a message in another one waits for its own turn. */
      needsOwnTurn: (
        runs: ReadonlyArray<OrchestrationV2Run>,
        dispatchMode: MessageDispatchCommand["dispatchMode"],
      ) => {
        if (dispatchMode.type !== "steer_active" && dispatchMode.type !== "restart_active") {
          return false;
        }
        const target = runs.find((candidate) => candidate.id === dispatchMode.targetRunId);
        return (
          target !== undefined &&
          isActiveRun(target) &&
          ((target.interactionMode ?? previousMode) !== interactionMode ||
            target.deepPlanRunId !== deepPlanRunId)
        );
      },
    };
  });
};
