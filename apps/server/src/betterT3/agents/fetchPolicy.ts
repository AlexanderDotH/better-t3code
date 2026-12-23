import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";

import type { RuntimePolicyV2Shape } from "../../orchestration-v2/RuntimePolicy.ts";

/** A fetch agent only reads, whatever mode its thread records. */
export const betterT3RuntimePolicy = (policies: RuntimePolicyV2Shape): RuntimePolicyV2Shape => ({
  ...policies,
  resolve: (input) =>
    policies.resolve(input).pipe(
      Effect.map((policy) =>
        input.thread.fetchWorker === undefined
          ? policy
          : ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
              ...policy,
              commandExecutionPolicy: input.thread.fetchWorker.commandExecutionPolicy,
              sandboxPolicy: { type: "read-only" },
            }),
      ),
    ),
});
