import {
  resolveProjectProviderInstanceEnabled,
  TextGenerationError,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import type { BetterT3ProviderTextGeneration } from "@t3tools/provider-core/betterT3/textGeneration";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { usageHardBudgetBlockReason } from "../../provider/usageHardBudget.ts";
import type { ServerSettingsService } from "../../serverSettings.ts";

export type BetterT3TextOperation = Exclude<
  keyof BetterT3ProviderTextGeneration,
  "decisionGeneration"
>;

/** Callers ask for these three first and hide their feature when a server lacks them. */
type OptionalOperation = "runAgentApp" | "planThreadSearch" | "rankThreadSearch";

export type BetterT3TextGeneration = ProviderTextGeneration &
  Required<Pick<ProviderTextGeneration, Exclude<BetterT3TextOperation, OptionalOperation>>>;

type TextOperation = Exclude<keyof ProviderTextGeneration, "decisionGeneration">;

/** Limits on a text job that upstream's fallback rules do not know. */
export const betterT3TextGenerationLimits = (serverSettings: ServerSettingsService["Service"]) => {
  const readSettings = (operation: TextOperation) =>
    serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Could not read text generation settings.",
            cause,
          }),
      ),
    );
  const budgetBlockReason = Effect.fnUntraced(function* (
    operation: TextOperation,
    limits: ServerProviderUsageLimits | undefined,
  ) {
    if (!(yield* readSettings(operation)).usageHardBudgetEnabled) return null;
    return usageHardBudgetBlockReason(limits, DateTime.toEpochMillis(yield* DateTime.now));
  });
  return {
    /** A text generator reports no limits, so a hard budget cannot be verified for it. */
    withinTextGeneratorBudget:
      (operation: TextOperation) =>
      <A>(effect: Effect.Effect<A, TextGenerationError>) =>
        budgetBlockReason(operation, undefined).pipe(
          Effect.flatMap((detail) =>
            detail === null ? effect : new TextGenerationError({ operation, detail }),
          ),
        ),
    requireProviderBudget: Effect.fnUntraced(function* (
      operation: TextOperation,
      provider: ServerProvider | undefined,
    ) {
      const detail = yield* budgetBlockReason(operation, provider?.usageLimits);
      if (detail === null) return;
      return yield* new TextGenerationError({
        operation,
        detail,
        ...(operation === "runAgentApp" ? { reason: "rate-limited" as const } : {}),
      });
    }),
    /** Fetch planning and app jobs run on the chosen model or fail; they never fall back. */
    requireSelectedModel: Effect.fnUntraced(function* (input: {
      readonly operation: TextOperation;
      readonly selection: ModelSelection;
      readonly projectId: ProjectId | null | undefined;
      readonly provider: ServerProvider | undefined;
      readonly unusable: boolean;
    }) {
      const { operation, selection } = input;
      if (operation !== "planFetchExploration" && operation !== "runAgentApp") return;
      const limited = exhaustedUsageWindow(
        input.provider,
        DateTime.toEpochMillis(yield* DateTime.now),
        selection.model,
      );
      if (operation === "planFetchExploration") {
        if (!limited) return;
        return yield* new TextGenerationError({
          operation,
          detail: "The selected Fetch model has reached its usage limit.",
          reason: "rate-limited",
        });
      }
      const settings = yield* readSettings(operation);
      if (
        !input.unusable &&
        !limited &&
        resolveProjectProviderInstanceEnabled(
          settings,
          input.projectId ?? null,
          selection.instanceId,
        )
      ) {
        return;
      }
      const resetsAt = Date.parse(limited?.resetsAt ?? "");
      return yield* new TextGenerationError({
        operation,
        detail: "The project model is unavailable for app jobs.",
        reason: limited ? "rate-limited" : "entitlement",
        ...(Number.isFinite(resetsAt) ? { retryAt: resetsAt } : {}),
      });
    }),
  };
};

const unsupported = (
  operation: BetterT3TextOperation,
  detail = `This provider does not support ${operation}.`,
) => Effect.fail(new TextGenerationError({ operation, detail }));

export function betterT3TextGenerationOperations(
  generate: <A>(
    operation: BetterT3TextOperation,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) => Effect.Effect<A, TextGenerationError>,
): Required<Pick<ProviderTextGeneration, BetterT3TextOperation>> {
  return {
    runAgentApp: Effect.fn("TextGeneration.runAgentApp")((input) =>
      generate(
        "runAgentApp",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) =>
          service.runAgentApp?.({ ...input, modelSelection }) ??
          unsupported(
            "runAgentApp",
            "This provider cannot run app jobs. Choose another model for the app.",
          ),
      ),
    ),
    summarizeContext: Effect.fn("TextGeneration.summarizeContext")((input) =>
      generate(
        "summarizeContext",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.summarizeContext?.({ ...input, modelSelection }) ??
          unsupported("summarizeContext"),
      ),
    ),
    decideAutoReasoning: Effect.fn("TextGeneration.decideAutoReasoning")((input) =>
      generate(
        "decideAutoReasoning",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.decideAutoReasoning?.({ ...input, modelSelection }) ??
          unsupported("decideAutoReasoning"),
      ),
    ),
    generateThreadMetadata: Effect.fn("TextGeneration.generateThreadMetadata")((input) =>
      generate(
        "generateThreadMetadata",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateThreadMetadata?.({ ...input, modelSelection }) ??
          unsupported("generateThreadMetadata"),
      ),
    ),
    translateTranscriptToEnglish: Effect.fn("TextGeneration.translateTranscriptToEnglish")(
      (input) =>
        generate(
          "translateTranscriptToEnglish",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.translateTranscriptToEnglish?.({ ...input, modelSelection }) ??
            unsupported("translateTranscriptToEnglish"),
        ),
    ),
    improvePrompt: Effect.fn("TextGeneration.improvePrompt")((input) =>
      generate(
        "improvePrompt",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.improvePrompt?.({ ...input, modelSelection }) ?? unsupported("improvePrompt"),
      ),
    ),
    reviewPlanParallelism: Effect.fn("TextGeneration.reviewPlanParallelism")((input) =>
      generate(
        "reviewPlanParallelism",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.reviewPlanParallelism?.({ ...input, modelSelection }) ??
          unsupported("reviewPlanParallelism"),
      ),
    ),
    planFetchExploration: Effect.fn("TextGeneration.planFetchExploration")((input) =>
      generate(
        "planFetchExploration",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.planFetchExploration?.({ ...input, modelSelection }) ??
          unsupported("planFetchExploration"),
      ),
    ),
    planThreadSearch: Effect.fn("TextGeneration.planThreadSearch")((input) =>
      generate(
        "planThreadSearch",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.planThreadSearch?.({ ...input, modelSelection }) ??
          unsupported("planThreadSearch", "This provider cannot search threads."),
      ),
    ),
    rankThreadSearch: Effect.fn("TextGeneration.rankThreadSearch")((input) =>
      generate(
        "rankThreadSearch",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.rankThreadSearch?.({ ...input, modelSelection }) ??
          unsupported("rankThreadSearch", "This provider cannot search threads."),
      ),
    ),
  };
}
