import type {
  NodeId,
  OrchestrationV2DomainEvent,
  OrchestrationV2PlanArtifact,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2Shape } from "../../orchestration-v2/ProjectionStore.ts";
import type { ProviderEventIngestInput } from "../../orchestration-v2/ProviderEventIngestor.ts";

type NormalizedEvents<E> = Effect.Effect<ReadonlyArray<OrchestrationV2DomainEvent>, E>;

/** Decides which of a provider's own proposed plans reach the thread and stay implementable. */
export const makeBetterT3NativePlans = <MakeError>(
  projections: Pick<ProjectionStoreV2Shape, "getPlan" | "getThreadRecords">,
  makeEvent: (
    input: ProviderEventIngestInput,
    event: {
      readonly type: "plan.updated";
      readonly threadId: ThreadId;
      readonly payload: OrchestrationV2PlanArtifact;
      readonly runId: RunId | null;
      readonly nodeId: NodeId | null;
      readonly occurredAt: DateTime.Utc;
    },
  ) => Effect.Effect<OrchestrationV2DomainEvent, MakeError>,
) => {
  // A Deep Plan run's plan is the version it publishes; a native plan would be a second, unapproved one.
  const isInDeepPlanRun =
    /* Proposed plans arrive as streaming updates; the enclosing operation owns the span. */
    Effect.fnUntraced(function* (threadId: ThreadId, runId: RunId | null) {
      if (runId === null) return false;
      const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
        runIds: [runId],
      });
      return runs.find((run) => run.id === runId)?.deepPlanRunId !== undefined;
    });

  const planUpdate = Effect.fnUntraced(function* <E>(
    input: ProviderEventIngestInput,
    plan: Extract<OrchestrationV2PlanArtifact, { readonly kind: "proposed_plan" }>,
    normalized: NormalizedEvents<E>,
  ) {
    if (yield* isInDeepPlanRun(plan.threadId, plan.runId)) return [];
    // Only the newest proposal stays implementable; adapters cannot be trusted to
    // supersede across sessions, and Codex never does.
    const replaced =
      plan.status === "active" && (yield* projections.getPlan(plan.threadId, plan.id)) === undefined
        ? (yield* projections.getThreadRecords(plan.threadId, ["plans"])).plans.filter(
            (candidate) =>
              candidate.kind === "proposed_plan" &&
              candidate.status === "active" &&
              candidate.deepPlan === undefined,
          )
        : [];
    const events = yield* normalized;
    const occurredAt = events[0]?.occurredAt ?? (yield* DateTime.now);
    return [
      ...(yield* Effect.forEach(replaced, (candidate) =>
        makeEvent(input, {
          type: "plan.updated",
          threadId: candidate.threadId,
          payload: { ...candidate, status: "superseded" },
          runId: candidate.runId,
          nodeId: candidate.nodeId,
          occurredAt,
        }),
      )),
      ...events,
    ];
  });

  return <E>(input: ProviderEventIngestInput, normalized: NormalizedEvents<E>) => {
    const { event } = input;
    if (event.type === "plan.updated" && event.plan.kind === "proposed_plan") {
      return planUpdate(input, event.plan, normalized);
    }
    if (event.type === "turn_item.updated" && event.turnItem.type === "proposed_plan") {
      return Effect.flatMap(
        isInDeepPlanRun(event.turnItem.threadId, event.turnItem.runId),
        (skipped) => (skipped ? Effect.succeed([]) : normalized),
      );
    }
    return normalized;
  };
};
