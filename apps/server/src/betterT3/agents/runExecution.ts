import type { OrchestrationV2AppThread, OrchestrationV2Run, ThreadId } from "@t3tools/contracts";
import type { ProviderAdapterV2Event } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ProjectionStoreV2Shape } from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { makeResponseMetricsTracker } from "../../orchestration-v2/responseMetrics.ts";

/** Whether a run records no baseline: a review run changes no files, and a project can turn checkpoints off. */
export const makeBetterT3BaselineSkip = Effect.gen(function* () {
  const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  return Effect.fn("BetterT3RunExecution.skipsBaseline")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    if (thread.deepPlanExecution?.phase === "review") return true;
    if (Option.isNone(projects)) return false;
    const project = yield* projects.value
      .get(thread.projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    return Option.isSome(project) && project.value.checkpointsEnabled === false;
  });
});

/** Whether a settled run's checkpoint is recorded as missing instead of captured. */
export const skipsBetterT3Capture = Effect.fn("BetterT3RunExecution.skipsCapture")(function* (
  projections: Pick<ProjectionStoreV2Shape, "getThread">,
  context: { readonly deepPlanReview?: boolean | undefined },
  threadId: ThreadId,
) {
  if (context.deepPlanReview === true) return true;
  const projects = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  if (Option.isNone(projects)) return false;
  const thread = yield* projections.getThread(threadId);
  const project = yield* projects.value.get(thread.projectId);
  return Option.isSome(project) && project.value.checkpointsEnabled === false;
});

/** Adds response times to the provider events of one run before they are stored. */
export const makeBetterT3ResponseTracker = () => {
  const track = makeResponseMetricsTracker();
  return Effect.fnUntraced(function* <
    Routed extends { readonly event: ProviderAdapterV2Event; readonly accepted: boolean },
    E,
    R,
  >(routed: Routed, ingest: (routed: Routed) => Effect.Effect<void, E, R>) {
    if (!routed.accepted) return;
    for (const event of track(routed.event, DateTime.toEpochMillis(yield* DateTime.now))) {
      yield* ingest({ ...routed, event });
    }
  });
};

// A spoken turn gets no plan mode offer: its notice sat ahead of the voice policy and the live
// agent kept weighing plans for requests that needed none.
export const betterT3TurnFields = (run: OrchestrationV2Run) =>
  run.allowAgentPlanMode === true && run.voiceMode !== true
    ? { allowAgentPlanMode: true as const }
    : {};
