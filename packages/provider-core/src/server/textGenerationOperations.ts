import { makeContextSummarizer } from "./contextSummaryGeneration.ts";
import { buildAutoReasoningPrompt, validateAutoReasoningDecision } from "./autoReasoning.ts";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type ChatAttachment, type ModelSelection, TextGenerationError } from "@t3tools/contracts";
import { formatGeneratedBranchName, sanitizeFeatureBranchName } from "@t3tools/shared/git";
import { extractJsonObject } from "@t3tools/shared/schemaJson";

import type { AgentAppGenerationInput, ProviderTextGeneration } from "./textGeneration.ts";
import {
  buildBranchNamePrompt,
  buildCommitMessagePrompt,
  buildPrContentPrompt,
  buildReviewGuidePrompt,
  buildThreadTitlePrompt,
  buildThreadMetadataPrompt,
  buildTranscriptTranslationPrompt,
  buildPromptImprovementPrompt,
  buildPlanParallelismReviewPrompt,
  buildFetchExplorationPrompt,
  buildThreadSearchPlanPrompt,
  buildThreadSearchRankPrompt,
} from "./textGenerationPrompts.ts";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
  sanitizeThreadTitle,
} from "./textGenerationUtils.ts";

export const TranscriptionPostProcessingOutput = Schema.Struct({ transcription: Schema.String });

export type Operation = Exclude<keyof ProviderTextGeneration, "decisionGeneration">;

export interface Request<S extends Schema.Top> {
  readonly operation: Operation;
  readonly cwd: string;
  readonly prompt: string;
  /** Select only after resolving and supplying image inputs to the provider. */
  readonly promptWithImages?: string | undefined;
  readonly outputSchema: S;
  readonly modelSelection: ModelSelection;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  /** App jobs only; see AgentAppGenerationInput. */
  readonly agentApp?:
    | Pick<AgentAppGenerationInput, "imagePaths" | "webSearch" | "exactModel">
    | undefined;
  /** Bounds the model's answer; a runner that times it itself excludes its provider's startup. */
  readonly responseTimeout?: `${number} ${Duration.Unit}` | undefined;
  /** Investigate cwd with read-only tools across turns; fail if the runner cannot guarantee read-only access. */
  readonly investigate?:
    | {
        readonly timeoutMs: number;
        /** cwd holds the content under review; paths the user configured resolve here instead. */
        readonly projectCwd: string;
      }
    | undefined;
}

const INVESTIGATION_TIMEOUT_MS = 15 * 60_000;
const AGENT_APP_RESPONSE_TIMEOUT = "15 minutes";

export const investigationUnsupported = (operation: Operation, provider: string) =>
  new TextGenerationError({
    operation,
    detail: `${provider} cannot investigate a checkout read-only. Choose another review guide model, or source control writer model when none is set.`,
  });

export type Runner = <S extends Schema.Top>(
  request: Request<S>,
) => Effect.Effect<S["Type"], TextGenerationError, S["DecodingServices"]>;

const AGENT_APP_PROMPT_PREFIX =
  "Return the entire answer as the text field. Preserve the requested format inside that string, including any JSON. Do not wrap JSON in Markdown.\n\n";
const AgentAppOutput = Schema.Struct({ text: Schema.String });

