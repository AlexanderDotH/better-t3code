import {
  CODEX_REASONING_EFFORT_OPTION_ID,
  type ModelSelection,
  type ProviderOptionSelection,
  T3_AUTO_REASONING_OPTION_ID,
} from "@t3tools/contracts";

import { selectedOptionValue } from "./providerOptions.ts";

function withoutModelSelectionOption(
  selection: ModelSelection,
  optionId: string,
): Array<ProviderOptionSelection> {
  return (selection.options ?? [])
    .filter((option) => option.id !== optionId)
    .map((option) => ({ ...option }));
}

function withModelSelectionOption(
  selection: ModelSelection,
  option: ProviderOptionSelection,
): ModelSelection {
  const options = (selection.options ?? []).map((option) => ({ ...option }));
  const index = options.findIndex((candidate) => candidate.id === option.id);
  if (index >= 0) {
    options[index] = option;
  } else {
    options.push(option);
  }
  return { ...selection, options };
}

export function isAutoReasoningEnabled(selection: ModelSelection | null | undefined): boolean {
  return selectedOptionValue(selection?.options, T3_AUTO_REASONING_OPTION_ID) === true;
}

export function enableAutoReasoning(selection: ModelSelection): ModelSelection {
  return withModelSelectionOption(selection, { id: T3_AUTO_REASONING_OPTION_ID, value: true });
}

export function stripAutoReasoning(selection: ModelSelection): ModelSelection {
  const options = withoutModelSelectionOption(selection, T3_AUTO_REASONING_OPTION_ID);
  return options.length > 0
    ? { ...selection, options }
    : { instanceId: selection.instanceId, model: selection.model };
}

export function selectManualReasoningEffort(
  selection: ModelSelection,
  effort: string,
): ModelSelection {
  const manual = stripAutoReasoning(selection);
  return withModelSelectionOption(manual, {
    id: CODEX_REASONING_EFFORT_OPTION_ID,
    value: effort,
  });
}

export type AutoReasoningResolution = {
  readonly effectiveEffort: string;
  readonly fallback: boolean;
};

export function readAutoReasoningResolution(
  activities: ReadonlyArray<{
    readonly kind: string;
    readonly payload: unknown;
    readonly turnId?: string | null;
  }>,
  expectedTurnId?: string | null,
): AutoReasoningResolution | null {
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const activity = activities[index];
    if (
      activity?.kind !== "auto-reasoning.resolved" ||
      (expectedTurnId !== undefined && activity.turnId !== expectedTurnId) ||
      typeof activity.payload !== "object" ||
      activity.payload === null
    ) {
      continue;
    }
    const payload = activity.payload as Record<string, unknown>;
    const effort = payload["autoReasoningEffort"];
    const fallback = payload["autoReasoningFallback"];
    if (typeof effort !== "string" || effort.trim().length === 0 || typeof fallback !== "boolean") {
      continue;
    }
    return { effectiveEffort: effort.trim(), fallback };
  }
  return null;
}

/**
 * Adds the saved Auto choice to options rebuilt from a model's descriptors. Auto belongs to T3, so
 * provider capability descriptors cannot restore it.
 */
export function betterT3WithAutoReasoning(
  options: ReadonlyArray<ProviderOptionSelection>,
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): Array<ProviderOptionSelection> | undefined {
  const saved = selections?.find((selection) => selection.id === T3_AUTO_REASONING_OPTION_ID);
  const kept =
    typeof saved?.value === "boolean" &&
    !options.some((selection) => selection.id === T3_AUTO_REASONING_OPTION_ID)
      ? [{ ...saved }]
      : [];
  const all = [...options, ...kept];
  return all.length > 0 ? all : undefined;
}

/** Auto needs a concrete fallback before the server can evaluate the prompt. */
export const betterT3AutoReasoningFallbackIds = (
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<string> =>
  selectedOptionValue(selections, T3_AUTO_REASONING_OPTION_ID) === true
    ? [CODEX_REASONING_EFFORT_OPTION_ID]
    : [];
