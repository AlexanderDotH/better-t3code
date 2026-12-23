import {
  CODEX_REASONING_EFFORT_OPTION_ID,
  type ModelSelection,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  T3_AUTO_REASONING_OPTION_ID,
} from "@t3tools/contracts";

import { copySorted } from "../Array.ts";
import { selectedOptionText, selectedOptionValue } from "./providerOptions.ts";

export const CODEX_PERSISTENT_EFFORT = "persistent";
const CODEX_PERSISTENT_BUDGET_OPTION_ID = "persistentBudget";
const CODEX_PERSISTENT_RENEWAL_OPTION_ID = "persistentRenewal";
const CODEX_PERSISTENT_DEFAULT_VALUE = "default";
const CODEX_PERSISTENT_BUDGET_HOURS = [1, 2, 4, 8, 12, 24, 48, 72];
const CODEX_PERSISTENT_RENEWAL_HOURS = [1, 2, 4, 8, 12, 24];

export interface CodexPersistentTurnBudget {
  readonly budgetSeconds: number;
  /** 0 keeps the first deadline of the turn. */
  readonly renewalSeconds: number;
}

function formatPersistentDuration(seconds: number): string {
  const hours = Math.round((seconds / 3_600) * 10) / 10;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

function createPersistentDurationDescriptor(input: {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly hours: ReadonlyArray<number>;
  readonly defaultSeconds: number;
  readonly choiceLabel: (seconds: number) => string;
}): Extract<ProviderOptionDescriptor, { type: "select" }> {
  const seconds = new Set([...input.hours.map((hours) => hours * 3_600), input.defaultSeconds]);
  return {
    id: input.id,
    label: input.label,
    description: input.description,
    type: "select",
    options: copySorted([...seconds], (left, right) => left - right).map((value) =>
      value === input.defaultSeconds
        ? {
            id: CODEX_PERSISTENT_DEFAULT_VALUE,
            label: input.choiceLabel(value),
            isDefault: true,
          }
        : { id: String(value), label: input.choiceLabel(value) },
    ),
    currentValue: CODEX_PERSISTENT_DEFAULT_VALUE,
  };
}

export function createCodexPersistentDescriptors(
  defaults: CodexPersistentTurnBudget,
): ReadonlyArray<ProviderOptionDescriptor> {
  return [
    createPersistentDurationDescriptor({
      id: CODEX_PERSISTENT_BUDGET_OPTION_ID,
      label: "Time budget",
      description: "With Persistent reasoning, how long Codex may work before its deadline.",
      hours: CODEX_PERSISTENT_BUDGET_HOURS,
      defaultSeconds: defaults.budgetSeconds,
      choiceLabel: formatPersistentDuration,
    }),
    createPersistentDurationDescriptor({
      id: CODEX_PERSISTENT_RENEWAL_OPTION_ID,
      label: "Deadline renewal",
      description:
        "With Persistent reasoning, how often Codex gets a fresh time budget while it works.",
      hours: [0, ...CODEX_PERSISTENT_RENEWAL_HOURS],
      defaultSeconds: defaults.renewalSeconds,
      choiceLabel: (seconds) =>
        seconds === 0 ? "Never" : `Every ${formatPersistentDuration(seconds)}`,
    }),
  ];
}

/** The persistent-mode values that differ from the model's own, or undefined when none do. */
export function resolveCodexPersistentOverride(
  modelSelection: ModelSelection | null | undefined,
): Partial<CodexPersistentTurnBudget> | undefined {
  if (
    selectedOptionText(modelSelection?.options, CODEX_REASONING_EFFORT_OPTION_ID) !==
    CODEX_PERSISTENT_EFFORT
  ) {
    return undefined;
  }
  const seconds = (id: string, minimum: number) => {
    const raw = selectedOptionText(modelSelection?.options, id);
    if (!raw || raw === CODEX_PERSISTENT_DEFAULT_VALUE) return undefined;
    const value = Number(raw);
    // Codex reads both as u32.
    return Number.isInteger(value) && value >= minimum && value <= 0xffff_ffff ? value : undefined;
  };
  const budgetSeconds = seconds(CODEX_PERSISTENT_BUDGET_OPTION_ID, 1);
  const renewalSeconds = seconds(CODEX_PERSISTENT_RENEWAL_OPTION_ID, 0);
  if (budgetSeconds === undefined && renewalSeconds === undefined) return undefined;
  return {
    ...(budgetSeconds === undefined ? {} : { budgetSeconds }),
    ...(renewalSeconds === undefined ? {} : { renewalSeconds }),
  };
}

/** Summaries name the time budget only when it was changed, and leave the renewal to the picker. */
export function isSummarizedProviderOption(descriptor: ProviderOptionDescriptor): boolean {
  if (descriptor.id === CODEX_PERSISTENT_RENEWAL_OPTION_ID) return false;
  return !(
    descriptor.id === CODEX_PERSISTENT_BUDGET_OPTION_ID &&
    descriptor.currentValue === CODEX_PERSISTENT_DEFAULT_VALUE
  );
}

/** The budget options apply to Persistent reasoning only, so any other effort hides them. */
export function betterT3VisibleDescriptors(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionDescriptor> {
  const persistent =
    selectedOptionValue(selections, T3_AUTO_REASONING_OPTION_ID) !== true &&
    descriptors.some(
      ({ id, currentValue }) =>
        id === CODEX_REASONING_EFFORT_OPTION_ID && currentValue === CODEX_PERSISTENT_EFFORT,
    );
  return persistent
    ? descriptors
    : descriptors.filter(
        ({ id }) =>
          id !== CODEX_PERSISTENT_BUDGET_OPTION_ID && id !== CODEX_PERSISTENT_RENEWAL_OPTION_ID,
      );
}
