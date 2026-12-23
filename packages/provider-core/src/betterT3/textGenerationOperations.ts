import { type ModelSelection, TextGenerationError } from "@t3tools/contracts";
import { sanitizeFeatureBranchName } from "@t3tools/shared/git";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  buildAutoReasoningPrompt,
  validateAutoReasoningDecision,
} from "../server/autoReasoning.ts";
import { makeContextSummarizer } from "../server/contextSummaryGeneration.ts";
import type { AgentAppGenerationInput, ProviderTextGeneration } from "../server/textGeneration.ts";
import type { Request, Runner } from "../server/textGenerationOperations.ts";
import { sanitizeThreadTitle } from "../server/textGenerationUtils.ts";
import {
  buildFetchExplorationPrompt,
  buildPlanParallelismReviewPrompt,
  buildPromptImprovementPrompt,
  buildThreadSearchPlanPrompt,
  buildThreadSearchRankPrompt,
  buildTranscriptTranslationPrompt,
} from "./textGenerationPrompts.ts";
import { buildThreadMetadataPrompt } from "./threadMetadataPrompt.ts";

const AGENT_APP_INVESTIGATION_TIMEOUT_MS = 15 * 60_000;
const AGENT_APP_RESPONSE_TIMEOUT = "15 minutes";

export type BetterT3AgentAppOptions = Pick<
  AgentAppGenerationInput,
  "imagePaths" | "webSearch" | "exactModel"
> & {
  /** The prompt does not ask for JSON; the whole reply is the answer. */
  readonly plainReply?: true;
};
const AGENT_APP_PROMPT_PREFIX =
  "Return the entire answer as the text field. Preserve the requested format inside that string, including any JSON. Do not wrap JSON in Markdown.\n\n";
export const AgentAppOutput = Schema.Struct({ text: Schema.String });
const encodeAgentAppOutput = Schema.encodeSync(Schema.fromJsonString(AgentAppOutput));

/** A plain reply in the shape its output schema expects; undefined for a reply that is JSON. */
export const betterT3PlainReply = (
  request: { readonly agentApp?: BetterT3AgentAppOptions | undefined },
  reply: string,
) => (request.agentApp?.plainReply ? encodeAgentAppOutput({ text: reply }) : undefined);

export const agentAppRunner =
  (run: Runner): NonNullable<ProviderTextGeneration["runAgentApp"]> =>
  (input) =>
    run({
      operation: "runAgentApp",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      prompt: AGENT_APP_PROMPT_PREFIX + input.prompt,
      outputSchema: AgentAppOutput,
      investigate: { timeoutMs: AGENT_APP_INVESTIGATION_TIMEOUT_MS, projectCwd: input.cwd },
      agentApp: {
        imagePaths: input.imagePaths,
        webSearch: input.webSearch,
        exactModel: input.exactModel,
      },
    }).pipe(Effect.map((result) => result.text));

/** One app job's request to a runner that answers in plain text. */
export interface AgentAppTextRequest {
  readonly operation: "runAgentApp";
  readonly cwd: string;
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  /** Replaces the runner's usual, shorter limit on the answer. */
  readonly responseTimeout: `${number} ${Duration.Unit}`;
}

/**
 * App jobs for a runner that sends one request without tools: their prompts can come from an
 * imported app, so only opt in a runner that can never reach a shell, files or MCP servers. Web
 * search is left out, the model is the one selected, and pictures fail so callers set them aside.
 * `answer` returns the model's reply as it is; app prompts often ask for JSON, so no wrapper.
 */
export const plainAgentAppRunner =
  (
    answer: (request: AgentAppTextRequest) => Effect.Effect<string, TextGenerationError>,
  ): NonNullable<ProviderTextGeneration["runAgentApp"]> =>
  (input) =>
    input.imagePaths !== undefined && input.imagePaths.length > 0
      ? Effect.fail(
          new TextGenerationError({
            operation: "runAgentApp",
            detail: "This provider cannot look at pictures in app jobs.",
            reason: "images-unsupported",
          }),
        )
      : answer({
          operation: "runAgentApp",
          cwd: input.cwd,
          modelSelection: input.modelSelection,
          prompt: input.prompt,
          responseTimeout: AGENT_APP_RESPONSE_TIMEOUT,
        }).pipe(
          Effect.map((text) => text.trim()),
          Effect.filterOrFail(
            (text) => text.length > 0,
            () =>
              new TextGenerationError({
                operation: "runAgentApp",
                detail: "The model returned no answer.",
              }),
          ),
        );

/** For a runner whose provider enforces the output schema, so the answer arrives wrapped. */
export const schemaAgentAppAnswer =
  (
    run: (
      request: Request<typeof AgentAppOutput>,
    ) => Effect.Effect<typeof AgentAppOutput.Type, TextGenerationError>,
  ) =>
  (request: AgentAppTextRequest) =>
    run({
      ...request,
      prompt: `Answer with one JSON object of the form {"text": "<the entire answer>"}. Put the whole answer into that string in the format the request below asks for, including any JSON, escaped as a JSON string. Do not wrap it in Markdown.\n\n${request.prompt}`,
      outputSchema: AgentAppOutput,
    }).pipe(Effect.map((result) => result.text));

