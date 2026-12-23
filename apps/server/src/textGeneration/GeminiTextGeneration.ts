import { makeContextSummarizer } from "./ContextSummaryGeneration.ts";
import { type GeminiSettings, type ModelSelection, TextGenerationError } from "@t3tools/contracts";
import { sanitizeBranchFragment, sanitizeFeatureBranchName } from "@t3tools/shared/git";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  makeGeminiClient,
  resolveGeminiApiKey,
  type GeminiClientFactory,
} from "../provider/GeminiClient.ts";
import { makePromptedDecisionProviderFromStructuredOutput } from "../decisionGeneration/PromptedDecisionGeneration.ts";
import { resolveGeminiThinkingConfig } from "../provider/GeminiProvider.ts";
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
  schemaAgentAppAnswer,
  threadSearchOperations,
  TranscriptionPostProcessingOutput,
} from "@t3tools/provider-core/server/textGenerationOperations";
import * as TextGeneration from "./TextGeneration.ts";
import {
  sanitizeCommitSubject,
  sanitizePrTitle,
  sanitizeThreadTitle,
  toJsonSchemaObject,
} from "@t3tools/provider-core/server/textGenerationUtils";

const GEMINI_TEXT_GENERATION_TIMEOUT_MS = 180_000;
const isTextGenerationError = Schema.is(TextGenerationError);

function failureDetail(cause: unknown): string {
  return cause instanceof Error && cause.message.trim()
    ? cause.message.trim()
    : "Gemini API request failed.";
}

