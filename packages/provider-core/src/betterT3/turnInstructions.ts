import type { ProviderAdapterV2RuntimePolicy } from "../server/ProviderAdapter.ts";
import { buildRuntimeInstructions } from "../server/runtimeInstructions.ts";

type RuntimeContext = Omit<
  Parameters<typeof buildRuntimeInstructions>[0],
  "interactionMode" | "runtimePolicy"
> & { readonly runtimePolicy: ProviderAdapterV2RuntimePolicy };

/** The runtime text for a turn, with the Chat mode block when its policy asks for one. */
export const betterT3RuntimeInstructions = (runtime: RuntimeContext): string =>
  buildRuntimeInstructions({ ...runtime, interactionMode: runtime.runtimePolicy.interactionMode });
