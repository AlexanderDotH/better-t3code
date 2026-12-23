import type {
  CommandId,
  DeepPlanExecutionContext,
  NodeId,
  OrchestrationV2AppThread,
  OrchestrationV2Command,
  OrchestrationV2ContextTransfer,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { isDeepPlanRun } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { GENERAL_SUBAGENT_TIMEOUT } from "../../subagents/GeneralSubagentPolicy.ts";
import type { PendingOrchestrationEffectV2 } from "../../orchestration-v2/EffectOutbox.ts";
import type { OrchestratorTools, PendingEffects } from "./orchestratorTools.ts";

type ThreadCreateCommand = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
type ThreadForkCommand = Extract<OrchestrationV2Command, { readonly type: "thread.fork" }>;
type DelegatedTaskCommand = Extract<
  OrchestrationV2Command,
  { readonly type: "delegated_task.request" }
>;
type SourcePoint = ThreadForkCommand["sourcePoint"];
type ExactSourcePoint = Extract<SourcePoint, { readonly type: "message" | "proposed_plan" }>;

interface DeepPlanThread {
  readonly execution: DeepPlanExecutionContext;
  readonly parent?: OrchestrationV2AppThread;
}

const DeepPlanThread = Context.Reference<DeepPlanThread | undefined>(
  "t3/betterT3/agents/DeepPlanThread",
  { defaultValue: () => undefined },
);

/** Makes the thread created inside `effect` part of a Deep Plan. */
export const withDeepPlanThread =
  (thread: DeepPlanThread) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(effect, DeepPlanThread, thread);

export const betterT3CreatedThread = (command: ThreadCreateCommand) =>
  Effect.map(DeepPlanThread, (deepPlan) => ({
    ...(command.editedAppId === undefined ? {} : { editedAppId: command.editedAppId }),
    ...(deepPlan === undefined
      ? {}
      : {
          lineage: {
            parentThreadId: deepPlan.parent?.id ?? null,
            relationshipToParent: deepPlan.parent === undefined ? null : ("subagent" as const),
            rootThreadId: deepPlan.parent?.lineage.rootThreadId ?? command.threadId,
          },
          deepPlanExecution: deepPlan.execution,
        }),
  }));

export const betterT3DelegatedThread = (command: DelegatedTaskCommand) => ({
  deepPlanExecution: undefined,
  ...(command.fetchWorker === undefined ? {} : { fetchWorker: command.fetchWorker }),
  ...(command.generalSubagent === undefined ? {} : { generalSubagent: command.generalSubagent }),
});

/** What belongs to the source thread and not to its fork. */
export const BETTER_T3_FORKED_THREAD = {
  deepPlan: null,
  contextCompaction: undefined,
  deepPlanExecution: undefined,
  fetchWorker: undefined,
  generalSubagent: undefined,
  forkHistoryItemCount: undefined,
  harnessSync: null,
  messageReply: undefined,
} satisfies Partial<OrchestrationV2AppThread>;

interface ForkBoundary {
  readonly position: number;
  readonly runId: RunId | null;
}
/** Filled in by `withForkBoundary` for a fork that ends at one message or plan. */
interface ForkSource {
  readonly betterT3Boundary?: ForkBoundary | null;
}

export const isBetterT3SourcePoint = (point: SourcePoint): point is ExactSourcePoint =>
  point.type === "message" || point.type === "proposed_plan";

export const betterT3SourceRun = (
  projection: Pick<OrchestrationV2ThreadProjection, "runs"> & ForkSource,
): OrchestrationV2Run | null =>
  projection.runs.find((run) => run.id === projection.betterT3Boundary?.runId) ?? null;

function generalSubagentDeadlineEffect(input: {
  readonly commandId: CommandId;
  readonly parentThreadId: ThreadId;
  readonly childThreadId: ThreadId;
  readonly taskId: NodeId;
  readonly now: DateTime.Utc;
}): PendingOrchestrationEffectV2 {
  return {
    id: `effect:${input.commandId}:general-subagent.deadline`,
    commandId: input.commandId,
    threadId: input.childThreadId,
    request: {
      type: "general-subagent.deadline",
      parentThreadId: input.parentThreadId,
      taskId: input.taskId,
    },
    availableAt: DateTime.add(input.now, {
      milliseconds: Duration.toMillis(GENERAL_SUBAGENT_TIMEOUT),
    }),
  };
}

export const makeBetterT3ThreadFields = (tools: OrchestratorTools) => {
  const { projectionStore, refuse } = tools;

  const withForkBoundary =
    (command: ThreadForkCommand) =>
    <Projection extends object>(projection: Projection) =>
      isBetterT3SourcePoint(command.sourcePoint)
        ? projectionStore
            .findForkBoundary(command.sourceThreadId, command.sourcePoint)
            .pipe(Effect.map((betterT3Boundary) => ({ ...projection, betterT3Boundary })))
        : Effect.succeed<Projection & ForkSource>(projection);

  const requireForkBoundary = (command: ThreadForkCommand, source: ForkSource) =>
    isBetterT3SourcePoint(command.sourcePoint) && source.betterT3Boundary == null
      ? Effect.fail(
          refuse(command, "The selected fork boundary was not found in the source thread."),
        )
      : Effect.void;

  const forkedThread = (
    command: ThreadForkCommand,
    source: Pick<OrchestrationV2ThreadProjection, "runs"> & ForkSource,
    thread: OrchestrationV2AppThread,
  ): OrchestrationV2AppThread => {
    const { modelSelection, workspaceStrategy } = command;
    const boundary = source.betterT3Boundary ?? null;
    return {
      ...thread,
      ...(boundary === null
        ? {}
        : {
            forkHistoryItemCount:
              boundary.position + 1 + (betterT3SourceRun(source) === null ? 0 : 1),
          }),
      ...(modelSelection === undefined
        ? {}
        : { modelSelection, providerInstanceId: modelSelection.instanceId }),
      ...(command.runtimeMode === undefined ? {} : { runtimeMode: command.runtimeMode }),
      ...(command.interactionMode === undefined
        ? {}
        : { interactionMode: command.interactionMode }),
      ...(workspaceStrategy?.type === "worktree" || workspaceStrategy?.type === "root"
        ? { worktreePath: null, branch: workspaceStrategy.branch ?? null }
        : {}),
      ...(workspaceStrategy?.type === "existing_worktree"
        ? {
            worktreePath: workspaceStrategy.worktreePath,
            branch: workspaceStrategy.branch ?? null,
          }
        : {}),
    };
  };

  const forkTransfer = (
    { sourcePoint }: ThreadForkCommand,
    transfer: OrchestrationV2ContextTransfer,
  ): OrchestrationV2ContextTransfer =>
    isBetterT3SourcePoint(sourcePoint)
      ? {
          ...transfer,
          sourcePoint: {
            ...transfer.sourcePoint,
            ...(sourcePoint.type === "message"
              ? { messageId: sourcePoint.messageId }
              : { planId: sourcePoint.planId }),
          },
        }
      : transfer;

  /** A repository exploration for a Deep Plan stays read-only and tied to its planning turn. */
  const requireExplorationTurn = (
    command: DelegatedTaskCommand,
    parentThread: OrchestrationV2AppThread,
    parentRun: OrchestrationV2Run,
  ) => {
    const explorationRunId = command.fetchWorker?.deepPlanRunId;
    if (explorationRunId === undefined) return Effect.void;
    const owner = parentThread.deepPlan;
    return !isDeepPlanRun(owner) ||
      owner.id !== explorationRunId ||
      owner.threadId !== command.parentThreadId ||
      (owner.phase !== "planning" &&
        owner.phase !== "awaitingApproval" &&
        owner.phase !== "paused") ||
      parentRun.deepPlanRunId !== explorationRunId ||
      parentThread.archivedAt !== null ||
      parentThread.deletedAt !== null ||
      (parentRun.interactionMode ?? parentThread.interactionMode) !== "plan" ||
      command.interactionMode !== "plan" ||
      command.runtimeMode !== "approval-required" ||
      command.generalSubagent === true
      ? Effect.fail(
          refuse(
            command,
            "Deep Plan exploration requires an active planning turn and a read-only worker.",
          ),
        )
      : Effect.void;
  };

  const startGeneralSubagentDeadline = (
    command: DelegatedTaskCommand,
    effects: PendingEffects,
    task: { readonly childThreadId: ThreadId; readonly taskId: NodeId; readonly now: DateTime.Utc },
  ) =>
    command.generalSubagent === true
      ? Ref.update(effects, (existing) => [
          ...existing,
          generalSubagentDeadlineEffect({
            commandId: command.commandId,
            parentThreadId: command.parentThreadId,
            ...task,
          }),
        ])
      : Effect.void;

  return {
    withForkBoundary,
    requireForkBoundary,
    forkedThread,
    forkTransfer,
    requireExplorationTurn,
    startGeneralSubagentDeadline,
  };
};
