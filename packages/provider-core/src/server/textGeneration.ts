import type {
  BranchNamingOptions,
  DecisionGenerationInput,
  DecisionGenerationResult,
  DecisionGenerationError,
  ProviderInteractionMode,
  ChatAttachment,
  ModelSelection,
  ProjectId,
  PullRequestReviewGuide,
  TextGenerationError,
} from "@t3tools/contracts";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";

import type { TextGenerationPolicy } from "./textGenerationPolicy.ts";
import type { ChangeProducer, ThreadTitleForkSource } from "./textGenerationPrompts.ts";

export interface CommitMessageGenerationInput {
  cwd: string;
  branch: string | null;
  stagedSummary: string;
  stagedPatch: string;
  includeBranch?: boolean;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface CommitMessageGenerationResult {
  subject: string;
  body: string;
  branch?: string | undefined;
}

export interface PrContentGenerationInput {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  commitSummary: string;
  diffSummary: string;
  diffPatch: string;
  changeRequestTemplate?: string | undefined;
  threadContext?: string | undefined;
  producedBy?: ReadonlyArray<ChangeProducer> | undefined;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface PrContentGenerationResult {
  title: string;
  body: string;
}

export interface BranchNameGenerationInput {
  naming?: BranchNamingOptions | undefined;
  cwd: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
  /** How long to wait for the model's answer once the provider is ready, not for it to start. */
  responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}

export interface BranchNameGenerationResult {
  branch: string;
}

export interface ThreadTitleGenerationInput {
  linkedContext?: string | undefined;
  cwd: string;
  message: string;
  projectTitle?: string | undefined;
  previousTitle?: string | undefined;
  forkSource?: ThreadTitleForkSource | undefined;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  instructions?: string | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface ThreadTitleGenerationResult {
  title: string;
  needsRefinement?: boolean | undefined;
}

export interface ReviewGuideStackLayer {
  readonly number: number;
  readonly title: string | null;
  readonly headSha: string | null;
  readonly state: "open" | "closed" | "merged";
}

export interface ReviewGuideGenerationInput {
  /** A scratch checkout of the pull request's head. */
  cwd: string;
  /** The project folder the checkout was made from; the user's own relative paths resolve here. */
  projectCwd: string;
  number: number;
  title: string;
  description: string;
  baseBranch: string;
  baseCommit: string;
  settledReview: string;
  instructions?: string | undefined;
  stack?: ReadonlyArray<ReviewGuideStackLayer> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export type ReviewGuideGenerationResult = Omit<
  PullRequestReviewGuide,
  "headSha" | "generatedAt" | "modelSelection"
>;

export interface TranscriptionPostProcessingInput {
  cwd: string;
  prompt: string;
  modelSelection: ModelSelection;
}

export interface TranscriptionPostProcessingResult {
  transcription: string;
}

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

export interface ProviderTextGeneration {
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
  readonly generateTranscriptionPostProcessing: (
    input: TranscriptionPostProcessingInput,
  ) => Effect.Effect<TranscriptionPostProcessingResult, TextGenerationError>;

  readonly generateCommitMessage: (
    input: CommitMessageGenerationInput,
  ) => Effect.Effect<CommitMessageGenerationResult, TextGenerationError>;

  readonly generatePrContent: (
    input: PrContentGenerationInput,
  ) => Effect.Effect<PrContentGenerationResult, TextGenerationError>;

  readonly generateBranchName: (
    input: BranchNameGenerationInput,
  ) => Effect.Effect<BranchNameGenerationResult, TextGenerationError>;

  readonly generateThreadTitle: (
    input: ThreadTitleGenerationInput,
  ) => Effect.Effect<ThreadTitleGenerationResult, TextGenerationError>;

  readonly generateReviewGuide: (
    input: ReviewGuideGenerationInput,
  ) => Effect.Effect<ReviewGuideGenerationResult, TextGenerationError>;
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
