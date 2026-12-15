import * as DateTime from "effect/DateTime";
import {
  ESTIMATED_CHARACTERS_PER_TOKEN,
  generatedTurnItemCharacters,
  ResponseMetricsSnapshot,
  type GeneratedTurnItemBody,
  type MessageId,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type ProviderTurnId,
  type RunAttemptId,
  type RunId,
  type TurnId,
} from "@t3tools/contracts";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { Option, Schema } from "effect";

export interface UsageActivity {
  readonly id: string;
  readonly kind: string;
  readonly tone?: string;
  readonly summary?: string;
  readonly payload: unknown;
  readonly createdAt: string;
  readonly turnId?: import("@t3tools/contracts").TurnId | null;
  readonly replyTopicId?: import("@t3tools/contracts").SubagentId;
}

const decodeSnapshot = Schema.decodeUnknownOption(ResponseMetricsSnapshot);

export interface ResponseMetrics extends ResponseMetricsSnapshot {
  readonly liveStartedAt?: number | undefined;
  readonly outputCharacters?: number;
  readonly outputCharactersByMessageId?: ReadonlyMap<MessageId, number>;
}

// Quiet projections omit streamed bodies; the message row supplies its live text.
type ResponseMetricsTurnItem = GeneratedTurnItemBody &
  Pick<OrchestrationV2TurnItem, "type" | "providerTurnId"> & {
    readonly messageId?: MessageId;
  };

// Items are immutable and shared between projections; tool inputs are serialized once.
const itemCharacters = new WeakMap<object, number>();
function cachedItemCharacters(item: ResponseMetricsTurnItem) {
  let characters = itemCharacters.get(item);
  if (characters === undefined) {
    characters = generatedTurnItemCharacters(item);
    itemCharacters.set(item, characters);
  }
  return characters;
}

export function selectResponseMetrics(
  activities: ReadonlyArray<UsageActivity>,
): ReadonlyMap<TurnId, ResponseMetricsSnapshot> {
  const snapshots = new Map<TurnId, ResponseMetricsSnapshot>();
  for (const activity of activities) {
    if (
      activity.kind !== "response.metrics" ||
      activity.turnId == null ||
      activity.replyTopicId !== undefined ||
      activity.id.startsWith("subagent:")
    )
      continue;
    const snapshot = decodeSnapshot(activity.payload);
    if (Option.isSome(snapshot)) snapshots.set(activity.turnId, snapshot.value);
  }
  return snapshots;
}

export function selectV2ResponseMetrics<Item extends ResponseMetricsTurnItem>(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerTurns"> & {
    readonly turnItems?: ReadonlyArray<Item>;
  },
): ReadonlyMap<RunId, ResponseMetrics> {
  const snapshots = new Map<RunId, ResponseMetrics>();
  const turnsByAttempt = new Map<
    RunAttemptId,
    OrchestrationV2ThreadProjection["providerTurns"][number]
  >();
  for (const turn of projection.providerTurns) {
    if (turn.runAttemptId === null) continue;
    const previous = turnsByAttempt.get(turn.runAttemptId);
    if (previous === undefined || turn.ordinal > previous.ordinal)
      turnsByAttempt.set(turn.runAttemptId, turn);
  }
  const measuredTurnIds = new Set([...turnsByAttempt.values()].map((turn) => turn.id));
  const outputByTurn = new Map<
    ProviderTurnId,
    { outputCharacters: number; outputCharactersByMessageId: Map<MessageId, number> }
  >();
  for (const item of projection.turnItems ?? []) {
    if (item.providerTurnId === null || !measuredTurnIds.has(item.providerTurnId)) continue;
    const characters = cachedItemCharacters(item);
    if (characters === 0) continue;
    let output = outputByTurn.get(item.providerTurnId);
    if (output === undefined) {
      output = { outputCharacters: 0, outputCharactersByMessageId: new Map() };
      outputByTurn.set(item.providerTurnId, output);
    }
    output.outputCharacters += characters;
    if (item.type === "assistant_message" && item.messageId !== undefined)
      output.outputCharactersByMessageId.set(item.messageId, characters);
  }
  for (const run of projection.runs) {
    if (run.activeAttemptId === null) continue;
    const turn = turnsByAttempt.get(run.activeAttemptId);
    if (turn === undefined) continue;
    const contextUsage = turn.tokenUsage;
    const tokenUsage = turn.turnTokenUsage ?? turn.responseMetrics?.tokenUsage;
    const live = run.completedAt === null && turn.completedAt === null && turn.status === "running";
    const duration =
      turn.startedAt === null || turn.completedAt === null
        ? undefined
        : Math.max(
            0,
            DateTime.toEpochMillis(turn.completedAt) - DateTime.toEpochMillis(turn.startedAt),
          );
    snapshots.set(run.id, {
      ...outputByTurn.get(turn.id),
      ...(live && turn.startedAt !== null
        ? { liveStartedAt: DateTime.toEpochMillis(turn.startedAt) }
        : {}),
      ...(duration === undefined ? {} : { responseDurationMs: duration }),
      ...(tokenUsage === undefined && contextUsage?.outputTokens !== undefined
        ? {
            tokenUsage: {
              usageScope: "main_agent" as const,
              usageStatus: "partial" as const,
              hasSubagents: false,
              outputTokens: contextUsage.outputTokens,
            },
          }
        : tokenUsage === undefined
          ? {}
          : { tokenUsage }),
      ...(contextUsage === undefined ? {} : { contextUsedTokens: contextUsage.usedTokens }),
      ...(contextUsage?.maxTokens == null || contextUsage.maxTokens === 0
        ? {}
        : { contextLimitTokens: contextUsage.maxTokens }),
      ...turn.responseMetrics,
    });
  }
  return snapshots;
}

