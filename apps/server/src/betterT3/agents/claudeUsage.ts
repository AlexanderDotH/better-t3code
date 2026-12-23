import type { SDKPartialAssistantMessage } from "@anthropic-ai/claude-agent-sdk";
import type { TurnTokenUsage } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { readClaudeSubagentUsage } from "../../provider/SubagentUsage.ts";

type ClaudeStreamEvent = SDKPartialAssistantMessage["event"];

/** What a running turn used so far, known before Claude's result reports the total. */
export interface BetterT3ClaudeTurnUsage {
  firstTokenAt?: DateTime.Utc;
  /** Root assistant output by message id. */
  readonly rootOutputTokens: Map<string, number>;
}

const tokenCount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;

/** Usage frames repeat a message's growing output count, so its highest value stays. */
export const recordBetterT3ClaudeOutput = (
  turn: BetterT3ClaudeTurnUsage,
  messageId: string,
  usage: { readonly output_tokens?: unknown },
) => {
  const outputTokens = tokenCount(usage.output_tokens);
  if (outputTokens === undefined) return;
  turn.rootOutputTokens.set(
    messageId,
    Math.max(outputTokens, turn.rootOutputTokens.get(messageId) ?? 0),
  );
};

const carriesOutput = (event: ClaudeStreamEvent) =>
  (event.type === "content_block_delta" &&
    ((event.delta.type === "text_delta" && event.delta.text.length > 0) ||
      (event.delta.type === "thinking_delta" && event.delta.thinking.length > 0))) ||
  (event.type === "content_block_start" &&
    ((event.content_block.type === "text" && event.content_block.text.length > 0) ||
      (event.content_block.type === "thinking" && event.content_block.thinking.length > 0)));

export const betterT3ClaudeStreamUsage = Effect.fnUntraced(function* (
  turn: BetterT3ClaudeTurnUsage & {
    readonly streamUsage: { readonly messageId: string; readonly usage: object | null } | null;
  },
  event: ClaudeStreamEvent,
) {
  if (turn.firstTokenAt === undefined && carriesOutput(event)) {
    turn.firstTokenAt = yield* DateTime.now;
  }
  if (event.type === "message_start") {
    recordBetterT3ClaudeOutput(turn, event.message.id, event.message.usage ?? {});
  } else if (event.type === "message_delta" && turn.streamUsage?.usage && event.usage != null) {
    recordBetterT3ClaudeOutput(turn, turn.streamUsage.messageId, {
      output_tokens: tokenCount(event.usage.output_tokens) ?? 0,
    });
  }
});

/** The running turn's output so far, for budgets and live counters. */
export const betterT3ClaudeRunningUsage = (
  turn: BetterT3ClaudeTurnUsage & {
    readonly subagentsByTaskId: ReadonlyMap<string, unknown>;
    readonly subagentsByToolUseId: ReadonlyMap<string, unknown>;
  },
): { readonly turnTokenUsage?: TurnTokenUsage } =>
  turn.rootOutputTokens.size === 0
    ? {}
    : {
        turnTokenUsage: {
          usageStatus: "partial",
          usageScope: "main_agent",
          outputTokens: [...turn.rootOutputTokens.values()].reduce(
            (sum, tokens) => sum + tokens,
            0,
          ),
          hasSubagents: turn.subagentsByTaskId.size > 0 || turn.subagentsByToolUseId.size > 0,
        },
      };

export const betterT3ClaudeSubagentUsage = (input: {
  readonly nativeOutcome?: unknown;
  readonly workflowFrame?: unknown;
}) => {
  const usage = readClaudeSubagentUsage(input.nativeOutcome ?? input.workflowFrame);
  return usage === undefined ? {} : { usage };
};
