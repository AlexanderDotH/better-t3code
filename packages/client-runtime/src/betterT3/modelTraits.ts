import type {
  ModelSelection,
  ProviderDriverKind,
  ProviderOptionDescriptor,
  ServerProviderModel,
} from "@t3tools/contracts";
import { isAutoReasoningEnabled, isSummarizedProviderOption } from "@t3tools/shared/model";
import { type M, msg } from "gt-i18n";

const MAX_EFFORT_BARS = 7;

export function getCodexDaybreakAvailability(
  models: ReadonlyArray<ServerProviderModel>,
  model: string | null | undefined,
) {
  const supportedModels = models.filter((candidate) =>
    candidate.capabilities?.optionDescriptors?.some(
      (descriptor) => descriptor.id === "daybreak" && descriptor.type === "boolean",
    ),
  );
  return {
    supported: supportedModels.some((candidate) => candidate.slug === model),
    supportedModels,
  };
}

// Max, Ultra, Default and workflow levels retain their names.
const NAMED_LEVELS = new Set(["ultracode", "max", "default", "ultra"]);
const OFF_LEVELS = new Set(["off", "none"]);

export function resolveEffortGlyph(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
  current: string | null,
) {
  const special = new Set([...(descriptor.promptInjectedValues ?? []), ...NAMED_LEVELS]);
  const listed = descriptor.options.filter((option) => !special.has(option.id));
  if (listed.length < 2 || listed.length > MAX_EFFORT_BARS || current === null) return null;
  // ACP agents may list levels high to low; an off level last marks that order.
  const levels = OFF_LEVELS.has(listed.at(-1)!.id) ? [...listed].reverse() : listed;
  const startsAtOff = OFF_LEVELS.has(levels[0]!.id);
  const count = startsAtOff ? levels.length - 1 : levels.length;
  if (special.has(current)) {
    const label = descriptor.options.find((option) => option.id === current)?.label ?? current;
    return { count, filled: count, special: label, label };
  }
  const index = levels.findIndex((option) => option.id === current);
  if (index < 0) return null;
  return {
    count,
    filled: startsAtOff ? index : index + 1,
    special: null,
    label: levels[index]!.label,
  };
}

export function effortBarHeights(count: number, maxBar: number): number[] {
  const step = Math.max(1, Math.round(maxBar / 2 / Math.max(count - 1, 1)));
  return Array.from({ length: count }, (_, index) => maxBar - (count - 1 - index) * step);
}

export interface BetterT3TraitsInput {
  provider?: ProviderDriverKind | null | undefined;
  autoReasoningEnabled?: boolean | undefined;
  autoReasoningEffort?: string | null | undefined;
  autoLabel?: string | undefined;
}

export const betterT3SummarizedOptions = (descriptors: ReadonlyArray<ProviderOptionDescriptor>) =>
  descriptors.filter(isSummarizedProviderOption);

/** Undefined leaves the label to the caller; an empty one hides the option. */
export function betterT3TraitLabel(
  input: BetterT3TraitsInput & { readonly modelSelection?: ModelSelection | null },
  descriptor: ProviderOptionDescriptor,
  resolve: M,
): string | undefined {
  if (
    (input.provider === undefined || input.provider === "codex") &&
    descriptor.id === "daybreak" &&
    descriptor.type === "boolean"
  ) {
    return descriptor.currentValue === true ? descriptor.label : "";
  }
  const autoReasoning =
    input.provider === "codex" &&
    (input.autoReasoningEnabled ?? isAutoReasoningEnabled(input.modelSelection));
  if (!autoReasoning || descriptor.id !== "reasoningEffort" || descriptor.type !== "select") {
    return undefined;
  }
  const autoLabel = input.autoLabel ?? resolve(msg("Auto"));
  const resolved = descriptor.options.find((option) => option.id === input.autoReasoningEffort);
  return resolved === undefined ? autoLabel : `${autoLabel} · ${resolved.label}`;
}
