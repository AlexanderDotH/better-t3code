import {
  type DeepPlanSourceRef,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadReadResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as PeerMcpClient from "../peer/PeerMcpClient.ts";

export interface PeerThreadMembers {
  readonly assertReadableThread: (
    ref: DeepPlanSourceRef,
  ) => Effect.Effect<void, OrchestratorMcpFailure>;
}

export const make = (
  peers: PeerMcpClient.PeerMcpClient["Service"],
  requireEnabled: Effect.Effect<void, OrchestratorMcpFailure>,
): PeerThreadMembers => ({
  assertReadableThread: Effect.fn("PeerForwarding.assertReadableThread")(function* ({
    environmentId,
    threadId,
    projectId,
  }) {
    yield* requireEnabled;
    // The start preflight needs the thread identity, so skip the message page.
    const { thread } = yield* peers.call({
      environmentId,
      tool: "t3_thread_read",
      arguments: { threadId, afterPosition: Number.MAX_SAFE_INTEGER, limit: 1, runLimit: 1 },
      limits: { runtimeMode: "approval-required", interactionMode: "plan" },
      success: OrchestratorMcpThreadReadResult,
    });
    if (thread.threadId !== threadId || thread.projectId !== projectId) {
      return yield* new OrchestratorMcpFailure({
        code: "thread_not_found",
        message: "The selected chat was not found in its project.",
      });
    }
  }),
});
