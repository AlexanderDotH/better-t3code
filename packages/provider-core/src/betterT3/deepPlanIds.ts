import { type DeepPlanReviewTarget, type DeepPlanRunId, ThreadId } from "@t3tools/contracts";

export interface BetterT3DeepPlanIds {
  readonly deepPlanLaneThread: (input: {
    readonly runId: DeepPlanRunId;
    readonly laneId: string;
  }) => ThreadId;
  readonly deepPlanReviewThread: (input: {
    readonly runId: DeepPlanRunId;
    readonly planVersion: number;
    readonly target: DeepPlanReviewTarget;
    readonly round: number;
  }) => ThreadId;
}

export const betterT3DeepPlanIds = (
  joinId: (prefix: string, ...parts: ReadonlyArray<string | number>) => string,
): BetterT3DeepPlanIds => ({
  deepPlanLaneThread: ({ runId, laneId }) =>
    ThreadId.make(joinId("thread", "deep-plan", "lane", runId, laneId)),
  deepPlanReviewThread: ({ runId, planVersion, target, round }) =>
    ThreadId.make(
      joinId(
        "thread",
        "deep-plan",
        "review",
        runId,
        planVersion,
        target.kind,
        ...(target.kind === "step" ? [target.stepId] : []),
        round,
      ),
    ),
});
