import { TextGenerationError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { ProviderTextGeneration } from "../server/textGeneration.ts";
import type { BetterT3ProviderTextGeneration } from "./textGeneration.ts";

/** What `fromRunner` adds for every provider with a JSON runner. */
export const BETTER_T3_RUNNER_TEXT_OPERATIONS = [
  "summarizeContext",
  "decideAutoReasoning",
  "generateThreadMetadata",
  "translateTranscriptToEnglish",
  "improvePrompt",
  "reviewPlanParallelism",
  "planFetchExploration",
  "planThreadSearch",
  "rankThreadSearch",
] as const satisfies ReadonlyArray<keyof BetterT3ProviderTextGeneration>;

/** A JSON runner supports all of these, so its callers need not ask whether one is missing. */
export type BetterT3RunnerTextGeneration = ProviderTextGeneration &
  Required<Pick<BetterT3ProviderTextGeneration, (typeof BETTER_T3_RUNNER_TEXT_OPERATIONS)[number]>>;

export const BETTER_T3_TEXT_OPERATIONS = [
  ...BETTER_T3_RUNNER_TEXT_OPERATIONS,
  "runAgentApp",
  "decisionGeneration",
] as const satisfies ReadonlyArray<keyof BetterT3ProviderTextGeneration>;

/** Every operation that is a single call; only the fork's own drivers have `decisionGeneration`. */
type ForwardedOperation = Exclude<keyof BetterT3ProviderTextGeneration, "decisionGeneration">;

/**
 * Hands the fork's operations to a text generation service that is loaded or picked per call.
 * Callers ask whether an operation exists before they use it, so name exactly the supported ones.
 */
export function forwardBetterT3TextOperations(
  operations: ReadonlyArray<ForwardedOperation>,
  run: <A>(
    operation: ForwardedOperation,
    use: (service: ProviderTextGeneration) => Effect.Effect<A, TextGenerationError>,
  ) => Effect.Effect<A, TextGenerationError>,
): Pick<BetterT3ProviderTextGeneration, ForwardedOperation> {
  return Object.fromEntries(
    operations.map((operation) => [
      operation,
      (input: never) =>
        run<unknown>(
          operation,
          (service) =>
            service[operation]?.(input) ??
            Effect.fail(
              new TextGenerationError({
                operation,
                detail: `This provider does not support ${operation}.`,
              }),
            ),
        ),
    ]),
  );
}