const PREFIX = { complete: "", partial: "≥ ", estimated: "≈ " } as const;

/**
 * Complete usage is exact; otherwise the largest of the reported lower bound and estimates.
 * A reported lower bound alone may miss most of the output, so it gives no rate when settled.
 */
function outputCount(
  usage: ResponseMetricsSnapshot["tokenUsage"],
  estimates: ReadonlyArray<number | undefined>,
): {
  readonly kind: keyof typeof PREFIX;
  readonly tokens: number | undefined;
  readonly rated: boolean;
} {
  if (usage?.usageStatus === "complete")
    return { kind: "complete", tokens: usage.outputTokens, rated: true };
  const estimate = Math.max(0, ...estimates.filter((value) => value !== undefined));
  return estimate > 0 && (usage?.outputTokens === undefined || estimate > usage.outputTokens)
    ? { kind: "estimated", tokens: estimate, rated: true }
    : { kind: "partial", tokens: usage?.outputTokens, rated: estimate > 0 };
}

export function formatResponseMetrics(
  snapshot: ResponseMetrics | null,
  translator: InterfaceTranslator,
  options: {
    readonly nowMs?: number;
    readonly message?: { readonly id: MessageId; readonly text: string };
  } = {},
) {
  if (snapshot === null) return null;

  const { message, number } = translator;
  const unavailable = "–";
  const usage = snapshot.tokenUsage;
  const outputCharacters = Math.max(
    0,
    (snapshot.outputCharacters ?? 0) +
      (options.message === undefined
        ? 0
        : options.message.text.length -
          (snapshot.outputCharactersByMessageId?.get(options.message.id) ?? 0)),
  );
  const clientEstimate =
    outputCharacters > 0 ? Math.ceil(outputCharacters / ESTIMATED_CHARACTERS_PER_TOKEN) : undefined;
  const live = snapshot.liveStartedAt !== undefined;
  const output = outputCount(usage, [snapshot.estimatedOutputTokens, clientEstimate]);
  // The server measures generation time and its estimate at the same update, so a live rate
  // pairs them rather than a ticking client estimate with a duration from an older update.
  const measured =
    snapshot.generationDurationMs === undefined
      ? {
          ...output,
          duration:
            snapshot.liveStartedAt !== undefined && options.nowMs !== undefined
              ? Math.max(0, options.nowMs - snapshot.liveStartedAt)
              : snapshot.responseDurationMs,
        }
      : {
          ...outputCount(usage, [snapshot.estimatedOutputTokens]),
          duration: snapshot.generationDurationMs,
        };
  const rawRate =
    (measured.rated || live) &&
    measured.tokens !== undefined &&
    measured.duration !== undefined &&
    measured.duration > 0
      ? (measured.tokens * 1000) / measured.duration
      : null;
  // No model generates under one token a second; such a rate means output went uncounted.
  const rate = rawRate !== null && rawRate < 1 && measured.kind !== "complete" ? null : rawRate;
  const estimateExplanation = ` ${message("chat.responseMetrics.estimatedTooltip")}`;
  const timeToFirst = snapshot.timeToFirstTokenMs;
  const used = snapshot.contextUsedTokens;
  const limit = snapshot.contextLimitTokens;
  const context =
    used === undefined && limit === undefined
      ? unavailable
      : used === undefined || limit === undefined
        ? message("chat.responseMetrics.contextValueUnknown", {
            used: used === undefined ? unavailable : number(used),
            limit: limit === undefined ? unavailable : number(limit),
          })
        : message("chat.responseMetrics.contextValue", {
            used: number(used),
            limit: number(limit),
            percentage: number(used / limit, { style: "percent", maximumFractionDigits: 1 }),
          });

  return {
    speed: {
      text: message("chat.responseMetrics.speedInline", {
        speed:
          rate === null
            ? unavailable
            : `${PREFIX[measured.kind]}${number(rate, { maximumFractionDigits: 1 })}`,
      }),
      tooltip:
        message("chat.responseMetrics.speedTooltip") +
        (rate !== null && measured.kind === "estimated" ? estimateExplanation : ""),
    },
    firstToken: {
      text: message("chat.responseMetrics.firstTokenInline", {
        time:
          timeToFirst === undefined
            ? unavailable
            : message("chat.responseMetrics.seconds", {
                seconds: number(timeToFirst / 1000, { maximumFractionDigits: 2 }),
              }),
      }),
      tooltip: message("chat.responseMetrics.firstTokenTooltip"),
    },
    output: {
      text: message("chat.responseMetrics.outputInline", {
        tokens:
          output.tokens === undefined
            ? unavailable
            : `${PREFIX[output.kind]}${number(output.tokens)}`,
      }),
      tooltip:
        message("chat.responseMetrics.outputTooltip") +
        (output.kind === "estimated" ? estimateExplanation : ""),
    },
    context: {
      text: message("chat.responseMetrics.contextInline", { context }),
      tooltip: message("chat.responseMetrics.contextTooltip"),
    },
  };
}
