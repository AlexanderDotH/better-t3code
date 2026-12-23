import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";

interface OpenCodeTurnUsage {
  readonly partIds: ReadonlySet<string>;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly hasSubagents: boolean;
}

/** What a turn that still runs has used so far. The final report replaces it. */
export const betterT3RunningUsage = (usage: OpenCodeTurnUsage, isRunning: boolean) =>
  isRunning && usage.partIds.size > 0
    ? {
        turnTokenUsage: {
          usageScope: "main_agent" as const,
          usageStatus: "partial" as const,
          inputTokens: usage.inputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          cacheCreationTokens: usage.cacheCreationTokens,
          outputTokens: usage.outputTokens,
          reasoningTokens: usage.reasoningTokens,
          hasSubagents: usage.hasSubagents,
        },
      }
    : {};

/** The same for OpenCode 2, whose adapter counts finished steps. */
export const withBetterT3RunningUsage = (
  providerTurn: OrchestrationV2ProviderTurn,
  finishedSteps: number,
  usage: () => NonNullable<OrchestrationV2ProviderTurn["turnTokenUsage"]>,
): OrchestrationV2ProviderTurn =>
  providerTurn.completedAt === null && finishedSteps > 0
    ? { ...providerTurn, turnTokenUsage: usage() }
    : providerTurn;
