import * as Effect from "effect/Effect";

import type { ProviderAdapterV2RuntimePolicy } from "../server/ProviderAdapter.ts";

/** Chat promises an agent that only reads, so a provider that cannot stop its agent from writing refuses it. */
export const refuseBetterT3Chat = <Refusal>(
  provider: string,
  policy: Pick<ProviderAdapterV2RuntimePolicy, "interactionMode">,
  refusal: (detail: string) => Refusal,
): Effect.Effect<void, Refusal> =>
  policy.interactionMode === "chat"
    ? Effect.fail(
        refusal(
          `${provider} does not support read-only Chat mode. Choose a different provider for Chat.`,
        ),
      )
    : Effect.void;
