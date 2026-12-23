import {
  CommandId,
  deriveDeepPlanImplementationThreadId,
  isDeepPlanRun,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { DeepPlanDecisionError } from "../../deepPlanning/deepPlanDecision.ts";
import type { DispatchModeLimitValue } from "../../orchestration-v2/DispatchModeLimit.ts";
import type { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import type { OrchestratorV2Error } from "../../orchestration-v2/Orchestrator.ts";
import { assertReplySourceAvailable } from "../../orchestration-v2/ReplyThreadScope.ts";
import type { ThreadCommandExecutor } from "../../orchestration-v2/ThreadCommandExecutor.ts";
import { makeBetterT3DeepPlanCommands } from "./deepPlanCommands.ts";
import { makeBetterT3MessageCommands } from "./messageCommands.ts";
import type {
  CommandOf,
  CommandTools,
  PendingEffects,
  PendingEvents,
} from "./orchestratorTools.ts";
import { makeBetterT3PreparedCommands } from "./preparedRunCommands.ts";

const BETTER_T3_COMMAND_TYPES = [
  "message.edit",
  "message.reply.start",
  "message.retry",
  "prepared-run.fetch.complete",
  "prepared-run.reasoning.complete",
  "prepared-run.voice-model.complete",
  "thread.context-compaction.update",
  "thread.deep-plan.advance",
  "thread.deep-plan.start",
  "thread.deep-plan.update",
  "thread.plan-mode.enter",
] as const satisfies ReadonlyArray<OrchestrationV2ServerCommand["type"]>;
type BetterT3CommandType = (typeof BETTER_T3_COMMAND_TYPES)[number];
export type BetterT3Command = CommandOf<BetterT3CommandType>;

const betterT3CommandTypes: ReadonlySet<string> = new Set(BETTER_T3_COMMAND_TYPES);

/** Commands only the fork has. The orchestrator hands them over before its own switch. */
export const isBetterT3Command = <Command extends { readonly type: string }>(
  command: Command,
): command is Extract<Command, { readonly type: BetterT3CommandType }> =>
  betterT3CommandTypes.has(command.type);

const isDeepPlanDecisionError = Schema.is(DeepPlanDecisionError);

/** A busy Deep Plan target is free again later, so the refusal must not be recorded for replays. */
export const isBetterT3TransientRefusal = (error: OrchestratorV2Error) =>
  error._tag === "OrchestratorDispatchError" &&
  isDeepPlanDecisionError(error.cause) &&
  error.cause.context.deepPlanCode === "target-busy";

export const makeBetterT3Commands = (
  tools: CommandTools & {
    readonly eventSink: EventSinkV2["Service"];
    readonly threadDispatch: ThreadCommandExecutor["Service"];
    readonly cancelQueuedRun: (
      command: CommandOf<"queued-run.cancel">,
      events: PendingEvents,
    ) => Effect.Effect<unknown, OrchestratorV2Error>;
    readonly refuseAboveDispatchModeLimit: (
      command: OrchestrationV2ServerCommand,
      threadId: ThreadId,
      modes: {
        readonly runtimeMode: RuntimeMode;
        readonly interactionMode: ProviderInteractionMode;
      },
    ) => Effect.Effect<void, OrchestratorV2Error>;
  },
) => {
  const { eventSink, findThread, mapDispatchError, projectionStore, refuse, threadDispatch } =
    tools;
  const dispatchDeepPlan = makeBetterT3DeepPlanCommands(tools);
  const messages = makeBetterT3MessageCommands(tools);
  const prepared = makeBetterT3PreparedCommands(tools);
  const deepPlanCommands = Semaphore.makeUnsafe(1);

  const dispatch = (
    command: BetterT3Command,
    events: PendingEvents,
    effects: PendingEffects,
  ): Effect.Effect<void, OrchestratorV2Error> => {
    switch (command.type) {
      case "message.edit":
        return messages.editMessage(command, events, effects);
      case "message.reply.start":
        return messages.startReply(command, events, effects);
      case "message.retry":
        return messages.retryMessage(command, events, effects);
      case "prepared-run.fetch.complete":
        return prepared.completeFetch(command, events, effects);
      case "prepared-run.reasoning.complete":
        return prepared.completeReasoning(command, events, effects);
      case "prepared-run.voice-model.complete":
        return prepared.completeVoiceModel(command, events, effects);
      case "thread.context-compaction.update":
        return prepared.saveContextSummary(command, events);
      case "thread.deep-plan.advance":
      case "thread.deep-plan.start":
      case "thread.deep-plan.update":
        return dispatchDeepPlan(command, events, effects);
      case "thread.plan-mode.enter":
        return messages.enterPlanMode(command, events, effects);
    }
  };

  const deepPlanTarget = Effect.fnUntraced(function* (
    command: CommandOf<"thread.deep-plan.advance" | "thread.deep-plan.update">,
  ) {
    if (command.type === "thread.deep-plan.update") {
      const { mutation } = command;
      return mutation.type === "approve" && mutation.implementationThread === "new"
        ? deriveDeepPlanImplementationThreadId(command.runId, mutation.planVersion)
        : "byThreadId" in command
          ? command.byThreadId
          : undefined;
    }
    if (command.transition.type === "start-turn") return command.transition.turn.threadId;
    if (command.transition.type !== "settle-turn") return undefined;
    const owner = yield* findThread(command.threadId);
    const { turnCommandId } = command.transition;
    return isDeepPlanRun(owner?.deepPlan)
      ? owner.deepPlan.activeTurns.find((turn) => turn.commandId === turnCommandId)?.threadId
      : undefined;
  });

  /** Runs a command that touches a second thread under both locks, others not at all. */
  const withLocks = <A, E, R>(
    command: OrchestrationV2ServerCommand,
    apply: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | OrchestratorV2Error, R> | undefined => {
    switch (command.type) {
      case "message.reply.start":
        return threadDispatch.withLock(
          command.threadId,
          threadDispatch.withLock(command.targetThreadId, apply),
        );
      case "thread.deep-plan.start":
        return deepPlanCommands.withPermit(threadDispatch.withLock(command.threadId, apply));
      case "thread.deep-plan.advance":
      case "thread.deep-plan.update":
        return deepPlanCommands.withPermit(
          threadDispatch.withLock(
            command.threadId,
            Effect.flatMap(deepPlanTarget(command), (target) =>
              target === undefined || target === command.threadId
                ? apply
                : threadDispatch.withLock(target, apply),
            ),
          ),
        );
      default:
        return undefined;
    }
  };

  /** A queued plan turn loses its reason once the thread moved on. Tells whether it was cancelled. */
  const cancelStalePlanContinuation = Effect.fn("Orchestrator.cancelStalePlanContinuation")(
    function* (
      { thread, runs }: Pick<OrchestrationV2ThreadProjection, "thread" | "runs">,
      queuedRun: OrchestrationV2Run,
    ) {
      const planSourceRunId = queuedRun.planModeContinuationOfRunId;
      if (planSourceRunId === undefined) return false;
      const latestRun = latestExecutedRun(runs);
      if (
        thread.interactionMode === "plan" &&
        modelSelectionsEqual(thread.modelSelection, queuedRun.modelSelection) &&
        latestRun?.id === planSourceRunId &&
        latestRun.status === "completed"
      ) {
        return false;
      }
      const events = yield* Ref.make<Array<OrchestrationV2DomainEvent>>([]);
      yield* tools.cancelQueuedRun(
        {
          type: "queued-run.cancel",
          commandId: CommandId.make(`command:system:cancel-queued-plan:${queuedRun.id}`),
          threadId: thread.id,
          runId: queuedRun.id,
        },
        events,
      );
      yield* eventSink.write({ events: yield* Ref.get(events) });
      return true;
    },
  );

  /** A narrower composer default cannot grant control of work already accepted in Build. */
  const refuseAboveActiveRunModes = Effect.fn("Orchestrator.refuseAboveActiveRunModes")(function* (
    command: OrchestrationV2ServerCommand,
    shell: Pick<OrchestrationV2ThreadShell, "id" | "runtimeMode" | "interactionMode"> | null,
    limit: DispatchModeLimitValue,
  ) {
    if (shell === null || limit.interactionMode === "default") return;
    const { runs } = yield* projectionStore
      .getThreadRecords(shell.id, ["runs"], {
        runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
      })
      .pipe(mapDispatchError(command));
    for (const { interactionMode } of runs) {
      if (interactionMode !== undefined && interactionMode !== shell.interactionMode)
        yield* tools.refuseAboveDispatchModeLimit(command, shell.id, {
          runtimeMode: shell.runtimeMode,
          interactionMode,
        });
    }
  });

  const requireReplySource = (
    command: OrchestrationV2ServerCommand,
    thread: OrchestrationV2AppThread,
  ) =>
    thread.messageReply === undefined
      ? Effect.void
      : assertReplySourceAvailable(thread, findThread).pipe(mapDispatchError(command));

  /** A running turn keeps its mode, so a queued message in another one cannot join it. */
  const requireSameMode = (
    command: OrchestrationV2ServerCommand,
    thread: OrchestrationV2AppThread,
    queuedRun: OrchestrationV2Run,
    target: OrchestrationV2Run | undefined,
  ) =>
    target !== undefined &&
    ((target.interactionMode ?? thread.interactionMode) !==
      (queuedRun.interactionMode ?? thread.interactionMode) ||
      target.deepPlanRunId !== queuedRun.deepPlanRunId)
      ? Effect.fail(
          refuse(command, "This message uses a different mode. It will start as a separate turn."),
        )
      : Effect.void;

  return {
    dispatch,
    withLocks,
    cancelStalePlanContinuation,
    refuseAboveActiveRunModes,
    requireReplySource,
    requireSameMode,
  };
};
