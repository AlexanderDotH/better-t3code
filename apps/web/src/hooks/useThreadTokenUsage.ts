import { projectedSubagentsToRuntime } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { useDeferredValue } from "react";
import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { summarizeThreadTokenUsage } from "@t3tools/client-runtime/thread-token-usage";

export function useThreadTokenUsage(threadKey: string, projection: ThreadStructure | null) {
  const input = { threadKey, projection };
  const deferred = useDeferredValue<typeof input | null>(input, null);
  const projectionForUsage = deferred?.threadKey === threadKey ? deferred.projection : null;
  if (!projectionForUsage) return undefined;
  const providerThread =
    projectionForUsage.providerThreads.find(
      (thread) => thread.id === projectionForUsage.thread.activeProviderThreadId,
    ) ?? null;
  const liveUsage = latestProviderTurnTokenUsage(
    keptProviderTurns(projectionForUsage),
    projectionForUsage,
    providerThread,
  );
  return summarizeThreadTokenUsage(
    deriveLatestContextWindowSnapshot(
      projectionForUsage.visibleTurnItems,
      liveUsage,
      providerThread,
    ),
    projectedSubagentsToRuntime(projectionForUsage.subagents),
  );
}
