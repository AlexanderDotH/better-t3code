import type { InteractionUpdate } from "@cursor/sdk";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";

type TurnUsage = NonNullable<Extract<InteractionUpdate, { type: "turn-ended" }>["usage"]>;

interface TurnContext {
  readonly subagents: ReadonlyMap<string, unknown>;
  usage: TurnUsage | undefined;
  callUsage?: TurnUsage | undefined;
}

/** Counts the model calls of a running turn, whose usage Cursor totals only when the turn ends. */
export const makeBetterT3TurnUsage = (
  add: (total: TurnUsage | undefined, usage: TurnUsage) => TurnUsage,
) => ({
  /** True when the update changed what a running turn has used. */
  count: (context: TurnContext, update: InteractionUpdate) => {
    if (update.type === "model-call-completed") {
      context.callUsage = add(context.callUsage, update.usage);
      return true;
    }
    if (update.type === "turn-ended") {
      if (update.usage === undefined && context.callUsage !== undefined)
        context.usage = add(context.usage, context.callUsage);
      context.callUsage = undefined;
    }
    return false;
  },
  turnTokenUsage: (turn: {
    readonly context: TurnContext;
    readonly status: OrchestrationV2ProviderTurn["status"];
    readonly completedAt: DateTime.Utc | null;
  }): Pick<OrchestrationV2ProviderTurn, "turnTokenUsage"> => {
    const { usage: settled, callUsage } = turn.context;
    const usage = callUsage === undefined ? settled : add(settled, callUsage);
    if (usage === undefined) return {};
    return {
      turnTokenUsage: {
        usageScope: "main_agent",
        usageStatus:
          turn.completedAt !== null && turn.status === "completed" ? "complete" : "partial",
        // Cursor's inputTokens already include cache reads and writes.
        inputTokens: usage.inputTokens,
        cachedInputTokens: usage.cacheReadTokens,
        cacheCreationTokens: usage.cacheWriteTokens,
        outputTokens: usage.outputTokens,
        ...(usage.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens }),
        hasSubagents: turn.context.subagents.size > 0,
      },
    };
  },
});