export const agentAppRunner =
  (run: Runner): NonNullable<ProviderTextGeneration["runAgentApp"]> =>
  (input) =>
    run({
      operation: "runAgentApp",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      prompt: AGENT_APP_PROMPT_PREFIX + input.prompt,
      outputSchema: AgentAppOutput,
      investigate: { timeoutMs: INVESTIGATION_TIMEOUT_MS, projectCwd: input.cwd },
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

export const withoutInvestigation =
  (provider: string, run: Runner): Runner =>
  (request) =>
    request.investigate
      ? Effect.fail(investigationUnsupported(request.operation, provider))
      : run(request);

export const timeoutResponse =
  (request: Pick<Request<Schema.Top>, "operation" | "responseTimeout">) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | TextGenerationError, R> => {
    const duration = request.responseTimeout;
    return duration === undefined
      ? effect
      : effect.pipe(
          Effect.timeoutOrElse({
            duration,
            orElse: () =>
              Effect.fail(
                new TextGenerationError({
                  operation: request.operation,
                  detail: `Timed out after ${duration}.`,
                }),
              ),
          }),
        );
  };

export const decodeJsonReply = <S extends Schema.Top>(
  request: Pick<Request<S>, "operation" | "outputSchema">,
  provider: string,
  text: string,
) => {
  const decodeOutput = Schema.decodeEffect(Schema.fromJsonString(request.outputSchema));
  return decodeOutput(extractJsonObject(text)).pipe(
    Effect.mapError(
      (cause) =>
        new TextGenerationError({
          operation: request.operation,
          detail: `${provider} returned invalid structured output.`,
          cause,
        }),
    ),
  );
};

export const generatedThreadTitle = (raw: string) => {
  const title = sanitizeThreadTitle(raw);
  // Some models echo the output schema's key instead of a title.
  return title.toLowerCase() === "title"
    ? Effect.fail(
        new TextGenerationError({
          operation: "generateThreadTitle",
          detail: 'The model returned the placeholder title "title".',
        }),
      )
    : Effect.succeed(title);
};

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

export function fromRunner(
  name: string,
  runner: Runner,
  options?: { readonly timesResponse?: boolean },
) {
  const run: Runner = options?.timesResponse
    ? runner
    : (request) => runner(request).pipe(timeoutResponse(request));

  const generateCommitMessage: ProviderTextGeneration["generateCommitMessage"] = Effect.fn(
    `${name}.generateCommitMessage`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateCommitMessage",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      ...buildCommitMessagePrompt({
        branch: input.branch,
        stagedSummary: input.stagedSummary,
        stagedPatch: input.stagedPatch,
        includeBranch: input.includeBranch === true,
        policy: input.policy,
      }),
    });
    return {
      subject: sanitizeCommitSubject(generated.subject),
      body: generated.body.trim(),
      ...("branch" in generated && typeof generated.branch === "string"
        ? { branch: sanitizeFeatureBranchName(generated.branch) }
        : {}),
    };
  });

  const generatePrContent: ProviderTextGeneration["generatePrContent"] = Effect.fn(
    `${name}.generatePrContent`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generatePrContent",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      ...buildPrContentPrompt({
        baseBranch: input.baseBranch,
        headBranch: input.headBranch,
        commitSummary: input.commitSummary,
        diffSummary: input.diffSummary,
        diffPatch: input.diffPatch,
        policy: input.policy,
        changeRequestTemplate: input.changeRequestTemplate,
        threadContext: input.threadContext,
        producedBy: input.producedBy,
      }),
    });
    return { title: sanitizePrTitle(generated.title), body: generated.body.trim() };
  });

  const generateBranchName: ProviderTextGeneration["generateBranchName"] = Effect.fn(
    `${name}.generateBranchName`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateBranchName",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      attachments: input.attachments,
      responseTimeout: input.responseTimeout,
      promptWithImages: input.attachments?.some((attachment) => attachment.type === "image")
        ? buildBranchNamePrompt({ ...input, imageInputs: true }).prompt
        : undefined,
      ...buildBranchNamePrompt({
        message: input.message,
        attachments: input.attachments,
        naming: input.naming,
      }),
    });
    return { branch: formatGeneratedBranchName(generated.branch, input.naming) };
  });

  const generateThreadTitle: ProviderTextGeneration["generateThreadTitle"] = Effect.fn(
    `${name}.generateThreadTitle`,
  )(function* (input) {
    const generated = yield* run({
      operation: "generateThreadTitle",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      attachments: input.attachments,
      promptWithImages: input.attachments?.some((attachment) => attachment.type === "image")
        ? buildThreadTitlePrompt({ ...input, imageInputs: true }).prompt
        : undefined,
      ...buildThreadTitlePrompt({
        message: input.message,
        projectTitle: input.projectTitle,
        previousTitle: input.previousTitle,
        forkSource: input.forkSource,
        linkedContext: input.linkedContext,
        attachments: input.attachments,
        instructions: input.instructions,
      }),
    });
    return {
      title: yield* generatedThreadTitle(generated.title),
      ...(generated.needsRefinement ? { needsRefinement: true } : {}),
    };
  });

  const generateTranscriptionPostProcessing: ProviderTextGeneration["generateTranscriptionPostProcessing"] =
    Effect.fn(`${name}.generateTranscriptionPostProcessing`)(function* (input) {
      return yield* run({
        operation: "generateTranscriptionPostProcessing",
        cwd: input.cwd,
        prompt: input.prompt,
        outputSchema: TranscriptionPostProcessingOutput,
        modelSelection: input.modelSelection,
      });
    });

  const generateReviewGuide: ProviderTextGeneration["generateReviewGuide"] = Effect.fn(
    `${name}.generateReviewGuide`,
  )(function* (input) {
    return yield* run({
      operation: "generateReviewGuide",
      cwd: input.cwd,
      modelSelection: input.modelSelection,
      investigate: { timeoutMs: INVESTIGATION_TIMEOUT_MS, projectCwd: input.projectCwd },
      ...buildReviewGuidePrompt(input),
    });
  });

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
    summarizeContext,
    decideAutoReasoning,
    generateThreadMetadata,
    translateTranscriptToEnglish,
    improvePrompt,
    reviewPlanParallelism,
    planFetchExploration,
    generateCommitMessage,
    generatePrContent,
    generateBranchName,
    generateThreadTitle,
    generateReviewGuide,
    generateTranscriptionPostProcessing,
  } satisfies ProviderTextGeneration;
}
