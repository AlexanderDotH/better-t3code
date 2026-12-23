import type {
  ChatAttachment,
  DecisionGenerationError,
  DecisionGenerationInput,
  DecisionGenerationResult,
  ModelSelection,
  ProjectId,
  ProviderInteractionMode,
  TextGenerationError,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

export interface AgentAppGenerationInput {
  readonly cwd: string;
  readonly modelSelection: ModelSelection;
  readonly projectId: ProjectId;
  readonly prompt: string;
  /** Absolute paths of pictures to send with the prompt. */
  readonly imagePaths?: ReadonlyArray<string> | undefined;
  /** Defaults to true. */
  readonly webSearch?: boolean | undefined;
  /** Fails with reason "model-unavailable" where the provider would otherwise run another model. */
  readonly exactModel?: boolean | undefined;
}

export interface BetterT3ProviderTextGeneration {
  /** Non-persistent app jobs may use web search, never workspace tools. */
  readonly runAgentApp?: (
    input: AgentAppGenerationInput,
  ) => Effect.Effect<string, TextGenerationError>;
  readonly summarizeContext?: (
    input: ContextSummaryInput,
  ) => Effect.Effect<ContextSummaryResult, TextGenerationError>;
  readonly decideAutoReasoning?: (
    input: AutoReasoningGenerationInput,
  ) => Effect.Effect<AutoReasoningGenerationResult, TextGenerationError>;
  readonly generateThreadMetadata?: (
    input: ThreadMetadataGenerationInput,
  ) => Effect.Effect<ThreadMetadataGenerationResult, TextGenerationError>;
  readonly translateTranscriptToEnglish?: (
    input: TranscriptTranslationInput,
  ) => Effect.Effect<TranscriptTranslationResult, TextGenerationError>;
  readonly improvePrompt?: (
    input: PromptImprovementInput,
  ) => Effect.Effect<PromptImprovementResult, TextGenerationError>;
  readonly reviewPlanParallelism?: (
    input: PlanParallelismReviewGenerationInput,
  ) => Effect.Effect<PlanParallelismReviewGenerationResult, TextGenerationError>;
  readonly planFetchExploration?: (
    input: FetchExplorationGenerationInput,
  ) => Effect.Effect<FetchExplorationGenerationResult, TextGenerationError>;
  readonly planThreadSearch?: (
    input: ThreadSearchPlanInput,
  ) => Effect.Effect<ThreadSearchPlanResult, TextGenerationError>;
  readonly rankThreadSearch?: (
    input: ThreadSearchRankInput,
  ) => Effect.Effect<ThreadSearchRankResult, TextGenerationError>;
  readonly decisionGeneration?: {
    readonly decide: (
      input: DecisionGenerationInput & { readonly cwd: string },
    ) => Effect.Effect<DecisionGenerationResult, DecisionGenerationError>;
  };
}

export interface ThreadMetadataGenerationInput {
  cwd: string;
  message: string;
  /** Metadata-only context. Naming providers must not load or attach the binary payload. */
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  /** What model and provider to use for generation. */
  modelSelection: ModelSelection;
}
export interface ThreadMetadataGenerationResult {
  title: string;
  branch: string;
}
export interface TranscriptTranslationInput {
  cwd: string;
  text: string;
  modelSelection: ModelSelection;
}
export interface TranscriptTranslationResult {
  text: string;
}
export interface PromptImprovementInput {
  cwd: string;
  text: string;
  modelSelection: ModelSelection;
  voiceCleanup?: {
    readonly instructions: string;
    readonly context: string;
  };
}
export interface PromptImprovementResult {
  text: string;
}
export interface PlanParallelismReviewGenerationInput {
  cwd: string;
  planMarkdown: string;
  userRequest?: string | undefined;
  maxSubagents: number;
  modelSelection: ModelSelection;
}
export interface PlanParallelismReviewGenerationResult {
  recommendedSubagents: number;
}
export interface FetchExplorationWorkerPlan {
  readonly scope: string;
  readonly questions: ReadonlyArray<string>;
}
export interface FetchExplorationPlan {
  readonly decision: "skip" | "run";
  readonly workers: ReadonlyArray<FetchExplorationWorkerPlan>;
}
export interface FetchExplorationGenerationInput {
  readonly cwd: string;
  readonly userRequest: string;
  readonly repositoryOrientation: string;
  readonly maxRecommendedWorkers: number;
  readonly modelSelection: ModelSelection;
}
export interface AutoReasoningGenerationInput {
  readonly cwd: string;
  readonly userPrompt: string;
  readonly interactionMode: ProviderInteractionMode;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly allowedEfforts: ReadonlyArray<string>;
  readonly conversation: ReadonlyArray<AutoReasoningMessage>;
  readonly modelSelection: ModelSelection;
}
export interface AutoReasoningGenerationResult {
  readonly effort: string;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly totalTokens?: number;
  };
}

export type FetchExplorationGenerationResult = FetchExplorationPlan;
export interface AutoReasoningMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}
export interface ContextSummaryInput {
  readonly cwd: string;
  readonly modelSelection: ModelSelection;
  readonly previousSummary: string;
  readonly transcript: string;
}
export interface ContextSummaryResult {
  readonly summary: string;
}
export interface ThreadSearchPlanInput {
  readonly cwd: string;
  /** How the user remembers the thread, in their words. */
  readonly description: string;
  readonly today: string;
  readonly modelSelection: ModelSelection;
}
export interface ThreadSearchPlanResult {
  readonly queries: ReadonlyArray<string>;
}
export interface ThreadSearchRankCandidate {
  /** A short id for the prompt; the model answers with it. */
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly updatedAt: string | null;
  readonly snippet: string | null;
}
export interface ThreadSearchRankInput {
  readonly cwd: string;
  readonly description: string;
  readonly today: string;
  readonly candidates: ReadonlyArray<ThreadSearchRankCandidate>;
  readonly modelSelection: ModelSelection;
}
export interface ThreadSearchRankResult {
  readonly matches: ReadonlyArray<{ readonly id: string; readonly reason: string }>;
}
