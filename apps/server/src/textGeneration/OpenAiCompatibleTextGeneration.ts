import { makeContextSummarizer } from "./ContextSummaryGeneration.ts";
import {
  type ModelSelection,
  type OpenAiCompatibleSettings,
  TextGenerationError,
} from "@t3tools/contracts";
import { sanitizeBranchFragment, sanitizeFeatureBranchName } from "@t3tools/shared/git";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  resolveOpenAiCompatibleModel,
  type OpenAiCompatibleAdapterOptions,
} from "../provider/openaiCompatible/OpenAiCompatibleAdapter.ts";
import { OPENAI_COMPATIBLE_PROFILES } from "../provider/openaiCompatible/OpenAiCompatibleProfile.ts";
import { completeOpenAiCompatibleText } from "../provider/openaiCompatible/OpenAiCompatibleTransport.ts";
import { makePromptedDecisionProviderFromStructuredOutput } from "../decisionGeneration/PromptedDecisionGeneration.ts";
import { buildAutoReasoningPrompt, validateAutoReasoningDecision } from "./AutoReasoning.ts";
import { buildThreadMetadataPrompt } from "@t3tools/provider-core/betterT3/threadMetadataPrompt";
import {
  buildBranchNamePrompt,
  buildCommitMessagePrompt,
  buildFetchExplorationPrompt,
  buildPlanParallelismReviewPrompt,
  buildPromptImprovementPrompt,
  buildPrContentPrompt,
  buildThreadTitlePrompt,
  buildTranscriptTranslationPrompt,
} from "@t3tools/provider-core/server/textGenerationPrompts";
import {
  plainAgentAppRunner,
  threadSearchOperations,
  TranscriptionPostProcessingOutput,
} from "@t3tools/provider-core/server/textGenerationOperations";
import * as TextGeneration from "./TextGeneration.ts";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
  sanitizeThreadTitle,
} from "@t3tools/provider-core/server/textGenerationUtils";

const TEXT_GENERATION_TIMEOUT_MS = 180_000;

type TextGenerationOperation = keyof TextGeneration.TextGeneration["Service"];

