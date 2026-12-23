import type { TurnTokenUsage } from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";

import { providerResponseMetrics } from "../../provider/ResponseMetrics.ts";

/** Adds how long the finished turn took and when its first token arrived. */
export function withBetterT3ResponseMetrics<
  Turn extends { readonly turnTokenUsage?: TurnTokenUsage | undefined },
>(
  input: {
    readonly completedAt: DateTime.Utc;
    readonly context: { readonly startedAt: DateTime.Utc; readonly firstTokenAt?: DateTime.Utc };
  },
  turn: Turn,
) {
  return {
    ...turn,
    responseMetrics: providerResponseMetrics({
      startedAt: input.context.startedAt,
      completedAt: input.completedAt,
      firstTokenAt: input.context.firstTokenAt,
      tokenUsage: turn.turnTokenUsage,
    }),
  };
}
