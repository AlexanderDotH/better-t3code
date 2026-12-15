import type { ProviderAdapterV2Event } from "@t3tools/provider-core/server/ProviderAdapter";
import {
  ESTIMATED_CHARACTERS_PER_TOKEN,
  generatedTurnItemCharacters,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
  type ProviderTurnId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const SETTLED_ITEM_STATUSES = new Set(["completed", "failed", "cancelled", "interrupted"]);

function blocksGeneration(item: OrchestrationV2TurnItem): boolean {
  switch (item.type) {
    case "command_execution":
    case "file_change":
    case "dynamic_tool":
    case "web_search":
    case "file_search":
    case "subagent":
    case "approval_request":
    case "user_input_request":
      return true;
    default:
      return false;
  }
}

interface TurnStats {
  readonly characters: Map<string, number>;
  totalCharacters: number;
  /** Open tool runs and requests; while any is open the model is not generating. */
  readonly waiting: Set<string>;
  /** Waits seen once; a later update for them never reopens one. */
  readonly seenWaits: Set<string>;
  waitingSince: number;
  /** End of the wait time already counted, so a late wait is not counted twice. */
  waitedUntil: number;
  waitedMs: number;
}

function makeStats(): TurnStats {
  return {
    characters: new Map(),
    totalCharacters: 0,
    waiting: new Set(),
    seenWaits: new Set(),
    waitingSince: 0,
    waitedUntil: 0,
    waitedMs: 0,
  };
}

function openWait(stats: TurnStats, id: string, at: number) {
  if (stats.seenWaits.has(id)) return;
  stats.seenWaits.add(id);
  const start = Math.max(at, stats.waitedUntil);
  stats.waitingSince = stats.waiting.size === 0 ? start : Math.min(stats.waitingSince, start);
  stats.waiting.add(id);
}

function endWaiting(stats: TurnStats, at: number) {
  stats.waitedMs += Math.max(0, at - stats.waitingSince);
  stats.waitedUntil = Math.max(stats.waitedUntil, at);
}

function closeWait(stats: TurnStats, id: string, at: number) {
  if (stats.waiting.delete(id) && stats.waiting.size === 0) endWaiting(stats, at);
}

function recordWait(
  stats: TurnStats,
  id: string,
  open: boolean,
  startedAt: number,
  settledAt: number,
) {
  if (open) return openWait(stats, id, startedAt);
  if (stats.waiting.has(id)) return closeWait(stats, id, settledAt);
  if (stats.seenWaits.has(id)) return;
  // First seen already settled: count the interval once, after what is already counted.
  openWait(stats, id, startedAt);
  closeWait(stats, id, settledAt);
}

/**
 * Generation time excludes every interval with an open tool, approval or user input. Adapters open
 * tool items after the model wrote the call, so argument streaming still counts. Model output
 * during a wait means the work runs in the background, so that output ends the wait.
 */
export function makeResponseMetricsTracker() {
  const turns = new Map<ProviderTurnId, OrchestrationV2ProviderTurn>();
  const statsByTurn = new Map<ProviderTurnId, TurnStats>();
  const statsFor = (turnId: ProviderTurnId) => {
    let stats = statsByTurn.get(turnId);
    if (stats === undefined) {
      stats = makeStats();
      statsByTurn.set(turnId, stats);
    }
    return stats;
  };

  const measured = (turn: OrchestrationV2ProviderTurn, atMs: number) => {
    if (turn.startedAt == null) return {};
    const stats = statsFor(turn.id);
    const startedAt = DateTime.toEpochMillis(turn.startedAt);
    const end = turn.completedAt == null ? atMs : DateTime.toEpochMillis(turn.completedAt);
    const waiting = stats.waiting.size === 0 ? 0 : Math.max(0, end - stats.waitingSince);
    return {
      generationDurationMs: Math.max(0, Math.round(end - startedAt - stats.waitedMs - waiting)),
      ...(stats.totalCharacters === 0
        ? {}
        : {
            estimatedOutputTokens: Math.ceil(
              stats.totalCharacters / ESTIMATED_CHARACTERS_PER_TOKEN,
            ),
          }),
    };
  };

  const trackItem = (turnId: ProviderTurnId, item: OrchestrationV2TurnItem, nowMs: number) => {
    const stats = statsFor(turnId);
    const characters = generatedTurnItemCharacters(item);
    const previous = stats.characters.get(item.id) ?? 0;
    const grew = characters > previous;
    if (grew) {
      stats.characters.set(item.id, characters);
      stats.totalCharacters += characters - previous;
    }
    if (blocksGeneration(item)) {
      const open = !SETTLED_ITEM_STATUSES.has(item.status);
      // A wait runs from when its event arrives to when it settles: some adapters stamp every
      // item with the turn's start. An item first seen settled only has its own timestamps.
      const live = open || stats.waiting.has(item.id);
      recordWait(
        stats,
        item.id,
        open,
        live ? nowMs : DateTime.toEpochMillis(item.startedAt ?? item.updatedAt),
        live ? nowMs : DateTime.toEpochMillis(item.completedAt ?? item.updatedAt),
      );
    } else if (grew && stats.waiting.size > 0) {
      endWaiting(stats, nowMs);
      stats.waiting.clear();
    }
    return characters;
  };

  return (event: ProviderAdapterV2Event, nowMs: number): ReadonlyArray<ProviderAdapterV2Event> => {
    if (event.type === "provider_turn.updated") {
      const previous = turns.get(event.providerTurn.id);
      const tracked = previous?.responseMetrics?.timeToFirstTokenMs;
      const reported = event.providerTurn.responseMetrics?.timeToFirstTokenMs;
      const metrics = {
        ...previous?.responseMetrics,
        ...measured(event.providerTurn, nowMs),
        ...event.providerTurn.responseMetrics,
        // An adapter may time only the first text; an earlier tool call is the first output.
        ...(tracked !== undefined && reported !== undefined
          ? { timeToFirstTokenMs: Math.min(tracked, reported) }
          : {}),
      };
      const turn =
        Object.keys(metrics).length === 0
          ? event.providerTurn
          : { ...event.providerTurn, responseMetrics: metrics };
      turns.set(turn.id, turn);
      return turn === event.providerTurn ? [event] : [{ ...event, providerTurn: turn }];
    }
    if (event.type === "runtime_request.updated") {
      const request = event.runtimeRequest;
      if (request.providerTurnId === null) return [event];
      recordWait(
        statsFor(request.providerTurnId),
        `request:${request.id}`,
        request.status === "pending",
        DateTime.toEpochMillis(request.createdAt),
        request.resolvedAt === null ? nowMs : DateTime.toEpochMillis(request.resolvedAt),
      );
      return [event];
    }
    if (event.type !== "turn_item.updated") return [event];
    const item = event.turnItem;
    if (item.providerTurnId === null) return [event];
    const turn = turns.get(item.providerTurnId);
    if (
      trackItem(item.providerTurnId, item, nowMs) === 0 ||
      turn?.startedAt == null ||
      turn.status !== "running" ||
      turn.responseMetrics?.timeToFirstTokenMs !== undefined
    )
      return [event];
    const firstTokenAt = blocksGeneration(item) ? nowMs : DateTime.toEpochMillis(item.updatedAt);
    const updated = {
      ...turn,
      responseMetrics: {
        ...turn.responseMetrics,
        ...measured(turn, firstTokenAt),
        timeToFirstTokenMs: Math.max(0, firstTokenAt - DateTime.toEpochMillis(turn.startedAt)),
      },
    };
    turns.set(turn.id, updated);
    const { tokenUsage: _tokenUsage, ...metricsUpdate } = updated;
    return [
      {
        type: "provider_turn.updated",
        driver: event.driver,
        threadId: item.threadId,
        providerTurn: metricsUpdate,
      },
      event,
    ];
  };
}
