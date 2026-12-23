import * as Schema from "effect/Schema";
import { PositiveInt, TrimmedNonEmptyString } from "../baseSchemas.ts";

export const CODEX_REASONING_EFFORT_OPTION_ID = "reasoningEffort";

export const T3_AUTO_REASONING_OPTION_ID = "t3AutoReasoning";

const AGENT_REASONING_EFFORT_VALUES = ["minimal", "low", "medium", "high", "xhigh"] as const;

export const AgentReasoningEffort = Schema.Literals(AGENT_REASONING_EFFORT_VALUES);
export type AgentReasoningEffort = typeof AgentReasoningEffort.Type;

export const DEFAULT_AGENT_REASONING_EFFORT: AgentReasoningEffort = "medium";

const NonNegativeFiniteNumber = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
);

export const ModelDecisionSupport = Schema.Literals(["none", "prompted", "native"]);
export type ModelDecisionSupport = typeof ModelDecisionSupport.Type;

export const ModelSelectionSupport = Schema.Struct({
  agent: Schema.Boolean,
  textGeneration: Schema.Boolean,
  decision: ModelDecisionSupport,
});
export type ModelSelectionSupport = typeof ModelSelectionSupport.Type;

export const ModelSelectionPurpose = Schema.Literals([
  "agent",
  "text-generation",
  "decision",
  "context-compaction",
  "extension",
]);
export type ModelSelectionPurpose = typeof ModelSelectionPurpose.Type;

/** Capability assumptions for selectable models advertised by older servers. */
export const LEGACY_MODEL_SELECTION_SUPPORT: ModelSelectionSupport = {
  agent: true,
  textGeneration: true,
  decision: "prompted",
};

export const BetterT3ModelCapabilityFields = {
  selectionSupport: Schema.optional(ModelSelectionSupport),
  contextWindow: Schema.optional(
    Schema.Struct({
      defaultTokens: PositiveInt,
      maxTokens: PositiveInt,
      effectivePercent: Schema.optional(
        Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      ),
    }),
  ),
  inputModalities: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  outputModalities: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  pricing: Schema.optional(
    Schema.Struct({
      promptUsdPerMillion: Schema.optional(NonNegativeFiniteNumber),
      completionUsdPerMillion: Schema.optional(NonNegativeFiniteNumber),
    }),
  ),
  toolSupport: Schema.optional(
    Schema.Struct({
      tools: Schema.Boolean,
      parallelToolCalls: Schema.Boolean,
      toolChoice: Schema.Boolean,
    }),
  ),
};
