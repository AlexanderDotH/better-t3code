import type { SubagentUsage } from "../state/subagentRuntime.ts";

export interface SubagentUsageSummary {
  readonly totalTokens: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** Sums only counters a provider actually reported, so the UI never presents an inferred split. */
export function summarizeSubagentUsage(
  usages: ReadonlyArray<SubagentUsage | null | undefined>,
): SubagentUsageSummary {
  let totalTokens = 0;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  for (const usage of usages) {
    if (!usage) continue;
    totalTokens += usage.totalTokens;
    if (usage.inputTokens !== undefined) {
      inputTokens = (inputTokens ?? 0) + usage.inputTokens;
    }
    if (usage.outputTokens !== undefined) {
      outputTokens = (outputTokens ?? 0) + usage.outputTokens;
    }
  }

  return {
    totalTokens,
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

export function formatSubagentTokenCount(totalTokens: number): string {
  if (totalTokens < 1000) {
    return `${totalTokens}`;
  }
  if (totalTokens < 1_000_000) {
    const value = totalTokens / 1000;
    return `${value >= 100 ? Math.round(value) : value.toFixed(1)}k`;
  }
  return `${(totalTokens / 1_000_000).toFixed(1)}M`;
}
