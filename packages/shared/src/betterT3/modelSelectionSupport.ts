import {
  LEGACY_MODEL_SELECTION_SUPPORT,
  type ModelCapabilities,
  type ModelSelection,
  type ModelSelectionPurpose,
  type ModelSelectionSupport,
  type ServerProvider,
} from "@t3tools/contracts";

import { stripAutoReasoning } from "./autoReasoning.ts";

export function resolveModelSelectionSupport(model: {
  readonly isSelectable?: boolean | undefined;
  readonly capabilities?: ModelCapabilities | null | undefined;
}): ModelSelectionSupport {
  const advertised = model.capabilities?.selectionSupport;
  if (advertised) return advertised;
  if (model.isSelectable === false) {
    return { agent: false, textGeneration: false, decision: "none" };
  }
  return LEGACY_MODEL_SELECTION_SUPPORT;
}

export function supportsModelSelectionPurpose(
  model: {
    readonly isSelectable?: boolean | undefined;
    readonly capabilities?: ModelCapabilities | null | undefined;
  },
  purpose: ModelSelectionPurpose,
): boolean {
  const support = resolveModelSelectionSupport(model);
  switch (purpose) {
    case "agent":
      return support.agent;
    case "text-generation":
      return support.textGeneration;
    case "extension":
      return support.textGeneration;
    case "decision":
      return support.decision !== "none";
    case "context-compaction":
      return support.textGeneration || support.decision !== "none";
  }
}

export function resolveContextCompactionModel(input: {
  readonly selection: ModelSelection | null;
  readonly fallbackSelection: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const available = input.providers.filter(
    (provider) => provider.enabled && provider.status === "ready",
  );
  const choices = available.flatMap((provider) =>
    provider.models.map((model) => ({ provider, model })),
  );
  const automatic = choices.find(
    ({ model }) =>
      /luna/i.test(model.slug) && supportsModelSelectionPurpose(model, "text-generation"),
  );
  const summarySelection = stripAutoReasoning(
    automatic
      ? { instanceId: automatic.provider.instanceId, model: automatic.model.slug }
      : input.fallbackSelection,
  );
  const selection = stripAutoReasoning(input.selection ?? summarySelection);
  const selected = choices.find(
    ({ provider, model }) =>
      provider.instanceId === selection.instanceId &&
      (model.slug === selection.model || model.aliases?.includes(selection.model)),
  );
  if (!selected) return undefined;
  const mode = supportsModelSelectionPurpose(selected.model, "text-generation")
    ? ("summary" as const)
    : supportsModelSelectionPurpose(selected.model, "decision")
      ? ("selection" as const)
      : undefined;
  if (mode === "summary") return { selection, mode };
  if (mode !== "selection") return undefined;
  const summarizer = choices.find(
    ({ provider, model }) =>
      provider.instanceId === summarySelection.instanceId &&
      (model.slug === summarySelection.model || model.aliases?.includes(summarySelection.model)) &&
      supportsModelSelectionPurpose(model, "text-generation"),
  );
  return summarizer ? { selection, mode, summarySelection } : undefined;
}

type BetterT3CapabilityKey =
  | "selectionSupport"
  | "contextWindow"
  | "inputModalities"
  | "outputModalities"
  | "pricing"
  | "toolSupport";

export type BetterT3CapabilityFields = { [Key in BetterT3CapabilityKey]?: ModelCapabilities[Key] };

export const betterT3CapabilityFields = (input: BetterT3CapabilityFields) => ({
  ...(input.selectionSupport ? { selectionSupport: { ...input.selectionSupport } } : {}),
  ...(input.contextWindow ? { contextWindow: { ...input.contextWindow } } : {}),
  ...(input.inputModalities ? { inputModalities: [...input.inputModalities] } : {}),
  ...(input.outputModalities ? { outputModalities: [...input.outputModalities] } : {}),
  ...(input.pricing ? { pricing: { ...input.pricing } } : {}),
  ...(input.toolSupport ? { toolSupport: { ...input.toolSupport } } : {}),
});
