import { DeepPlanError, type OrchestrationV2Command } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { DeepPlanWorkflow } from "../../deepPlanning/DeepPlanWorkflow.ts";
import * as AttachmentClaims from "../../orchestration-v2/AttachmentClaims.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";

const pauseDeepPlan = Effect.fn("BetterT3MessageIntake.pauseDeepPlan")(function* (
  threadId: Extract<OrchestrationV2Command, { type: "thread.stop" }>["threadId"],
) {
  const deepPlan = yield* Effect.serviceOption(DeepPlanWorkflow);
  if (Option.isNone(deepPlan)) return;
  yield* deepPlan.value.pauseForStop(threadId).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not pause the Deep Plan for a stopped thread", {
        threadId,
        error: error.message,
      }),
    ),
  );
});

const forkIntoWorktree = Effect.fn("BetterT3MessageIntake.forkIntoWorktree")(function* (
  command: Extract<OrchestrationV2Command, { type: "thread.fork" }>,
  workspaceStrategy: Extract<
    ThreadLaunch.ThreadLaunchWorkspaceStrategy,
    { readonly type: "worktree" }
  >,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* Effect.serviceOption(ThreadLaunch.ThreadLaunchService);
  if (Option.isNone(launches))
    return yield* new AttachmentClaims.AttachmentClaimError({
      message: "Workspace preparation is unavailable.",
    });
  const source = yield* threads.getThreadShell(command.sourceThreadId);
  if (source === null) return yield* threads.dispatch(command);
  yield* launches.value.checkWorktreeBase({ projectId: source.projectId, workspaceStrategy });
  const result = yield* threads.dispatch(command);
  yield* launches.value.prepareForkWorkspace({
    commandId: command.commandId,
    threadId: command.targetThreadId,
    projectId: source.projectId,
    workspaceStrategy,
  });
  return { ...result, sequence: yield* threads.getThreadEventSequence(command.targetThreadId) };
});

/** Runs what only this fork does with a client command. No result leaves the command to upstream. */
export const dispatchBetterT3Command = Effect.fn("BetterT3MessageIntake.dispatch")(function* (
  command: OrchestrationV2Command,
) {
  if (command.type === "thread.deep-plan.start" || command.type === "thread.deep-plan.update") {
    const deepPlan = yield* Effect.serviceOption(DeepPlanWorkflow);
    if (Option.isNone(deepPlan))
      return yield* new DeepPlanError({
        code: "target-unavailable",
        message: "Deep Plan is unavailable.",
      });
    return yield* deepPlan.value.dispatch(command);
  }
  if (command.type === "thread.stop") yield* pauseDeepPlan(command.threadId);
  if (command.type === "thread.fork" && command.workspaceStrategy?.type === "worktree")
    return yield* forkIntoWorktree(command, command.workspaceStrategy);
  return undefined;
});
