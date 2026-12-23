import {
  type DeepPlanExecutionContext,
  type DeepPlanRun,
  type DeepPlanRunId,
  isDeepPlanRun,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ServerCommand,
  PlanId,
  type ThreadDeepPlanAdvanceCommand,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  advanceDeepPlanRun,
  invalidDeepPlanCommand,
  startDeepPlanRun,
  updateDeepPlanRun,
} from "../../deepPlanning/deepPlanDecision.ts";
import { deepPlanMarkdown } from "../../deepPlanning/deepPlanMarkdown.ts";
import { deepPlanTurnMessageId, reviewTarget } from "../../deepPlanning/deepPlanNextAction.ts";
import { isActiveRun } from "../../orchestration-v2/CommandPolicy.ts";
import { withMessageOptions } from "./messageStart.ts";
import type { CommandTools, PendingEffects, PendingEvents } from "./orchestratorTools.ts";
import { withDeepPlanThread } from "./threadFields.ts";

export const makeBetterT3DeepPlanCommands = (tools: CommandTools) => {
  const {
    dispatchMessage,
    dispatchThreadCreate,
    emit,
    findThread,
    getProjectionWithPendingEvents,
    mapDispatchError,
    nextRunOrdinal,
    nextTurnItemOrdinal,
    projectionStore,
    providerAdapters,
  } = tools;

  const deepPlanProposalId = (runId: DeepPlanRunId, version: number) =>
    `deep-plan:${runId}:${version}`;

  // Each version keeps its own record, so an older one stays readable but is never actionable.
  const recordDeepPlanProposal = Effect.fn("orchestrationV2.dispatch.deepPlanProposal")(
    function* (input: {
      readonly command: OrchestrationV2ServerCommand;
      readonly events: PendingEvents;
      readonly threadId: ThreadId;
      readonly previous: DeepPlanRun | null | undefined;
      readonly run: DeepPlanRun;
      readonly now: DateTime.Utc;
    }) {
      const { command, events, threadId, previous, run, now } = input;
      if (run.plan === null) return;
      const emitEvent = emit(events, command);
      const version = run.plan.version;
      const id = deepPlanProposalId(run.id, version);
      const planId = PlanId.make(id);
      if (run.approval !== null && previous?.approval == null) {
        const approved = yield* projectionStore
          .getPlan(threadId, planId)
          .pipe(mapDispatchError(command));
        if (approved === undefined) return;
        yield* emitEvent({
          type: "plan.updated",
          threadId,
          ...(approved.runId === null ? {} : { runId: approved.runId }),
          nodeId: approved.nodeId,
          occurredAt: now,
          payload: { ...approved, status: "completed" },
        });
        return;
      }
      if (previous?.plan?.version === version) return;

      const replaced =
        version > 1
          ? yield* projectionStore
              .getPlan(threadId, PlanId.make(deepPlanProposalId(run.id, version - 1)))
              .pipe(mapDispatchError(command))
          : undefined;
      if (replaced?.status === "active")
        yield* emitEvent({
          type: "plan.updated",
          threadId,
          ...(replaced.runId === null ? {} : { runId: replaced.runId }),
          nodeId: replaced.nodeId,
          occurredAt: now,
          payload: { ...replaced, status: "superseded" },
        });

      const projection = yield* getProjectionWithPendingEvents(threadId, events);
      const target =
        projection.runs.find((candidate) => candidate.status === "running") ??
        projection.runs
          .filter((candidate) => candidate.status !== "queued")
          .toSorted((left, right) => right.ordinal - left.ordinal)[0];
      const nodeId = NodeId.make(id);
      const runId = target?.id ?? null;
      const providerThreadId = target?.providerThreadId ?? null;
      const providerTurnId =
        projection.providerTurns.find((turn) => turn.runAttemptId === target?.activeAttemptId)
          ?.id ?? null;
      const markdown = deepPlanMarkdown(run.plan);
      const deepPlan = { runId: run.id, planVersion: version };
      const scope = {
        threadId,
        ...(runId === null ? {} : { runId }),
        nodeId,
        occurredAt: now,
      };
      yield* emitEvent({
        type: "node.updated",
        ...scope,
        payload: {
          id: nodeId,
          threadId,
          runId,
          parentNodeId: target?.rootNodeId ?? null,
          rootNodeId: target?.rootNodeId ?? nodeId,
          kind: "plan",
          status: "completed",
          countsForRun: false,
          providerThreadId,
          providerTurnId,
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: null,
          startedAt: now,
          completedAt: now,
        },
      });
      yield* emitEvent({
        type: "plan.updated",
        ...scope,
        payload: {
          id: planId,
          threadId,
          runId,
          nodeId,
          kind: "proposed_plan",
          status: "active",
          markdown,
          deepPlan,
        },
      });
      yield* emitEvent({
        type: "turn-item.updated",
        ...scope,
        payload: {
          id: TurnItemId.make(id),
          threadId,
          runId,
          nodeId,
          providerThreadId,
          providerTurnId,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: yield* nextTurnItemOrdinal(projection),
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "proposed_plan",
          deepPlan,
          planId,
          markdown,
          streaming: false,
        },
      });
    },
  );

  const dispatchDeepPlanStartTurn = Effect.fn("Orchestrator.dispatchDeepPlanStartTurn")(function* (
    command: ThreadDeepPlanAdvanceCommand,
    transition: Extract<ThreadDeepPlanAdvanceCommand["transition"], { type: "start-turn" }>,
    owner: OrchestrationV2AppThread,
    approval: NonNullable<DeepPlanRun["approval"]>,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const { turn } = transition;
    const review = turn.kind === "review" || turn.kind === "finalReview";
    const target = reviewTarget(turn);
    const implementationThreadId = approval.lanes[0]!.threadId;
    const parent =
      implementationThreadId === owner.id ? owner : yield* findThread(implementationThreadId);
    const unavailable = invalidDeepPlanCommand(
      command,
      "The Deep Plan target thread is unavailable.",
      "target-unavailable",
    );
    if (parent === null || parent.archivedAt !== null || parent.deletedAt !== null)
      return yield* mapDispatchError(command)(Effect.fail(unavailable));

    const modelSelection = review ? approval.reviewer : approval.implementation;
    const executionBase = {
      runId: command.runId,
      runThreadId: owner.id,
      approvedPlanVersion: approval.planVersion,
      modelSelection,
    };
    const execution: DeepPlanExecutionContext = review
      ? { ...executionBase, phase: "review", readOnly: true, review: { target, round: turn.round } }
      : {
          ...executionBase,
          phase: "execution",
          ...(turn.laneId === null ? {} : { laneId: turn.laneId }),
        };
    const existing =
      turn.threadId === owner.id
        ? owner
        : turn.threadId === implementationThreadId
          ? parent
          : yield* findThread(turn.threadId);
    const runtimeMode = review
      ? "approval-required"
      : (existing?.runtimeMode ?? parent.runtimeMode);
    // DelegatedWorkerGuards can only decline a reviewer's edits that arrive as approval requests.
    // An unavailable provider keeps the default and fails when its turn starts.
    const interactionMode =
      review &&
      !(yield* providerAdapters.get(modelSelection.instanceId).pipe(
        Effect.flatMap((adapter) => adapter.getCapabilities()),
        Effect.map((capabilities) => capabilities.approvals.supportsFileChangeApproval),
        Effect.orElseSucceed(() => true),
      ))
        ? "plan"
        : "default";
    if (existing === null) {
      const stepTitle = isDeepPlanRun(owner.deepPlan)
        ? owner.deepPlan.plan?.steps.find((step) => step.id === turn.stepId)?.title
        : undefined;
      const title = review
        ? turn.stepId === null
          ? "Deep Plan final review"
          : `Deep Plan review: ${stepTitle ?? turn.stepId}`
        : `Deep Plan lane ${approval.lanes.findIndex((lane) => lane.laneId === turn.laneId) + 1}`;
      yield* dispatchThreadCreate(
        {
          type: "thread.create",
          commandId: command.commandId,
          threadId: turn.threadId,
          projectId: parent.projectId,
          title,
          modelSelection,
          runtimeMode,
          interactionMode,
          branch: parent.branch,
          worktreePath: parent.worktreePath,
          createdBy: "agent",
          creationSource: "server",
        },
        events,
      ).pipe(withDeepPlanThread({ execution, parent }));
    } else if (
      existing.archivedAt !== null ||
      existing.deletedAt !== null ||
      existing.projectId !== parent.projectId ||
      existing.worktreePath !== parent.worktreePath ||
      existing.branch !== parent.branch ||
      (existing.id !== owner.id &&
        (existing.deepPlanExecution?.runId !== command.runId ||
          existing.deepPlanExecution.runThreadId !== owner.id ||
          existing.deepPlanExecution.approvedPlanVersion !== approval.planVersion ||
          existing.deepPlanExecution.phase !== execution.phase))
    ) {
      return yield* mapDispatchError(command)(Effect.fail(unavailable));
    }

    yield* dispatchMessage(
      {
        type: "message.dispatch",
        commandId: command.commandId,
        threadId: turn.threadId,
        messageId: deepPlanTurnMessageId(command.commandId),
        text: transition.prompt,
        attachments: [],
        modelSelection,
        runtimeMode,
        interactionMode,
        createdBy: "agent",
        creationSource: "server",
        idleGuard: { latestRunId: transition.latestRunId },
        dispatchMode: { type: "start_immediately" },
      },
      events,
      effects,
    ).pipe(withMessageOptions({ trustedDeepPlanRunId: command.runId }));
  });

  const requireFinishedDeepPlanTurns = Effect.fn("Orchestrator.requireFinishedDeepPlanTurns")(
    function* (command: OrchestrationV2ServerCommand, run: DeepPlanRun) {
      for (const turn of run.activeTurns) {
        const { runs } = yield* projectionStore
          .getThreadRecords(turn.threadId, ["runs"])
          .pipe(mapDispatchError(command));
        const providerRun = runs.find(
          (candidate) => candidate.userMessageId === deepPlanTurnMessageId(turn.commandId),
        );
        if (
          providerRun !== undefined &&
          (isActiveRun(providerRun) || providerRun.status === "queued")
        )
          return yield* mapDispatchError(command)(
            Effect.fail(
              invalidDeepPlanCommand(
                command,
                "Wait for the active Deep Plan turns to finish before replacing this plan.",
                "target-busy",
              ),
            ),
          );
      }
    },
  );

  const dispatchDeepPlan = Effect.fn("Orchestrator.dispatchDeepPlan")(function* (
    command: Extract<OrchestrationV2ServerCommand, { type: `thread.deep-plan.${string}` }>,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const owner = yield* projectionStore
      .getThread(command.threadId)
      .pipe(mapDispatchError(command));
    const unavailablePause =
      command.type === "thread.deep-plan.advance" &&
      command.transition.type === "pause" &&
      command.transition.pause.kind === "unavailable";
    if (owner.deletedAt !== null || (owner.archivedAt !== null && !unavailablePause))
      return yield* mapDispatchError(command)(
        Effect.fail(
          invalidDeepPlanCommand(
            command,
            "The Deep Plan owner thread is unavailable.",
            "target-unavailable",
          ),
        ),
      );
    const previous = isDeepPlanRun(owner.deepPlan) ? owner.deepPlan : null;
    const approvalCommand =
      command.type === "thread.deep-plan.update" && command.mutation.type === "approve"
        ? command.mutation
        : undefined;
    const baseTurnCount =
      approvalCommand?.implementationThread === "current"
        ? nextRunOrdinal(
            yield* projectionStore
              .getThreadRecords(owner.id, ["runs"])
              .pipe(mapDispatchError(command)),
          ) - 1
        : 0;
    const run = yield* (
      command.type === "thread.deep-plan.start"
        ? startDeepPlanRun(command, owner.deepPlan)
        : command.type === "thread.deep-plan.update"
          ? updateDeepPlanRun(owner.deepPlan, command, baseTurnCount)
          : advanceDeepPlanRun(owner.deepPlan, command)
    ).pipe(mapDispatchError(command));
    if (run === previous) return;

    if (
      previous !== null &&
      (command.type === "thread.deep-plan.start" ||
        (command.type === "thread.deep-plan.update" && command.mutation.type === "publish-plan"))
    ) {
      yield* requireFinishedDeepPlanTurns(command, previous);
    }
    if (command.type === "thread.deep-plan.start" && owner.deepPlanExecution !== undefined) {
      const boundOwner = yield* findThread(owner.deepPlanExecution.runThreadId);
      const bound = boundOwner?.deepPlan;
      if (owner.deepPlanExecution.phase === "review")
        return yield* mapDispatchError(command)(
          Effect.fail(
            invalidDeepPlanCommand(
              command,
              "Start the new Deep Plan in a planning or implementation thread.",
              "target-unavailable",
            ),
          ),
        );
      if (
        isDeepPlanRun(bound) &&
        bound.id === owner.deepPlanExecution.runId &&
        (bound.approval?.planVersion ?? null) === owner.deepPlanExecution.approvedPlanVersion
      ) {
        if (bound.phase !== "completed" && bound.phase !== "cancelled")
          return yield* mapDispatchError(command)(
            Effect.fail(
              invalidDeepPlanCommand(
                command,
                "This thread already belongs to an active Deep Plan.",
                "operation-conflict",
              ),
            ),
          );
        yield* requireFinishedDeepPlanTurns(command, bound);
      }
    }
    if (
      command.type === "thread.deep-plan.update" &&
      "byThreadId" in command &&
      command.byThreadId !== undefined &&
      command.byThreadId !== owner.id
    ) {
      const actor = yield* findThread(command.byThreadId);
      if (
        actor === null ||
        actor.deletedAt !== null ||
        actor.archivedAt !== null ||
        actor.deepPlanExecution?.runId !== run.id ||
        actor.deepPlanExecution.runThreadId !== owner.id ||
        actor.deepPlanExecution.approvedPlanVersion !== run.approval?.planVersion
      )
        return yield* mapDispatchError(command)(
          Effect.fail(
            invalidDeepPlanCommand(
              command,
              "The acting thread does not belong to this Deep Plan.",
              "actor-mismatch",
            ),
          ),
        );
    }
    if (approvalCommand?.implementationThread === "new" && run.approval !== null) {
      const { threadId, laneId } = run.approval.lanes[0]!;
      yield* dispatchThreadCreate(
        {
          type: "thread.create",
          commandId: command.commandId,
          threadId,
          projectId: owner.projectId,
          title: run.plan!.goal,
          modelSelection: approvalCommand.implementation,
          runtimeMode: owner.runtimeMode,
          interactionMode: "default",
          branch: owner.branch,
          worktreePath: owner.worktreePath,
          createdBy: "user",
          creationSource: "server",
        },
        events,
      ).pipe(
        withDeepPlanThread({
          execution: {
            runId: run.id,
            runThreadId: owner.id,
            approvedPlanVersion: run.approval.planVersion,
            modelSelection: run.approval.implementation,
            phase: "execution",
            laneId,
          },
        }),
      );
    }
    if (command.type === "thread.deep-plan.advance" && command.transition.type === "settle-turn") {
      const { turnCommandId } = command.transition;
      const activeTurn = previous?.activeTurns.find((turn) => turn.commandId === turnCommandId);
      if (activeTurn !== undefined) {
        const { runs } = yield* projectionStore
          .getThreadRecords(activeTurn.threadId, ["runs"])
          .pipe(mapDispatchError(command));
        if (
          !runs.some(
            (run) =>
              run.userMessageId === deepPlanTurnMessageId(turnCommandId) &&
              !isActiveRun(run) &&
              run.status !== "queued",
          )
        )
          return yield* mapDispatchError(command)(
            Effect.fail(invalidDeepPlanCommand(command, "The Deep Plan turn has not finished.")),
          );
      }
    }

    const now = yield* DateTime.now;
    yield* emit(
      events,
      command,
    )({
      type: "thread.deep-plan-updated",
      threadId: owner.id,
      occurredAt: now,
      payload: { ...owner, deepPlan: run, updatedAt: now },
    });
    if (command.type === "thread.deep-plan.update")
      yield* recordDeepPlanProposal({ command, events, threadId: owner.id, previous, run, now });
    if (
      command.type === "thread.deep-plan.advance" &&
      command.transition.type === "start-turn" &&
      run.approval !== null
    )
      yield* dispatchDeepPlanStartTurn(
        command,
        command.transition,
        owner,
        run.approval,
        events,
        effects,
      );
  });

  return dispatchDeepPlan;
};
