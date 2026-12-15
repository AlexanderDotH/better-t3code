import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ModelSelection, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import { usageHardBudgetBlockReason } from "../provider/usageHardBudget.ts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { TextGenerationError } from "@t3tools/contracts";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export type * from "@t3tools/provider-core/server/textGeneration";

type ExtraOperation =
  | "summarizeContext"
  | "decideAutoReasoning"
  | "generateThreadMetadata"
  | "translateTranscriptToEnglish"
  | "improvePrompt"
  | "reviewPlanParallelism"
  | "planFetchExploration";

export class TextGeneration extends Context.Service<
  TextGeneration,
  ProviderTextGeneration & Required<Pick<ProviderTextGeneration, ExtraOperation>>
>()("t3/textGeneration/TextGeneration") {}

type TextGenerationOp =
  | ExtraOperation
  | "runAgentApp"
  | "planThreadSearch"
  | "rankThreadSearch"
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

// Review guides investigate the checkout read-only; the other drivers reject that request.
const INVESTIGATING_DRIVERS = new Set(["codex", "claudeAgent"]);

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Could not read text generation settings.",
            cause,
          }),
      ),
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    // A review guide reaches a text generator only through a fallback; it needs an agent instead.
    const textGeneratorId = selection.instanceId;
    const textGeneratorCannotRun =
      textGenerator !== undefined && operation === "generateReviewGuide";
    if (textGenerator !== undefined && !textGeneratorCannotRun) {
      if (settings.usageHardBudgetEnabled) {
        const detail = usageHardBudgetBlockReason(undefined, now);
        if (detail !== null) return yield* new TextGenerationError({ operation, detail });
      }
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator),
        selection,
      );
    }
    const snapshots = yield* registry.listInstances.pipe(
      Effect.flatMap((instances) =>
        Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot),
      ),
    );
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const limited = exhaustedUsageWindow(selected, now, selection.model);
    const selectedDisabled = selected?.enabled === false;
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      textGeneratorCannotRun ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    if (limited && operation === "planFetchExploration") {
      return yield* new TextGenerationError({
        operation,
        detail: "The selected Fetch model has reached its usage limit.",
        reason: "rate-limited",
      });
    }
    if (
      operation === "runAgentApp" &&
      (unusable ||
        limited ||
        !resolveProjectProviderInstanceEnabled(settings, projectId ?? null, selection.instanceId))
    ) {
      const resetsAt = Date.parse(limited?.resetsAt ?? "");
      return yield* new TextGenerationError({
        operation,
        detail: "The project model is unavailable for app jobs.",
        reason: limited ? "rate-limited" : "entitlement",
        ...(Number.isFinite(resetsAt) ? { retryAt: resetsAt } : {}),
      });
    }
    if (unusable || limited) {
      const rejected = selection;
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              (sameInstance ? model !== rejected.model : instanceId !== rejected.instanceId) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              (operation !== "generateReviewGuide" || INVESTIGATING_DRIVERS.has(driver)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          { defaultModelSelection: settings.defaultModelSelection },
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      selection = fallbackWhere(false) ?? fallbackWhere(true) ?? selection;
    }
    if (textGeneratorCannotRun && selection.instanceId === textGeneratorId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
      });
    }
    if (settings.usageHardBudgetEnabled) {
      const detail = usageHardBudgetBlockReason(
        snapshots.find((provider) => provider.instanceId === selection.instanceId)?.usageLimits,
        now,
      );
      if (detail !== null) {
        return yield* new TextGenerationError({
          operation,
          detail,
          ...(operation === "runAgentApp" ? { reason: "rate-limited" as const } : {}),
        });
      }
    }
    return yield* installationGate.execute(
      selection.instanceId,
      resolveInstance(registry, operation, selection.instanceId).pipe(
        Effect.flatMap((service) => invoke(service, selection)),
      ),
    );
  });
  return TextGeneration.of({
    runAgentApp: Effect.fn("TextGeneration.runAgentApp")((input) =>
      generate("runAgentApp", input.modelSelection, input.projectId, (service, modelSelection) =>
        service.runAgentApp
          ? service.runAgentApp({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "runAgentApp",
                detail: "This provider cannot run app jobs. Choose another model for the app.",
              }),
            ),
      ),
    ),
    summarizeContext: Effect.fn("TextGeneration.summarizeContext")((input) =>
      generate("summarizeContext", input.modelSelection, null, (service, modelSelection) =>
        service.summarizeContext
          ? service.summarizeContext({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "summarizeContext",
                detail: "This provider does not support summarizeContext.",
              }),
            ),
      ),
    ),
    decideAutoReasoning: Effect.fn("TextGeneration.decideAutoReasoning")((input) =>
      generate("decideAutoReasoning", input.modelSelection, null, (service, modelSelection) =>
        service.decideAutoReasoning
          ? service.decideAutoReasoning({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "decideAutoReasoning",
                detail: "This provider does not support decideAutoReasoning.",
              }),
            ),
      ),
    ),
    generateThreadMetadata: Effect.fn("TextGeneration.generateThreadMetadata")((input) =>
      generate("generateThreadMetadata", input.modelSelection, null, (service, modelSelection) =>
        service.generateThreadMetadata
          ? service.generateThreadMetadata({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "generateThreadMetadata",
                detail: "This provider does not support generateThreadMetadata.",
              }),
            ),
      ),
    ),
    translateTranscriptToEnglish: Effect.fn("TextGeneration.translateTranscriptToEnglish")(
      (input) =>
        generate(
          "translateTranscriptToEnglish",
          input.modelSelection,
          null,
          (service, modelSelection) =>
            service.translateTranscriptToEnglish
              ? service.translateTranscriptToEnglish({ ...input, modelSelection })
              : Effect.fail(
                  new TextGenerationError({
                    operation: "translateTranscriptToEnglish",
                    detail: "This provider does not support translateTranscriptToEnglish.",
                  }),
                ),
        ),
    ),
    improvePrompt: Effect.fn("TextGeneration.improvePrompt")((input) =>
      generate("improvePrompt", input.modelSelection, null, (service, modelSelection) =>
        service.improvePrompt
          ? service.improvePrompt({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "improvePrompt",
                detail: "This provider does not support improvePrompt.",
              }),
            ),
      ),
    ),
    reviewPlanParallelism: Effect.fn("TextGeneration.reviewPlanParallelism")((input) =>
      generate("reviewPlanParallelism", input.modelSelection, null, (service, modelSelection) =>
        service.reviewPlanParallelism
          ? service.reviewPlanParallelism({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "reviewPlanParallelism",
                detail: "This provider does not support reviewPlanParallelism.",
              }),
            ),
      ),
    ),
    planFetchExploration: Effect.fn("TextGeneration.planFetchExploration")((input) =>
      generate("planFetchExploration", input.modelSelection, null, (service, modelSelection) =>
        service.planFetchExploration
          ? service.planFetchExploration({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "planFetchExploration",
                detail: "This provider does not support planFetchExploration.",
              }),
            ),
      ),
    ),
    planThreadSearch: Effect.fn("TextGeneration.planThreadSearch")((input) =>
      generate("planThreadSearch", input.modelSelection, null, (service, modelSelection) =>
        service.planThreadSearch
          ? service.planThreadSearch({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "planThreadSearch",
                detail: "This provider cannot search threads.",
              }),
            ),
      ),
    ),
    rankThreadSearch: Effect.fn("TextGeneration.rankThreadSearch")((input) =>
      generate("rankThreadSearch", input.modelSelection, null, (service, modelSelection) =>
        service.rankThreadSearch
          ? service.rankThreadSearch({ ...input, modelSelection })
          : Effect.fail(
              new TextGenerationError({
                operation: "rankThreadSearch",
                detail: "This provider cannot search threads.",
              }),
            ),
      ),
    ),

    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
