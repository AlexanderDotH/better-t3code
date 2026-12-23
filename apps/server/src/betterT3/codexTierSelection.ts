import type { ModelCapabilities, ModelSelection } from "@t3tools/contracts";

import { getCodexServiceTierOptionValue } from "../codexModelOptions.ts";
import {
  CODEX_DEFAULT_SERVICE_TIER,
  CODEX_FAST_SERVICE_TIER,
  LEGACY_CODEX_FAST_SERVICE_TIER,
} from "./codexServiceTier.ts";

function serviceTierFallback(
  descriptor: Extract<
    NonNullable<ModelCapabilities["optionDescriptors"]>[number],
    { type: "select" }
  >,
): string | undefined {
  const optionIds = new Set(descriptor.options.map((option) => option.id));
  if (optionIds.has(CODEX_DEFAULT_SERVICE_TIER)) {
    return CODEX_DEFAULT_SERVICE_TIER;
  }
  const declaredDefault = descriptor.options.find((option) => option.isDefault)?.id;
  if (declaredDefault !== undefined) {
    return declaredDefault;
  }
  return descriptor.currentValue !== undefined && optionIds.has(descriptor.currentValue)
    ? descriptor.currentValue
    : undefined;
}

/** Normalize the speed alias; retain unknown catalog tiers and remove known unsupported tiers. */
export function normalizeCodexModelSelectionServiceTier(
  modelSelection: ModelSelection,
  capabilities: ModelCapabilities | null | undefined,
): ModelSelection {
  const requestedTier = getCodexServiceTierOptionValue(modelSelection);
  const remainingOptions = (modelSelection.options ?? []).filter(
    (option) => option.id !== "serviceTier" && option.id !== "fastMode",
  );

  let resolvedTier = requestedTier;
  if (capabilities !== undefined) {
    const descriptor = capabilities?.optionDescriptors?.find(
      (candidate): candidate is Extract<typeof candidate, { type: "select" }> =>
        candidate.id === "serviceTier" && candidate.type === "select",
    );
    if (!descriptor || descriptor.options.length === 0) {
      resolvedTier = undefined;
    } else {
      const optionIds = new Set(descriptor.options.map((option) => option.id));
      const fallback = serviceTierFallback(descriptor);
      if (requestedTier === CODEX_FAST_SERVICE_TIER) {
        resolvedTier = optionIds.has(CODEX_FAST_SERVICE_TIER)
          ? CODEX_FAST_SERVICE_TIER
          : optionIds.has(LEGACY_CODEX_FAST_SERVICE_TIER)
            ? LEGACY_CODEX_FAST_SERVICE_TIER
            : fallback;
      } else if (requestedTier !== undefined && optionIds.has(requestedTier)) {
        resolvedTier = requestedTier;
      } else {
        resolvedTier = fallback;
      }
    }
  }

  const options =
    resolvedTier === undefined
      ? remainingOptions
      : [...remainingOptions, { id: "serviceTier", value: resolvedTier }];
  return options.length > 0
    ? { ...modelSelection, options }
    : {
        instanceId: modelSelection.instanceId,
        model: modelSelection.model,
      };
}