const THREAD_SEARCH_RESPONSE_TIMEOUT = "60 seconds";

/** Runs one JSON request; providers that answer through their own client pass theirs. */
export type ThreadSearchJsonRunner = <S extends Schema.Top>(request: {
  readonly operation: "planThreadSearch" | "rankThreadSearch";
  readonly cwd: string;
  readonly prompt: string;
  readonly outputSchema: S;
  readonly modelSelection: ModelSelection;
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
}) => Effect.Effect<S["Type"], TextGenerationError, S["DecodingServices"]>;

export function threadSearchOperations(name: string, run: ThreadSearchJsonRunner) {
  const planThreadSearch: NonNullable<ProviderTextGeneration["planThreadSearch"]> = Effect.fn(
    `${name}.planThreadSearch`,
  )(function* (input) {
    return yield* run({
      operation: "planThreadSearch",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: THREAD_SEARCH_RESPONSE_TIMEOUT,
      ...buildThreadSearchPlanPrompt(input),
    });
  });
  const rankThreadSearch: NonNullable<ProviderTextGeneration["rankThreadSearch"]> = Effect.fn(
    `${name}.rankThreadSearch`,
  )(function* (input) {
    return yield* run({
      operation: "rankThreadSearch",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      responseTimeout: THREAD_SEARCH_RESPONSE_TIMEOUT,
      ...buildThreadSearchRankPrompt(input),
    });
  });
  return { planThreadSearch, rankThreadSearch };
}

/** These runners can confine a run to one app: no shell, no files and no MCP servers. */
const AGENT_APP_RUNNERS: ReadonlySet<string> = new Set([
  "CodexTextGeneration",
  "ClaudeTextGeneration",
]);

/** The fork's operations for a provider that answers through one JSON runner. */
export function betterT3TextOperations(name: string, run: Runner) {
  const summarizeContext = makeContextSummarizer((input) =>
    run({ ...input, operation: "summarizeContext" }),
  );
  const decideAutoReasoning: NonNullable<ProviderTextGeneration["decideAutoReasoning"]> = Effect.fn(
    `${name}.decideAutoReasoning`,
  )(function* (input) {
    const decision = yield* run({
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      operation: "decideAutoReasoning",
      ...buildAutoReasoningPrompt(input),
    });
    return yield* validateAutoReasoningDecision(input.allowedEfforts, decision);
  });
  const generateThreadMetadata: NonNullable<ProviderTextGeneration["generateThreadMetadata"]> =
    Effect.fn(`${name}.generateThreadMetadata`)(function* (input) {
      const { attachments: _attachments, ...request } = input;
      const result = yield* run({
        ...request,
        operation: "generateThreadMetadata",
        ...buildThreadMetadataPrompt(input),
      });
      return {
        title: sanitizeThreadTitle(result.title),
        branch: sanitizeFeatureBranchName(result.branch),
      };
    });
  const translateTranscriptToEnglish: NonNullable<
    ProviderTextGeneration["translateTranscriptToEnglish"]
  > = Effect.fn(`${name}.translateTranscriptToEnglish`)(function* (input) {
    const result = yield* run({
      ...input,
      operation: "translateTranscriptToEnglish",
      ...buildTranscriptTranslationPrompt(input),
    });
    return { text: result.text.trim() };
  });
  const improvePrompt: NonNullable<ProviderTextGeneration["improvePrompt"]> = Effect.fn(
    `${name}.improvePrompt`,
  )(function* (input) {
    const result = yield* run({
      ...input,
      operation: "improvePrompt",
      ...buildPromptImprovementPrompt(input),
    });
    return { text: result.text.trim() };
  });
  const reviewPlanParallelism: NonNullable<ProviderTextGeneration["reviewPlanParallelism"]> =
    Effect.fn(`${name}.reviewPlanParallelism`)(function* (input) {
      return yield* run({
        ...input,
        operation: "reviewPlanParallelism",
        ...buildPlanParallelismReviewPrompt(input),
      });
    });
  const planFetchExploration: NonNullable<ProviderTextGeneration["planFetchExploration"]> =
    Effect.fn(`${name}.planFetchExploration`)(function* (input) {
      return yield* run({
        ...input,
        operation: "planFetchExploration",
        ...buildFetchExplorationPrompt(input),
      });
    });
  return {
    ...threadSearchOperations(name, run),
    ...(AGENT_APP_RUNNERS.has(name) ? { runAgentApp: agentAppRunner(run) } : {}),
    summarizeContext,
    decideAutoReasoning,
    generateThreadMetadata,
    translateTranscriptToEnglish,
    improvePrompt,
    reviewPlanParallelism,
    planFetchExploration,
  } satisfies Partial<ProviderTextGeneration>;
}
