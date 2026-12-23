import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { DeepPlanWorkflow } from "../deepPlanning/DeepPlanWorkflow.ts";

/** Without the pause, the plan's conductor would wake the thread an agent just stopped. */
export const pauseDeepPlanForStop = Effect.fn("BetterT3.pauseDeepPlanForStop")(function* (
  threadId: ThreadId,
) {
  const deepPlan = yield* Effect.serviceOption(DeepPlanWorkflow);
  if (Option.isNone(deepPlan)) return;
  yield* deepPlan.value.pauseForStop(threadId).pipe(
    Effect.catch((error) =>
      Effect.logWarning("orchestrator-mcp.deep-plan-pause-failed", {
        threadId,
        error: error.message,
      }),
    ),
  );
});