export function makeOpenAiCompatibleTextGeneration(
  settings: OpenAiCompatibleSettings,
  options: Pick<OpenAiCompatibleAdapterOptions, "driverKind" | "instanceId" | "transport">,
): TextGeneration.TextGeneration["Service"] {
  const name = OPENAI_COMPATIBLE_PROFILES[options.driverKind].displayName;
  const completeText = Effect.fn("OpenAiCompatibleTextGeneration.completeText")(function* (input: {
    readonly operation: TextGenerationOperation;
    readonly instructions: string;
    readonly prompt: string;
    readonly modelSelection: ModelSelection;
    readonly timeout?: `${number} ${Duration.Unit}` | undefined;
  }) {
    const resolution = resolveOpenAiCompatibleModel(
      settings,
      input.modelSelection.instanceId === options.instanceId
        ? input.modelSelection.model
        : undefined,
    );
    if (!resolution.ok) {
      return yield* new TextGenerationError({
        operation: input.operation,
        detail: resolution.issue,
      });
    }
    const completion = yield* completeOpenAiCompatibleText(options.transport, {
      model: resolution.model,
      instructions: input.instructions,
      history: [{ type: "user", content: input.prompt }],
      tools: [],
    }).pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation: input.operation,
            detail: `${name} text generation request failed: ${cause.message}`,
          }),
      ),
      Effect.timeoutOption(input.timeout ?? TEXT_GENERATION_TIMEOUT_MS),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new TextGenerationError({
                operation: input.operation,
                detail: `${name} text generation request timed out.`,
              }),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );
    return completion.text;
  });

  const runJson = Effect.fn("OpenAiCompatibleTextGeneration.runJson")(function* <
    S extends Schema.Top,
  >(input: {
    readonly operation: TextGenerationOperation;
    readonly prompt: string;
    readonly outputSchema: S;
    readonly modelSelection: ModelSelection;
  }): Effect.fn.Return<S["Type"], TextGenerationError, S["DecodingServices"]> {
    // Generic endpoints do not reliably advertise structured-output support; validate JSON locally.
    const text = yield* completeText({
      ...input,
      instructions:
        "Return exactly one JSON object matching the requested shape. Do not use markdown fences or explanatory text.",
    });
    if (!text.trim()) {
      return yield* new TextGenerationError({
        operation: input.operation,
        detail: `${name} returned no completed structured output.`,
      });
    }
    // oxlint-disable-next-line t3code/no-inline-schema-compile -- Each operation supplies a distinct output schema.
    return yield* Schema.decodeEffect(Schema.fromJsonString(input.outputSchema))(
      extractJsonObject(text),
    ).pipe(
      Effect.mapError(
        () =>
          new TextGenerationError({
            operation: input.operation,
            detail: `${name} returned invalid structured output.`,
          }),
      ),
    );
  });

  return {
    ...threadSearchOperations("OpenAiCompatibleTextGeneration", runJson),
    // One chat completion; completeOpenAiCompatibleText sends no tools and refuses tool calls.
    runAgentApp: plainAgentAppRunner((request) =>
      completeText({
        operation: "runAgentApp",
        instructions: "Answer exactly in the format the request asks for.",
        prompt: request.prompt,
        modelSelection: request.modelSelection,
        timeout: request.responseTimeout,
      }),
    ),
    generateTranscriptionPostProcessing: Effect.fn(
      "OpenAiCompatibleTextGeneration.generateTranscriptionPostProcessing",
    )((input) =>
      runJson({
        operation: "generateTranscriptionPostProcessing",
        prompt: input.prompt,
        outputSchema: TranscriptionPostProcessingOutput,
        modelSelection: input.modelSelection,
      }),
    ),
    generateReviewGuide: () =>
      Effect.fail(
        new TextGenerationError({
          operation: "generateReviewGuide",
          detail: "This provider does not support repository review guides.",
        }),
      ),
    summarizeContext: makeContextSummarizer((input) =>
      runJson({
        ...input,
        operation: "summarizeContext",
      }),
    ),
    decisionGeneration: makePromptedDecisionProviderFromStructuredOutput((input) =>
      runJson({
        operation: "decisionGeneration",
        prompt: input.prompt,
        outputSchema: input.outputSchema,
        modelSelection: input.modelSelection,
      }),
    ),
    decideAutoReasoning: Effect.fn("OpenAiCompatibleTextGeneration.decideAutoReasoning")(
      function* (input) {
        const { prompt, outputSchema } = buildAutoReasoningPrompt(input);
        const generated = yield* runJson({
          operation: "decideAutoReasoning",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return yield* validateAutoReasoningDecision(input.allowedEfforts, generated);
      },
    ),
    generateCommitMessage: Effect.fn("OpenAiCompatibleTextGeneration.generateCommitMessage")(
      function* (input) {
        const { prompt, outputSchema } = buildCommitMessagePrompt({
          branch: input.branch,
          stagedSummary: input.stagedSummary,
          stagedPatch: input.stagedPatch,
          includeBranch: input.includeBranch === true,
          policy: input.policy,
        });
        const generated = yield* runJson({
          operation: "generateCommitMessage",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return {
          subject: sanitizeCommitSubject(generated.subject),
          body: generated.body.trim(),
          ...("branch" in generated && typeof generated.branch === "string"
            ? { branch: sanitizeFeatureBranchName(generated.branch) }
            : {}),
        };
      },
    ),
    generatePrContent: Effect.fn("OpenAiCompatibleTextGeneration.generatePrContent")(
      function* (input) {
        const { prompt, outputSchema } = buildPrContentPrompt(input);
        const generated = yield* runJson({
          operation: "generatePrContent",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return { title: sanitizePrTitle(generated.title), body: generated.body.trim() };
      },
    ),
    generateBranchName: Effect.fn("OpenAiCompatibleTextGeneration.generateBranchName")(
      function* (input) {
        const { prompt, outputSchema } = buildBranchNamePrompt(input);
        const generated = yield* runJson({
          operation: "generateBranchName",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return { branch: sanitizeBranchFragment(generated.branch) };
      },
    ),
    generateThreadTitle: Effect.fn("OpenAiCompatibleTextGeneration.generateThreadTitle")(
      function* (input) {
        const { prompt, outputSchema } = buildThreadTitlePrompt(input);
        const generated = yield* runJson({
          operation: "generateThreadTitle",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return {
          title: sanitizeThreadTitle(generated.title),
          ...(generated.needsRefinement ? { needsRefinement: true } : {}),
        };
      },
    ),
    generateThreadMetadata: Effect.fn("OpenAiCompatibleTextGeneration.generateThreadMetadata")(
      function* (input) {
        const { prompt, outputSchema } = buildThreadMetadataPrompt(input);
        const generated = yield* runJson({
          operation: "generateThreadMetadata",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return {
          title: sanitizeThreadTitle(generated.title),
          branch: sanitizeBranchFragment(generated.branch),
        };
      },
    ),
    translateTranscriptToEnglish: Effect.fn(
      "OpenAiCompatibleTextGeneration.translateTranscriptToEnglish",
    )(function* (input) {
      const { prompt, outputSchema } = buildTranscriptTranslationPrompt({ text: input.text });
      const generated = yield* runJson({
        operation: "translateTranscriptToEnglish",
        prompt,
        outputSchema,
        modelSelection: input.modelSelection,
      });
      return { text: generated.text.trim() };
    }),
    improvePrompt: Effect.fn("OpenAiCompatibleTextGeneration.improvePrompt")(function* (input) {
      const { prompt, outputSchema } = buildPromptImprovementPrompt(input);
      const generated = yield* runJson({
        operation: "improvePrompt",
        prompt,
        outputSchema,
        modelSelection: input.modelSelection,
      });
      return { text: generated.text.trim() };
    }),
    reviewPlanParallelism: Effect.fn("OpenAiCompatibleTextGeneration.reviewPlanParallelism")(
      function* (input) {
        const { prompt, outputSchema } = buildPlanParallelismReviewPrompt(input);
        const generated = yield* runJson({
          operation: "reviewPlanParallelism",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
        return { recommendedSubagents: generated.recommendedSubagents };
      },
    ),
    planFetchExploration: Effect.fn("OpenAiCompatibleTextGeneration.planFetchExploration")(
      function* (input) {
        const { prompt, outputSchema } = buildFetchExplorationPrompt(input);
        return yield* runJson({
          operation: "planFetchExploration",
          prompt,
          outputSchema,
          modelSelection: input.modelSelection,
        });
      },
    ),
  } satisfies TextGeneration.TextGeneration["Service"];
}
