import {
  type CustomModelSetting,
  CODEX_REASONING_EFFORT_OPTION_ID,
  LEGACY_MODEL_SELECTION_SUPPORT,
  MODEL_SLUG_ALIASES_BY_PROVIDER,
  ModelCapabilities,
  type ModelSelectionPurpose,
  type ModelSelectionSupport,
  type ModelSelection,
  type ServerProvider,
  ProviderDriverKind,
  ProviderInstanceId,
  T3_AUTO_REASONING_OPTION_ID,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { copySorted } from "./Array.ts";

const DEFAULT_PROVIDER_DRIVER_KIND = ProviderDriverKind.make("codex");

export function modelSelectionCommandType(
  currentInstanceId: ProviderInstanceId,
  selection: ModelSelection,
) {
  return currentInstanceId === selection.instanceId
    ? ("thread.model-selection.set" as const)
    : ("provider.switch" as const);
}

export interface SelectableModelOption {
  slug: string;
  name: string;
  aliases?: ReadonlyArray<string> | undefined;
}

export function createModelCapabilities(input: {
  selectionSupport?: ModelCapabilities["selectionSupport"];
  optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  contextWindow?: ModelCapabilities["contextWindow"];
  inputModalities?: ModelCapabilities["inputModalities"];
  outputModalities?: ModelCapabilities["outputModalities"];
  pricing?: ModelCapabilities["pricing"];
  toolSupport?: ModelCapabilities["toolSupport"];
}): ModelCapabilities {
  return {
    ...(input.selectionSupport ? { selectionSupport: { ...input.selectionSupport } } : {}),
    optionDescriptors: input.optionDescriptors.map(cloneDescriptor),
    ...(input.contextWindow ? { contextWindow: { ...input.contextWindow } } : {}),
    ...(input.inputModalities ? { inputModalities: [...input.inputModalities] } : {}),
    ...(input.outputModalities ? { outputModalities: [...input.outputModalities] } : {}),
    ...(input.pricing ? { pricing: { ...input.pricing } } : {}),
    ...(input.toolSupport ? { toolSupport: { ...input.toolSupport } } : {}),
  };
}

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

function getRawSelectionValueById(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  id: string,
): string | boolean | undefined {
  const selection = selections?.find((candidate) => candidate.id === id);
  return selection?.value;
}

function getProviderOptionSelectionValue(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  id: string,
): string | boolean | undefined {
  return getRawSelectionValueById(selections, id);
}

export function getProviderOptionStringSelectionValue(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  id: string,
): string | undefined {
  const value = getProviderOptionSelectionValue(selections, id);
  return typeof value === "string" ? value : undefined;
}

export function getProviderOptionBooleanSelectionValue(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  id: string,
): boolean | undefined {
  const value = getProviderOptionSelectionValue(selections, id);
  return typeof value === "boolean" ? value : undefined;
}

export function getModelSelectionStringOptionValue(
  modelSelection: ModelSelection | null | undefined,
  id: string,
): string | undefined {
  return getProviderOptionStringSelectionValue(modelSelection?.options, id);
}

export function getModelSelectionBooleanOptionValue(
  modelSelection: ModelSelection | null | undefined,
  id: string,
): boolean | undefined {
  return getProviderOptionBooleanSelectionValue(modelSelection?.options, id);
}

function withoutModelSelectionOption(
  selection: ModelSelection,
  optionId: string,
): Array<ProviderOptionSelection> {
  return (selection.options ?? []).filter((option) => option.id !== optionId).map(cloneSelection);
}

function withModelSelectionOption(
  selection: ModelSelection,
  option: ProviderOptionSelection,
): ModelSelection {
  const options = (selection.options ?? []).map(cloneSelection);
  const index = options.findIndex((candidate) => candidate.id === option.id);
  if (index >= 0) {
    options[index] = option;
  } else {
    options.push(option);
  }
  return { ...selection, options };
}

export function isAutoReasoningEnabled(selection: ModelSelection | null | undefined): boolean {
  return getModelSelectionBooleanOptionValue(selection, T3_AUTO_REASONING_OPTION_ID) === true;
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

export const CODEX_CONTEXT_WINDOW_OPTION_ID = "contextWindow";
const CODEX_CONTEXT_WINDOW_DEFAULT_VALUE = "default";

const CODEX_CONTEXT_WINDOW_MIN_TOKENS = 16_384;
const CODEX_CONTEXT_WINDOW_CUSTOM_MAX_TOKENS = 1_000_000;
const CODEX_CONTEXT_WINDOW_STABLE_TOKENS = [
  16_384, 32_768, 49_152, 65_536, 81_920, 98_304, 131_072, 163_840, 196_608, 262_144, 327_680,
  393_216, 458_752, 524_288, 655_360, 786_432, 851_968, 917_504, 1_000_000,
] as const;

export function formatModelContextWindowTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions.toFixed(0) : millions.toFixed(2).replace(/0+$/u, "").replace(/\.$/u, "")}M`;
  }
  const thousands = (CODEX_CONTEXT_WINDOW_STABLE_TOKENS as readonly number[]).includes(tokens)
    ? tokens / 1_024
    : Math.round(tokens / 1_000);
  return `${thousands}K`;
}

export function createCodexContextWindowDescriptor(
  metadata: NonNullable<ModelCapabilities["contextWindow"]>,
): Extract<ProviderOptionDescriptor, { type: "select" }> {
  const defaultLabel = formatModelContextWindowTokens(metadata.defaultTokens);
  const maximumSelectableTokens = Math.min(
    metadata.maxTokens,
    CODEX_CONTEXT_WINDOW_CUSTOM_MAX_TOKENS,
  );
  const numericTokens = new Set<number>(
    CODEX_CONTEXT_WINDOW_STABLE_TOKENS.filter(
      (tokens) =>
        tokens <= maximumSelectableTokens &&
        tokens !== metadata.defaultTokens &&
        formatModelContextWindowTokens(tokens) !== defaultLabel,
    ),
  );
  if (
    maximumSelectableTokens >= CODEX_CONTEXT_WINDOW_MIN_TOKENS &&
    maximumSelectableTokens !== metadata.defaultTokens
  ) {
    numericTokens.add(maximumSelectableTokens);
  }
  const choices = [
    ...Array.from(numericTokens, (tokens) => ({
      tokens,
      choice: { id: String(tokens), label: formatModelContextWindowTokens(tokens) },
    })),
    {
      tokens: metadata.defaultTokens,
      choice: {
        id: CODEX_CONTEXT_WINDOW_DEFAULT_VALUE,
        label: defaultLabel,
        description: "Model default",
        isDefault: true,
      },
    },
  ].sort((left, right) => left.tokens - right.tokens);

  return {
    id: CODEX_CONTEXT_WINDOW_OPTION_ID,
    label: "Context window",
    description: "Override the active model context window for this chat.",
    type: "select",
    options: choices.map(({ choice }) => choice),
    currentValue: CODEX_CONTEXT_WINDOW_DEFAULT_VALUE,
  };
}

const CODEX_CONTEXT_WINDOW_DESCRIPTOR = createCodexContextWindowDescriptor({
  defaultTokens: 272_000,
  maxTokens: CODEX_CONTEXT_WINDOW_CUSTOM_MAX_TOKENS,
  effectivePercent: 95,
});

export const CODEX_CONTEXT_WINDOW_CHOICES = CODEX_CONTEXT_WINDOW_DESCRIPTOR.options;

export function resolveCodexContextWindowTokens(
  modelSelection: ModelSelection | null | undefined,
): number | undefined {
  const value = getModelSelectionStringOptionValue(modelSelection, CODEX_CONTEXT_WINDOW_OPTION_ID);
  if (!value || value === CODEX_CONTEXT_WINDOW_DEFAULT_VALUE) {
    return undefined;
  }
  const tokens = Number(value);
  return Number.isSafeInteger(tokens) &&
    tokens >= CODEX_CONTEXT_WINDOW_MIN_TOKENS &&
    tokens <= CODEX_CONTEXT_WINDOW_CUSTOM_MAX_TOKENS
    ? tokens
    : undefined;
}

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
    getModelSelectionStringOptionValue(modelSelection, CODEX_REASONING_EFFORT_OPTION_ID) !==
    CODEX_PERSISTENT_EFFORT
  ) {
    return undefined;
  }
  const seconds = (id: string, minimum: number) => {
    const raw = getModelSelectionStringOptionValue(modelSelection, id);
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

function canonicalModelSelectionOptions(
  modelSelection: ModelSelection,
): ReadonlyArray<readonly [id: string, value: string | boolean]> {
  return copySorted(
    (modelSelection.options ?? []).map(
      (selection): readonly [id: string, value: string | boolean] => [
        selection.id,
        selection.value,
      ],
    ),
    // Stable sort: readers use the first entry for an id, so same-id order must survive.
    ([leftId], [rightId]) => (leftId < rightId ? -1 : leftId > rightId ? 1 : 0),
  );
}

export function modelSelectionsEqual(left: ModelSelection, right: ModelSelection): boolean {
  if (left.instanceId !== right.instanceId || left.model !== right.model) {
    return false;
  }
  const leftOptions = canonicalModelSelectionOptions(left);
  const rightOptions = canonicalModelSelectionOptions(right);
  return (
    leftOptions.length === rightOptions.length &&
    leftOptions.every(
      ([id, value], index) => id === rightOptions[index]?.[0] && value === rightOptions[index]?.[1],
    )
  );
}

/**
 * Whether a composer's draft model pick is what the thread already runs. Web sends
 * `fastMode: false` for models with a fast toggle while mobile omits it, so off counts as unset.
 */
export function draftModelPickMatchesThread(pick: ModelSelection, thread: ModelSelection): boolean {
  const withoutFastModeOff = (selection: ModelSelection) => {
    const fastMode = selection.options?.find((option) => option.id === "fastMode");
    return createModelSelection(selection.instanceId, selection.model, [
      ...(selection.options?.filter((option) => option.id !== "fastMode") ?? []),
      ...(fastMode !== undefined && fastMode.value !== false ? [fastMode] : []),
    ]);
  };
  return modelSelectionsEqual(withoutFastModeOff(pick), withoutFastModeOff(thread));
}

/** Cursor ACP can default Fast to true; T3 requires a user selection. */
export function withImplicitFastModeDefault(
  caps: ModelCapabilities,
  modelOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const hasExplicitFastMode = modelOptions?.some((selection) => selection.id === "fastMode");
  if (hasExplicitFastMode) {
    return modelOptions ?? undefined;
  }
  const hasFastModeDescriptor = caps.optionDescriptors?.some(
    (descriptor) => descriptor.type === "boolean" && descriptor.id === "fastMode",
  );
  if (!hasFastModeDescriptor) {
    return modelOptions ?? undefined;
  }
  return [...(modelOptions ?? []), { id: "fastMode", value: false }];
}

function resolveDescriptorChoiceValue(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
  raw: string | null | undefined,
): string | undefined {
  const trimmed = trimOrNull(raw);
  if (!trimmed) {
    return descriptor.currentValue ?? descriptor.options.find((option) => option.isDefault)?.id;
  }
  if (descriptor.options.length === 0) {
    return trimmed;
  }
  if (
    descriptor.promptInjectedValues?.includes(trimmed) &&
    descriptor.options.some((option) => option.id === trimmed)
  ) {
    return descriptor.options.find((option) => option.isDefault)?.id;
  }
  if (descriptor.options.some((option) => option.id === trimmed)) {
    return trimmed;
  }
  if (descriptor.id === CODEX_CONTEXT_WINDOW_OPTION_ID) {
    const requestedTokens = Number(trimmed);
    const maximumChoiceTokens = Math.max(
      ...descriptor.options
        .map((option) => Number(option.id))
        .filter((tokens) => Number.isSafeInteger(tokens) && tokens > 0),
    );
    if (
      Number.isSafeInteger(requestedTokens) &&
      requestedTokens > maximumChoiceTokens &&
      Number.isFinite(maximumChoiceTokens)
    ) {
      return String(maximumChoiceTokens);
    }
  }
  return descriptor.currentValue ?? descriptor.options.find((option) => option.isDefault)?.id;
}

function cloneDescriptor(descriptor: ProviderOptionDescriptor): ProviderOptionDescriptor {
  return descriptor.type === "select"
    ? {
        ...descriptor,
        options: [...descriptor.options],
        ...(descriptor.promptInjectedValues
          ? { promptInjectedValues: [...descriptor.promptInjectedValues] }
          : {}),
      }
    : { ...descriptor };
}

function cloneSelection(selection: ProviderOptionSelection): ProviderOptionSelection {
  return { ...selection };
}

function withDescriptorCurrentValue(
  descriptor: ProviderOptionDescriptor,
  rawCurrentValue: string | boolean | undefined,
): ProviderOptionDescriptor {
  if (descriptor.type === "boolean") {
    if (typeof rawCurrentValue === "boolean") {
      return {
        ...descriptor,
        currentValue: rawCurrentValue,
      };
    }
    return descriptor;
  }
  const currentValue =
    typeof rawCurrentValue === "string"
      ? resolveDescriptorChoiceValue(descriptor, rawCurrentValue)
      : resolveDescriptorChoiceValue(descriptor, descriptor.currentValue);
  if (!currentValue) {
    const { currentValue: _unusedCurrentValue, ...rest } = descriptor;
    return rest;
  }
  return {
    ...descriptor,
    currentValue,
  };
}

// Ultracode was a Claude effort level before it became its own toggle; that level ran at xhigh.
export function withLegacyUltracodeEffort<
  Selections extends ReadonlyArray<ProviderOptionSelection> | null | undefined,
>(
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined,
  selections: Selections,
): Selections | Array<ProviderOptionSelection> {
  if (
    getRawSelectionValueById(selections, "effort") !== "ultracode" ||
    !descriptors?.some(
      (descriptor) => descriptor.id === "ultracode" && descriptor.type === "boolean",
    )
  ) {
    return selections;
  }
  return [
    ...(selections ?? []).map((selection) =>
      selection.id === "effort" && selection.value === "ultracode"
        ? { id: "effort", value: "xhigh" }
        : selection,
    ),
    ...(getRawSelectionValueById(selections, "ultracode") === undefined
      ? [{ id: "ultracode", value: true }]
      : []),
  ];
}

export function getProviderOptionDescriptors(input: {
  caps: ModelCapabilities;
  selections?: ReadonlyArray<ProviderOptionSelection> | null | undefined;
}): ReadonlyArray<ProviderOptionDescriptor> {
  const { caps } = input;
  const baseDescriptors = (caps.optionDescriptors ?? []).map(cloneDescriptor);
  const selections = withLegacyUltracodeEffort(baseDescriptors, input.selections);

  const descriptors = baseDescriptors.map((descriptor) =>
    withDescriptorCurrentValue(
      descriptor,
      getRawSelectionValueById(selections, descriptor.id) ?? descriptor.currentValue,
    ),
  );
  const persistent =
    getRawSelectionValueById(selections, T3_AUTO_REASONING_OPTION_ID) !== true &&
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

function getReportedOptionValue(
  id: string,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
) {
  if (
    !selection ||
    !reportedSelection ||
    selection.instanceId !== reportedSelection.instanceId ||
    selection.model !== reportedSelection.model ||
    selection.options?.some((option) => option.id === id)
  )
    return undefined;
  return getRawSelectionValueById(reportedSelection.options, id);
}

export function getProviderOptionStatedValue(
  id: string,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
) {
  return (
    getRawSelectionValueById(selection?.options, id) ??
    getReportedOptionValue(id, selection, reportedSelection)
  );
}

/** The variant choice that sends no variant; distinct from any variant name a provider defines. */
export const DEFAULT_VARIANT_CHOICE_ID = "t3:default";

export function getProviderOptionCurrentValue(
  descriptor: ProviderOptionDescriptor | null | undefined,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
): string | boolean | undefined {
  if (!descriptor) {
    return undefined;
  }
  const hasExplicitOption = selection?.options?.some((option) => option.id === descriptor.id);
  // Reported values are display-only; callers that build dispatch options omit this context.
  const reportedValue = getReportedOptionValue(descriptor.id, selection, reportedSelection);
  if (reportedValue !== undefined) return reportedValue;
  // Without an explicit variant none is sent, which is exactly the catalog's Default choice.
  if (
    descriptor.type === "select" &&
    descriptor.id === "variant" &&
    selection &&
    !hasExplicitOption &&
    descriptor.options.some((option) => option.id === DEFAULT_VARIANT_CHOICE_ID)
  ) {
    return DEFAULT_VARIANT_CHOICE_ID;
  }
  if (descriptor.id === "variant" && selection && !hasExplicitOption) return undefined;
  if (descriptor.type === "boolean") {
    return descriptor.currentValue;
  }
  if (descriptor.currentValue) {
    return descriptor.currentValue;
  }
  return descriptor.options.find((option) => option.isDefault)?.id;
}

export function getProviderOptionCurrentLabel(
  descriptor: ProviderOptionDescriptor | null | undefined,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
): string | undefined {
  if (!descriptor) {
    return undefined;
  }
  if (descriptor.type === "boolean") {
    return typeof descriptor.currentValue === "boolean"
      ? descriptor.currentValue
        ? "On"
        : "Off"
      : undefined;
  }
  const currentValue = getProviderOptionCurrentValue(descriptor, selection, reportedSelection);
  return (
    descriptor.options.find((option) => option.id === currentValue)?.label ??
    (getReportedOptionValue(descriptor.id, selection, reportedSelection) === "default"
      ? "Default"
      : descriptor.id === "variant"
        ? "Unknown"
        : undefined)
  );
}

export function buildProviderOptionSelectionsFromDescriptors(
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined,
  selections?: ReadonlyArray<ProviderOptionSelection> | null,
): Array<ProviderOptionSelection> | undefined {
  const nextSelections: Array<ProviderOptionSelection> = [];

  for (const descriptor of descriptors ?? []) {
    const value = getProviderOptionCurrentValue(descriptor);
    if (typeof value === "string" || typeof value === "boolean") {
      nextSelections.push({ id: descriptor.id, value });
    }
  }

  // Auto belongs to T3, so provider capability descriptors cannot restore it.
  const autoReasoning = selections?.find(
    (selection) => selection.id === T3_AUTO_REASONING_OPTION_ID,
  );
  if (
    typeof autoReasoning?.value === "boolean" &&
    !nextSelections.some((selection) => selection.id === T3_AUTO_REASONING_OPTION_ID)
  ) {
    nextSelections.push(cloneSelection(autoReasoning));
  }

  return nextSelections.length > 0 ? nextSelections : undefined;
}

export function buildExplicitProviderOptionSelectionsFromDescriptors(
  descriptors: ReadonlyArray<ProviderOptionDescriptor> | null | undefined,
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): Array<ProviderOptionSelection> | undefined {
  if (!selections || selections.length === 0) {
    return undefined;
  }
  const explicitIds = new Set(
    withLegacyUltracodeEffort(descriptors, selections).map(({ id }) => id),
  );
  if (getRawSelectionValueById(selections, T3_AUTO_REASONING_OPTION_ID) === true) {
    // Auto needs a concrete fallback before the server can evaluate the prompt.
    explicitIds.add(CODEX_REASONING_EFFORT_OPTION_ID);
  }
  const normalized = buildProviderOptionSelectionsFromDescriptors(descriptors, selections)?.filter(
    (selection) => explicitIds.has(selection.id),
  );
  return normalized && normalized.length > 0 ? normalized : undefined;
}

export function isClaudeUltrathinkPrompt(text: string | null | undefined): boolean {
  return typeof text === "string" && /\bultrathink\b/i.test(text);
}

export function codexModelFamily(slug: string): string {
  return slug.startsWith("openai.gpt-") ? slug.slice("openai.".length) : slug;
}

function formatCodexModelName(name: string): string {
  return name.replace(/^gpt/i, "GPT").replace(/-([a-z])/g, (_, c) => "-" + c.toUpperCase());
}

export function formatModelSlugName(slug: string): string {
  const separator = slug.lastIndexOf("/") + 1;
  const prefix = slug.slice(0, separator);
  const name = slug.slice(separator);
  if (/^gpt-\d/i.test(name)) return prefix + formatCodexModelName(name);
  if (!/^(claude-(opus|sonnet|haiku|fable)|gemini|grok|composer)-\d/i.test(name)) return slug;
  return (
    prefix +
    name
      .replace(/^(claude-[a-z]+-\d+)-(\d{1,2})(?=-|\[|$)/i, "$1.$2")
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

export function normalizeModelSlug(
  model: string | null | undefined,
  provider: ProviderDriverKind = DEFAULT_PROVIDER_DRIVER_KIND,
): string | null {
  const trimmed = normalizeCustomModelSlug(model);
  if (!trimmed) {
    return null;
  }

  const aliases = MODEL_SLUG_ALIASES_BY_PROVIDER[provider] ?? {};
  const aliased = Object.prototype.hasOwnProperty.call(aliases, trimmed)
    ? aliases[trimmed]
    : undefined;
  return typeof aliased === "string" ? aliased : trimmed;
}

/** Custom model identifiers are provider-owned, so only trim them; never expand aliases. */
export function normalizeCustomModelSlug(model: string | null | undefined): string | null {
  if (typeof model !== "string") {
    return null;
  }

  return model.trim() || null;
}

export interface CustomModelDefinition {
  readonly slug: string;
  readonly name: string;
  readonly capabilities: ModelCapabilities | null;
}

const decodeCustomModelCapabilities = Schema.decodeUnknownOption(ModelCapabilities);

export function readCustomModelEntries(value: unknown): CustomModelDefinition[] {
  if (!Array.isArray(value)) return [];
  const entries: CustomModelDefinition[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const record =
      typeof raw === "string"
        ? { slug: raw }
        : raw !== null && typeof raw === "object"
          ? (raw as { slug?: unknown; name?: unknown; capabilities?: unknown })
          : null;
    if (!record) continue;
    const slug = normalizeCustomModelSlug(typeof record.slug === "string" ? record.slug : null);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const name =
      (typeof record.name === "string" ? normalizeCustomModelSlug(record.name) : null) ?? slug;
    const capabilities =
      record.capabilities === undefined || record.capabilities === null
        ? null
        : Option.getOrNull(decodeCustomModelCapabilities(record.capabilities));
    entries.push({
      slug,
      name,
      capabilities: capabilities
        ? createModelCapabilities({
            selectionSupport: capabilities.selectionSupport,
            optionDescriptors: capabilities.optionDescriptors ?? [],
          })
        : null,
    });
  }
  return entries;
}

export function toCustomModelSetting(entry: CustomModelDefinition): CustomModelSetting {
  const descriptors = entry.capabilities?.optionDescriptors ?? [];
  const selectionSupport = entry.capabilities?.selectionSupport;
  const name = entry.name !== entry.slug ? entry.name : undefined;
  if (!name && descriptors.length === 0 && selectionSupport === undefined) return entry.slug;
  return {
    slug: entry.slug,
    ...(name ? { name } : {}),
    ...(descriptors.length > 0 || selectionSupport !== undefined
      ? {
          capabilities: createModelCapabilities({
            selectionSupport,
            optionDescriptors: descriptors,
          }),
        }
      : {}),
  };
}

export function resolveSelectableModel(
  provider: ProviderDriverKind,
  value: string | null | undefined,
  options: ReadonlyArray<SelectableModelOption>,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const direct = options.find((option) => option.slug === trimmed);
  if (direct) {
    return direct.slug;
  }

  const byName = options.find((option) => option.name.toLowerCase() === trimmed.toLowerCase());
  if (byName) {
    return byName.slug;
  }

  const byAlias = options.find((option) =>
    option.aliases?.some((alias) => alias.toLowerCase() === trimmed.toLowerCase()),
  );
  if (byAlias) {
    return byAlias.slug;
  }

  const normalized = normalizeModelSlug(trimmed, provider);
  if (!normalized) {
    return null;
  }

  const resolved = options.find((option) => option.slug === normalized);
  return resolved ? resolved.slug : null;
}

function trimOrNull<T extends string>(value: T | null | undefined): T | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim() as T;
  return trimmed || null;
}

function cloneSelections(
  selections: ReadonlyArray<ProviderOptionSelection>,
): Array<ProviderOptionSelection> {
  return selections.map(cloneSelection);
}

export function createModelSelection(
  instanceId: ProviderInstanceId,
  model: string,
  options?: ReadonlyArray<ProviderOptionSelection> | null,
): ModelSelection {
  const selections = options ? cloneSelections(options) : [];
  const base: ModelSelection = {
    instanceId,
    model,
  };
  return selections.length > 0 ? { ...base, options: selections } : base;
}

/** A model picker's pick: re-picking the current model keeps its options, another model starts without any. */
export function pickModelSelection(
  current: ModelSelection | null | undefined,
  instanceId: ProviderInstanceId,
  model: string,
): ModelSelection {
  return current?.instanceId === instanceId && current.model === model
    ? current
    : createModelSelection(instanceId, model);
}

export function resolvePromptInjectedEffort(
  caps: ModelCapabilities,
  rawEffort: string | null | undefined,
): string | null {
  const trimmed = trimOrNull(rawEffort);
  if (!trimmed) return null;
  const descriptors = getProviderOptionDescriptors({ caps });
  for (const descriptor of descriptors) {
    if (descriptor.type === "select" && descriptor.promptInjectedValues?.includes(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

// Command names allow any token without a second slash.
const SLASH_COMMAND_PATTERN = /^\/[^\s/]+(?:\s|$)/u;

/**
 * Before further lines, the first line's indentation belongs to the code or outline they form, so
 * only leading blank lines go. A slash command only runs at the very start, so it is never indented.
 */
export function trimMessageText(text: string): string {
  const trimmed = text.replace(/^\s*\n/u, "").trimEnd();
  const body = trimmed.trimStart();
  return trimmed.includes("\n") && !SLASH_COMMAND_PATTERN.test(body) ? trimmed : body;
}

export function applyClaudePromptEffortPrefix(
  text: string,
  effort: string | null | undefined,
): string {
  const trimmed = trimMessageText(text);
  // Prefixing slash commands prevents Claude invocation.
  if (!trimmed || effort !== "ultrathink" || SLASH_COMMAND_PATTERN.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.trimStart().startsWith("Ultrathink:")) {
    return trimmed;
  }
  return `Ultrathink:\n${trimmed}`;
}
