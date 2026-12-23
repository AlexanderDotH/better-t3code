import type { Atom } from "effect/reactivity";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcSubscriptionAtomFamily } from "../state/runtime.ts";

export function betterT3ThreadAiSearchAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    // Unmounting interrupts the server's run, so closing the search stops spending the model.
    threadAiSearch: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:orchestration:thread-ai-search",
      tag: ORCHESTRATION_V2_WS_METHODS.aiSearchThreads,
      completeWhen: (update) => update._tag === "result",
      completedTtlMs: 5 * 60_000,
      idleTtlMs: 0,
    }),
  };
}
