import type {
  ModelCapabilities,
  ModelSelection,
  ProviderOptionDescriptor,
} from "@t3tools/contracts";

import { selectedOptionText } from "./providerOptions.ts";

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
  const value = selectedOptionText(modelSelection?.options, CODEX_CONTEXT_WINDOW_OPTION_ID);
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

/** The largest offered window for a saved size above it, such as one saved for another model. */
export function betterT3ContextWindowChoice(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
  requested: string,
): string | undefined {
  if (descriptor.id !== CODEX_CONTEXT_WINDOW_OPTION_ID) return undefined;
  const requestedTokens = Number(requested);
  const maximumChoiceTokens = Math.max(
    ...descriptor.options
      .map((option) => Number(option.id))
      .filter((tokens) => Number.isSafeInteger(tokens) && tokens > 0),
  );
  return Number.isSafeInteger(requestedTokens) &&
    requestedTokens > maximumChoiceTokens &&
    Number.isFinite(maximumChoiceTokens)
    ? String(maximumChoiceTokens)
    : undefined;
}