export const makeGeminiTextGeneration = Effect.fn("makeGeminiTextGeneration")((
  settings: GeminiSettings,
  environment: NodeJS.ProcessEnv = process.env,
  clientFactory: GeminiClientFactory = makeGeminiClient,
) => {
  const runGeminiJson = Effect.fn("GeminiTextGeneration.runGeminiJson")(
    function* <S extends Schema.Top>({
      operation,
      prompt,
      outputSchemaJson,
      modelSelection,
      timeout,
    }: {
      operation:
        | "decisionGeneration"
        | "decideAutoReasoning"
        | "generateCommitMessage"
        | "generatePrContent"
        | "generateBranchName"
        | "generateThreadMetadata"
        | "generateTranscriptionPostProcessing"
        | "generateThreadTitle"
        | "translateTranscriptToEnglish"
        | "improvePrompt"
        | "reviewPlanParallelism"
        | "summarizeContext"
        | "planFetchExploration"
        | "planThreadSearch"
        | "rankThreadSearch"
        | "runAgentApp";
      cwd: string;
      prompt: string;
      outputSchemaJson: S;
      modelSelection: ModelSelection;
      /** Replaces the usual limit, for app jobs. */
      timeout?: `${number} ${Duration.Unit}` | undefined;
    }): Effect.fn.Return<S["Type"], TextGenerationError, S["DecodingServices"]> {
      if (!settings.enabled) {
        return yield* new TextGenerationError({
          operation,
          detail: "Gemini is disabled in this provider instance.",
        });
      }
      const credential = resolveGeminiApiKey(environment);
      if (!credential) {
        return yield* new TextGenerationError({
          operation,
          detail: "Set GOOGLE_API_KEY or GEMINI_API_KEY in this provider instance's environment.",
        });
      }
      const client = clientFactory(credential.apiKey);
      const reasoningEffort =
        getModelSelectionStringOptionValue(modelSelection, "reasoningEffort") ??
        getModelSelectionStringOptionValue(modelSelection, "effort");
      const thinkingConfig = resolveGeminiThinkingConfig(reasoningEffort, modelSelection.model);
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          client.models.generateContent({
            model: modelSelection.model,
            contents: prompt,
            config: {
              abortSignal: signal,
              responseMimeType: "application/json",
              responseJsonSchema: toJsonSchemaObject(outputSchemaJson),
              temperature: 0.2,
              ...(thinkingConfig ? { thinkingConfig } : {}),
            },
          }),
        catch: (cause) =>
          new TextGenerationError({
            operation,
            detail: failureDetail(cause),
            cause,
          }),
      }).pipe(
        Effect.timeoutOption(timeout ?? GEMINI_TEXT_GENERATION_TIMEOUT_MS),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(
                new TextGenerationError({ operation, detail: "Gemini API request timed out." }),
              ),
            onSome: Effect.succeed,
          }),
        ),
      );
      const text = response.text?.trim();
      if (!text) {
        return yield* new TextGenerationError({
          operation,
          detail: "Gemini returned empty structured output.",
        });
      }
      return yield* Schema.decodeEffect(Schema.fromJsonString(outputSchemaJson))(
        extractJsonObject(text),
      ).pipe(
        Effect.catchTags({
          SchemaError: (cause) =>
            Effect.fail(
              new TextGenerationError({
                operation,
                detail: "Gemini returned invalid structured output.",
                cause,
              }),
            ),
        }),
      );
    },
    (effect, { operation }) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isTextGenerationError(cause)
            ? cause
            : new TextGenerationError({
                operation,
                detail: "Gemini text generation failed.",
                cause,
              }),
        ),
      ),
  );

  const decideAutoReasoning: TextGeneration.TextGeneration["Service"]["decideAutoReasoning"] =
    Effect.fn("GeminiTextGeneration.decideAutoReasoning")(function* (input) {
      const { prompt, outputSchema } = buildAutoReasoningPrompt(input);
      const generated = yield* runGeminiJson({
        operation: "decideAutoReasoning",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return yield* validateAutoReasoningDecision(input.allowedEfforts, generated);
    });

  const decisionGeneration = makePromptedDecisionProviderFromStructuredOutput((input) =>
    runGeminiJson({
      operation: "decisionGeneration",
      cwd: input.cwd,
      prompt: input.prompt,
      outputSchemaJson: input.outputSchema,
      modelSelection: input.modelSelection,
    }),
  );

  const generateCommitMessage: TextGeneration.TextGeneration["Service"]["generateCommitMessage"] =
    Effect.fn("GeminiTextGeneration.generateCommitMessage")(function* (input) {
      const { prompt, outputSchema } = buildCommitMessagePrompt({
        branch: input.branch,
        stagedSummary: input.stagedSummary,
        stagedPatch: input.stagedPatch,
        includeBranch: input.includeBranch === true,
        policy: input.policy,
      });
      const generated = yield* runGeminiJson({
        operation: "generateCommitMessage",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return {
        subject: sanitizeCommitSubject(generated.subject),
        body: generated.body.trim(),
        ...("branch" in generated && typeof generated.branch === "string"
          ? { branch: sanitizeFeatureBranchName(generated.branch) }
          : {}),
      };
    });

  const generatePrContent: TextGeneration.TextGeneration["Service"]["generatePrContent"] =
    Effect.fn("GeminiTextGeneration.generatePrContent")(function* (input) {
      const { prompt, outputSchema } = buildPrContentPrompt({
        baseBranch: input.baseBranch,
        headBranch: input.headBranch,
        commitSummary: input.commitSummary,
        diffSummary: input.diffSummary,
        diffPatch: input.diffPatch,
        policy: input.policy,
        changeRequestTemplate: input.changeRequestTemplate,
      });
      const generated = yield* runGeminiJson({
        operation: "generatePrContent",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return { title: sanitizePrTitle(generated.title), body: generated.body.trim() };
    });

  const generateBranchName: TextGeneration.TextGeneration["Service"]["generateBranchName"] =
    Effect.fn("GeminiTextGeneration.generateBranchName")(function* (input) {
      const { prompt, outputSchema } = buildBranchNamePrompt({
        message: input.message,
        attachments: input.attachments,
      });
      const generated = yield* runGeminiJson({
        operation: "generateBranchName",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return { branch: sanitizeBranchFragment(generated.branch) };
    });

  const generateThreadTitle: TextGeneration.TextGeneration["Service"]["generateThreadTitle"] =
    Effect.fn("GeminiTextGeneration.generateThreadTitle")(function* (input) {
      const { prompt, outputSchema } = buildThreadTitlePrompt({
        message: input.message,
        previousTitle: input.previousTitle,
        linkedContext: input.linkedContext,
        attachments: input.attachments,
      });
      const generated = yield* runGeminiJson({
        operation: "generateThreadTitle",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return {
        title: sanitizeThreadTitle(generated.title),
        ...(generated.needsRefinement ? { needsRefinement: true } : {}),
      };
    });

  const generateThreadMetadata: TextGeneration.TextGeneration["Service"]["generateThreadMetadata"] =
    Effect.fn("GeminiTextGeneration.generateThreadMetadata")(function* (input) {
      const { prompt, outputSchema } = buildThreadMetadataPrompt(input);
      const generated = yield* runGeminiJson({
        operation: "generateThreadMetadata",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return {
        title: sanitizeThreadTitle(generated.title),
        branch: sanitizeBranchFragment(generated.branch),
      };
    });

  const translateTranscriptToEnglish: TextGeneration.TextGeneration["Service"]["translateTranscriptToEnglish"] =
    Effect.fn("GeminiTextGeneration.translateTranscriptToEnglish")(function* (input) {
      const { prompt, outputSchema } = buildTranscriptTranslationPrompt({ text: input.text });
      const generated = yield* runGeminiJson({
        operation: "translateTranscriptToEnglish",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return { text: generated.text.trim() };
    });

  const improvePrompt: TextGeneration.TextGeneration["Service"]["improvePrompt"] = Effect.fn(
    "GeminiTextGeneration.improvePrompt",
  )(function* (input) {
    const { prompt, outputSchema } = buildPromptImprovementPrompt(input);
    const generated = yield* runGeminiJson({
      operation: "improvePrompt",
      cwd: input.cwd,
      prompt,
      outputSchemaJson: outputSchema,
      modelSelection: input.modelSelection,
    });
    return { text: generated.text.trim() };
  });

  const reviewPlanParallelism: TextGeneration.TextGeneration["Service"]["reviewPlanParallelism"] =
    Effect.fn("GeminiTextGeneration.reviewPlanParallelism")(function* (input) {
      const { prompt, outputSchema } = buildPlanParallelismReviewPrompt(input);
      const generated = yield* runGeminiJson({
        operation: "reviewPlanParallelism",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
      return { recommendedSubagents: generated.recommendedSubagents };
    });

  const planFetchExploration: TextGeneration.TextGeneration["Service"]["planFetchExploration"] =
    Effect.fn("GeminiTextGeneration.planFetchExploration")(function* (input) {
      const { prompt, outputSchema } = buildFetchExplorationPrompt(input);
      return yield* runGeminiJson({
        operation: "planFetchExploration",
        cwd: input.cwd,
        prompt,
        outputSchemaJson: outputSchema,
        modelSelection: input.modelSelection,
      });
    });

  return Effect.succeed({
    ...threadSearchOperations("GeminiTextGeneration", (request) =>
      runGeminiJson({ ...request, outputSchemaJson: request.outputSchema }),
    ),
    // One generateContent request without tools; responseJsonSchema enforces the wrapper.
    runAgentApp: plainAgentAppRunner(
      schemaAgentAppAnswer((request) =>
        runGeminiJson({
          operation: "runAgentApp",
          cwd: request.cwd,
          prompt: request.prompt,
          outputSchemaJson: request.outputSchema,
          modelSelection: request.modelSelection,
          timeout: request.responseTimeout,
        }),
      ),
    ),
    decisionGeneration,
    generateTranscriptionPostProcessing: Effect.fn(
      "GeminiTextGeneration.generateTranscriptionPostProcessing",
    )((input) =>
      runGeminiJson({
        operation: "generateTranscriptionPostProcessing",
        cwd: input.cwd,
        prompt: input.prompt,
        outputSchemaJson: TranscriptionPostProcessingOutput,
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
      runGeminiJson({
        ...input,
        operation: "summarizeContext",
        outputSchemaJson: input.outputSchema,
      }),
    ),
    decideAutoReasoning,
    generateCommitMessage,
    generatePrContent,
    generateBranchName,
    generateThreadMetadata,
    generateThreadTitle,
    translateTranscriptToEnglish,
    improvePrompt,
    reviewPlanParallelism,
    planFetchExploration,
  } satisfies TextGeneration.TextGeneration["Service"]);
});
