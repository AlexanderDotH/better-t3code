import { parseGoalCommand } from "@t3tools/contracts";

import type { ThreadStructure } from "../state/models.ts";

type Run = ThreadStructure["runs"][number];
type Message = ThreadStructure["messages"][number];
type ProviderSession = ThreadStructure["providerSessions"][number];

/** Adds to each queued message whether it may steer the running turn. */
export function betterT3QueueWorkflow<
  State extends { readonly canPromoteToSteer: boolean; readonly promoteSkipsCompaction: boolean },
  Queued extends { readonly run: Run; readonly message?: Message },
>(
  projection: Pick<ThreadStructure, "thread">,
  activeRun: Run | null,
  session: ProviderSession | null,
  state: State & { readonly queuedRuns: ReadonlyArray<Queued> },
) {
  const { canPromoteToSteer, promoteSkipsCompaction } = state;
  const queuedRuns = state.queuedRuns.map((queued) => {
    const { message, run } = queued;
    const goalCommand =
      (session?.driver === "codex" || session?.driver === "claudeAgent") &&
      message !== undefined &&
      parseGoalCommand(message) !== null;
    return {
      ...queued,
      canPromoteToSteer:
        canPromoteToSteer &&
        (promoteSkipsCompaction ||
          goalCommand ||
          ((activeRun?.interactionMode ?? projection.thread.interactionMode) ===
            (run.interactionMode ?? projection.thread.interactionMode) &&
            activeRun?.deepPlanRunId === run.deepPlanRunId)),
    };
  });
  return { ...state, queuedRuns };
}
