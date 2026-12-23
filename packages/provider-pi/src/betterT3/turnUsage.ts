import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
  ProviderDriverKind,
  ThreadId,
  TurnTokenUsage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { piRecordField, piRecordNumber, piRecordString } from "../server/rpc.ts";

/** Usage on deltas stays local; each finished message reports once. */
export const BETTER_T3_REPORTS_DELTA_USAGE: boolean = false;

/** Sum over the turn's finished assistant messages. */
export interface BetterT3PiTurnUsage {
  messages: number;
  complete: boolean;
  hasSubagents: boolean;
  inputTokens: number;
  cachedInputTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  reasoningTokens: number | undefined;
  readonly models: Set<string>;
}

export const makeBetterT3PiTurnUsage = (): BetterT3PiTurnUsage => ({
  messages: 0,
  complete: true,
  hasSubagents: false,
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: undefined,
  models: new Set(),
});

export const betterT3PiTurnUsage = (
  usage: BetterT3PiTurnUsage,
  final: boolean,
): { readonly turnTokenUsage?: TurnTokenUsage } => {
  const { messages, complete, hasSubagents, models, reasoningTokens, ...counts } = usage;
  if (messages === 0) return {};
  return {
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: final && complete ? "complete" : "partial",
      hasSubagents,
      ...(models.size === 0 ? {} : { models: [...models] }),
      ...counts,
      ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    },
  };
};

type MessageTokenUsage = Pick<
  OrchestrationV2ProviderTurnTokenUsage,
  "inputTokens" | "cachedInputTokens" | "outputTokens"
>;

const tokenCount = (usage: unknown, key: string): number | undefined => {
  const value = piRecordNumber(usage, key);
  return value === undefined ? undefined : Math.max(0, Math.trunc(value));
};

// Pi's `output` already includes `reasoning`; `totalTokens` is this request's context size.
export const betterT3PiMessageUsage = (session: {
  readonly driver: ProviderDriverKind;
  readonly emit: (event: {
    readonly type: "provider_turn.updated";
    readonly driver: ProviderDriverKind;
    readonly threadId: ThreadId;
    readonly providerTurn: OrchestrationV2ProviderTurn;
  }) => Effect.Effect<unknown>;
  readonly contextWindow: () => number | null;
  readonly messageTokenUsage: (usage: unknown) => MessageTokenUsage;
}) =>
  Effect.fnUntraced(function* (
    turn: {
      readonly turnInput: { readonly threadId: ThreadId };
      readonly providerTurn: OrchestrationV2ProviderTurn;
      readonly betterT3Usage: BetterT3PiTurnUsage;
      readonly reportedModel?: string;
      lastMessageUsage: MessageTokenUsage | undefined;
    },
    message: unknown,
  ) {
    const usage = piRecordField(message, "usage");
    const input = tokenCount(usage, "input");
    const output = tokenCount(usage, "output");
    const sum = turn.betterT3Usage;
    const stopReason = piRecordString(message, "stopReason");
    if (input === undefined || output === undefined) {
      sum.complete = false;
      return;
    }
    if (stopReason === "error" || stopReason === "aborted") sum.complete = false;
    const cachedInputTokens = tokenCount(usage, "cacheRead") ?? 0;
    const cacheCreationTokens = tokenCount(usage, "cacheWrite") ?? 0;
    const reasoning = tokenCount(usage, "reasoning");
    sum.messages += 1;
    sum.inputTokens += input + cachedInputTokens + cacheCreationTokens;
    sum.cachedInputTokens += cachedInputTokens;
    sum.cacheCreationTokens += cacheCreationTokens;
    sum.outputTokens += output;
    if (reasoning !== undefined) sum.reasoningTokens = (sum.reasoningTokens ?? 0) + reasoning;
    const provider = piRecordString(message, "provider");
    const modelId = piRecordString(message, "model");
    const messageModel = provider && modelId ? `${provider}/${modelId}` : undefined;
    if (messageModel !== undefined) sum.models.add(messageModel);
    turn.lastMessageUsage = session.messageTokenUsage(usage);
    const model = messageModel ?? turn.reportedModel;
    const usedTokens = tokenCount(usage, "totalTokens");
    const maxTokens = session.contextWindow();
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    yield* session.emit({
      type: "provider_turn.updated",
      driver: session.driver,
      threadId: turn.turnInput.threadId,
      providerTurn: {
        ...turn.providerTurn,
        ...(model === undefined ? {} : { model }),
        ...(usedTokens === undefined || usedTokens === 0 || !maxTokens
          ? {}
          : {
              tokenUsage: { usedTokens, maxTokens, ...turn.lastMessageUsage, updatedAt },
            }),
        ...betterT3PiTurnUsage(sum, false),
      },
    });
  });
