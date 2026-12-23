import * as Schema from "effect/Schema";
import { NonNegativeInt } from "../baseSchemas.ts";

export const BetterT3ThreadTokenUsageFields = {
  cumulativeUsage: Schema.optional(
    Schema.Struct({
      inputTokens: NonNegativeInt,
      cachedInputTokens: NonNegativeInt,
      outputTokens: NonNegativeInt,
      reasoningOutputTokens: NonNegativeInt,
    }),
  ),
};
