import type {
  MessageId,
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  TurnItemId,
} from "@t3tools/contracts";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  frozenConversationItem,
  readFrozenForkMessages,
  withFrozenMessage,
} from "../../orchestration-v2/FrozenMessageHistory.ts";
import type { ProjectionStoreV2Error } from "../../orchestration-v2/ProjectionStore.ts";
import {
  deferWorkHistoryRows,
  encodeThreadHistoryCursor,
  selectHistoryPageFromCursor,
  THREAD_HISTORY_TURN_SNAPSHOT_ROW_LIMIT,
} from "../../orchestration-v2/threadHistoryPaging.ts";

/** A row of a fork carries the message as it was at the fork when the source edited it later. */
export interface BetterT3FrozenRow {
  readonly frozenMessage?: OrchestrationV2ConversationMessage | undefined;
}

export type BetterT3TimelineItem = Pick<
  OrchestrationV2TurnItem,
  "id" | "threadId" | "runId" | "nodeId" | "parentItemId" | "type" | "status" | "ordinal"
> & {
  readonly messageId?: MessageId;
  readonly deferredWork?: OrchestrationV2TurnItem["deferredWork"];
};

export interface BetterT3TimelineRow extends BetterT3FrozenRow {
  readonly sourceThreadId: ThreadId;
  readonly sourceItemId: TurnItemId;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
  readonly item: BetterT3TimelineItem;
  readonly synthetic?: OrchestrationV2TurnItem;
}

export interface BetterT3TimelineIndex {
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly visible: ReadonlyArray<BetterT3TimelineRow>;
}

interface ForkWindow {
  readonly rowLimit: number;
  readonly userTurnLimit?: number | undefined;
  readonly deferWork?: boolean | "work" | "turn" | undefined;
  readonly anchorItemId?: TurnItemId | undefined;
  readonly historyAnchor?: { readonly threadId: ThreadId; readonly itemId: TurnItemId } | undefined;
}

const encodeItemSources = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ threadId: Schema.String, id: Schema.String })),
  ),
);

export const betterT3FrozenItem = (
  item: OrchestrationV2TurnItem,
  row: BetterT3FrozenRow & { readonly sourceThreadId: ThreadId },
) => withFrozenMessage(item, row.frozenMessage);

/** A frozen message owns the attachments it had at the fork, not those of a later edit. */
export function betterT3FrozenAttachmentOwners(
  owners: Set<string> | undefined,
  attachmentId: string | undefined,
  rows: ReadonlyArray<BetterT3TimelineRow>,
) {
  if (owners === undefined) return;
  for (const { frozenMessage, sourceThreadId, sourceItemId } of rows) {
    if (frozenMessage === undefined) continue;
    const key = `${sourceThreadId}:${sourceItemId}`;
    if (frozenMessage.attachments.some((attachment) => attachment.id === attachmentId))
      owners.add(key);
    else owners.delete(key);
  }
}

/**
 * Forks that start at an exact message or plan instead of at the end of a run, and messages that
 * forks keep in the version they inherited. Upstream's store knows only run forks.
 */
export const makeBetterT3ForkHistory = (upstream: {
  readonly sql: SqlClient.SqlClient;
  readonly readError: (threadId: ThreadId) => (cause: unknown) => ProjectionStoreV2Error;
  readonly decodeItem: (
    payload: string,
  ) => Effect.Effect<OrchestrationV2TurnItem, Schema.SchemaError>;
  readonly forkMarker: (input: {
    readonly targetProjection: { readonly thread: OrchestrationV2AppThread };
    readonly sourceThreadId: ThreadId;
    readonly sourceRunId: RunId;
  }) => OrchestrationV2TurnItem;
  readonly readTimelineIndex: (
    threadId: ThreadId,
    seen: ReadonlySet<ThreadId>,
    includeAttempts?: boolean,
  ) => Effect.Effect<BetterT3TimelineIndex, ProjectionStoreV2Error>;
}) => {
  const { sql, readError } = upstream;

  const frozenMessages = Effect.fn("ProjectionStore.frozenForkMessages")((threadId: ThreadId) =>
    readFrozenForkMessages(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );

  const exactForkSource = Effect.fn("ProjectionStore.readExactForkSource")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    if (
      thread.lineage.sideChat === true ||
      (thread.forkHistoryItemCount === undefined &&
        thread.forkedFrom?.type !== "run" &&
        thread.lineage.relationshipToParent !== "fork")
    )
      return null;
    const rows = yield* sql<{
      source_thread_id: string;
      message_id: string | null;
      plan_id: string | null;
      run_id: string | null;
    }>`
      SELECT source_thread_id, json_extract(payload_json, '$.sourcePoint.messageId') AS message_id,
        json_extract(payload_json, '$.sourcePoint.planId') AS plan_id,
        json_extract(payload_json, '$.sourcePoint.runId') AS run_id
      FROM orchestration_v2_projection_context_transfers
      WHERE target_thread_id = ${thread.id} AND type = 'fork'
        AND (json_extract(payload_json, '$.sourcePoint.messageId') IS NOT NULL
          OR json_extract(payload_json, '$.sourcePoint.planId') IS NOT NULL)
      ORDER BY updated_at ASC, context_transfer_id ASC LIMIT 1
    `;
    const row = rows[0];
    return row === undefined
      ? null
      : {
          sourceThreadId: ThreadId.make(row.source_thread_id),
          messageId: row.message_id,
          planId: row.plan_id,
          runId: row.run_id === null ? null : RunId.make(row.run_id),
        };
  });

  /** The position of the message or plan in the index, or -1. */
  const findBoundary = Effect.fn("ProjectionStore.findForkBoundary")(function* (
    index: BetterT3TimelineIndex,
    point: { readonly messageId?: string | null; readonly planId?: string | null },
  ) {
    if (point.messageId != null)
      return index.visible.findIndex((row) => row.item.messageId === point.messageId);
    if (point.planId == null) return -1;
    // The index holds no plan ids, so the plan's items are looked up by thread and type.
    const rows = yield* sql<{ turn_item_id: string }>`
      SELECT turn_item_id FROM orchestration_v2_projection_turn_items
      WHERE thread_id IN ${sql.in(index.threadIds)} AND type = 'proposed_plan'
        AND json_extract(payload_json, '$.planId') = ${point.planId}
    `;
    const planItems = new Set(rows.map((row) => row.turn_item_id));
    return index.visible.findIndex((row) => planItems.has(row.sourceItemId));
  });

  /** Null when the thread is no exact fork; then upstream's rules for run forks apply. */
  const timelineIndex = Effect.fn("ProjectionStore.readExactForkIndex")(function* <
    Records extends { readonly thread: OrchestrationV2AppThread },
    Row extends BetterT3TimelineRow,
  >(
    own: {
      readonly records: Records;
      readonly local: ReadonlyArray<Row>;
      readonly isVisible: (item: Row["item"]) => boolean;
    },
    seen: ReadonlySet<ThreadId>,
    includeAttempts: boolean,
  ) {
    const { thread } = own.records;
    const exactFork = yield* exactForkSource(thread);
    if (exactFork === null || seen.has(exactFork.sourceThreadId)) return null;
    const source = yield* upstream.readTimelineIndex(
      exactFork.sourceThreadId,
      new Set([...seen, thread.id]),
      includeAttempts,
    );
    const boundary = yield* findBoundary(source, exactFork);
    if (boundary < 0)
      return yield* readError(thread.id)("The exact fork history boundary is unavailable.");
    const visible: Array<BetterT3TimelineRow> = source.visible
      .slice(0, boundary + 1)
      .map((row) => ({ ...row, visibility: "inherited" }));
    if (exactFork.runId !== null) {
      const marker = upstream.forkMarker({
        targetProjection: own.records,
        sourceThreadId: exactFork.sourceThreadId,
        sourceRunId: exactFork.runId,
      });
      visible.push({
        sourceThreadId: exactFork.sourceThreadId,
        sourceItemId: marker.id,
        visibility: "synthetic",
        item: marker,
        synthetic: marker,
      });
    }
    visible.push(...own.local.filter((row) => own.isVisible(row.item)));
    return {
      records: own.records,
      threadIds: [thread.id, ...source.threadIds],
      local: own.local,
      visible,
    };
  });

  const materializeRows = Effect.fn("ProjectionStore.materializeTimelineRows")(function* (
    threadId: ThreadId,
    rows: ReadonlyArray<BetterT3TimelineRow & { readonly position: number }>,
  ) {
    const sources = yield* encodeItemSources(
      rows
        .filter((row) => row.synthetic === undefined)
        .map((row) => ({ threadId: row.sourceThreadId, id: row.sourceItemId })),
    );
    const payloads = yield* sql<{
      thread_id: string;
      turn_item_id: string;
      payload_json: string;
    }>`
      SELECT item.thread_id, item.turn_item_id, item.payload_json
      FROM orchestration_v2_projection_turn_items item JOIN json_each(${sources}) wanted
        ON item.thread_id = json_extract(wanted.value, '$.threadId') AND item.turn_item_id = json_extract(wanted.value, '$.id')
    `;
    const byIdentity = new Map(
      payloads.map((row) => [`${row.thread_id}:${row.turn_item_id}`, row.payload_json]),
    );
    return yield* Effect.forEach(rows, (row) =>
      Effect.gen(function* () {
        const payload = byIdentity.get(`${row.sourceThreadId}:${row.sourceItemId}`);
        const item =
          row.synthetic ??
          (payload === undefined
            ? yield* readError(threadId)("Fork history item is unavailable.")
            : yield* upstream.decodeItem(payload));
        return {
          position: row.position,
          visibility: row.visibility,
          sourceThreadId: row.sourceThreadId,
          sourceItemId: row.sourceItemId,
          item:
            row.item.deferredWork === undefined
              ? item
              : { ...item, deferredWork: row.item.deferredWork },
        };
      }),
    );
  });

  /** Null when the thread is no exact fork; then upstream's rules for run forks apply. */
  const projection = Effect.fn("ProjectionStore.readExactForkProjection")(function* (
    own: OrchestrationV2ThreadProjection,
    seen: ReadonlySet<ThreadId>,
    window: ForkWindow | undefined,
  ) {
    const exactFork = yield* exactForkSource(own.thread);
    if (exactFork === null || seen.has(exactFork.sourceThreadId)) return null;
    const threadId = own.thread.id;
    const index = yield* upstream.readTimelineIndex(threadId, seen, Boolean(window?.deferWork));
    const indexed = index.visible.map((row, position) => ({
      ...row,
      position,
      canonicalPosition: position,
    }));
    const historyAnchor =
      window?.historyAnchor ??
      (window?.anchorItemId === undefined ? undefined : { threadId, itemId: window.anchorItemId });
    const anchor =
      historyAnchor === undefined
        ? indexed.at(-1)
        : indexed.find(
            (row) =>
              row.sourceThreadId === historyAnchor.threadId &&
              row.sourceItemId === historyAnchor.itemId,
          );
    const candidates = window?.deferWork ? deferWorkHistoryRows(indexed) : indexed;
    const selected =
      window === undefined
        ? candidates
        : anchor === undefined || window.rowLimit === 0
          ? []
          : selectHistoryPageFromCursor({
              items: candidates,
              cursor: encodeThreadHistoryCursor({
                snapshotSequence: 0,
                sourceThreadId: anchor.sourceThreadId,
                sourceItemId: anchor.sourceItemId,
                position: anchor.position,
                inclusive: true,
              }),
              snapshotSequence: 0,
              rowEncodedBytes: () => 0,
              policy: {
                maxItems: window.rowLimit,
                maxUserTurns: window.userTurnLimit,
                maxTurnItems:
                  window.userTurnLimit === undefined
                    ? window.rowLimit
                    : THREAD_HISTORY_TURN_SNAPSHOT_ROW_LIMIT,
                maxEncodedBytes: Number.MAX_SAFE_INTEGER,
              },
            }).items;
    return {
      ...own,
      visibleTurnItems: yield* materializeRows(
        threadId,
        selected.map((row) => ({ ...row, position: row.canonicalPosition })),
      ),
    };
  });

  const freezeProjection = Effect.fn("ProjectionStore.freezeProjection")(function* (
    own: OrchestrationV2ThreadProjection,
  ) {
    const threadId = own.thread.id;
    const inheritsMessages = own.visibleTurnItems.some(
      ({ item }) =>
        (item.type === "user_message" || item.type === "assistant_message") &&
        item.threadId !== threadId,
    );
    if (!inheritsMessages) return own;
    const frozen = yield* frozenMessages(threadId);
    if (frozen.size === 0) return own;
    return {
      ...own,
      visibleTurnItems: own.visibleTurnItems.map((row) => ({
        ...row,
        item: frozenConversationItem(row.item, frozen),
      })),
    };
  });

  /** Adds each inherited row's frozen message, so every reader of the index can show it. */
  const withFrozenMessages = Effect.fn("ProjectionStore.withFrozenMessages")(function* <
    Index extends BetterT3TimelineIndex,
    E,
    R,
  >(threadId: ThreadId, read: Effect.Effect<Index, E, R>) {
    const index = yield* read;
    if (
      !index.visible.some(
        (row) => row.item.messageId !== undefined && row.sourceThreadId !== threadId,
      )
    )
      return index;
    const frozen = yield* frozenMessages(threadId).pipe(Effect.mapError(readError(threadId)));
    if (frozen.size === 0) return index;
    return {
      ...index,
      visible: index.visible.map((row) => {
        const frozenMessage =
          row.item.messageId === undefined
            ? undefined
            : frozen.get(row.sourceThreadId)?.get(row.item.messageId);
        return frozenMessage === undefined ? row : { ...row, frozenMessage };
      }),
    };
  });

  /** Attachments a fork or a not yet imported old thread still shows. */
  const attachmentIds = Effect.fn("ProjectionStore.frozenAttachmentIds")(function* (
    threadId: ThreadId,
  ) {
    const legacyReferences = yield* sql<{ id: string }>`
      SELECT DISTINCT attachment_id AS id FROM projection_attachment_references reference
      WHERE reference.thread_id = ${threadId} AND (
        NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_threads current WHERE current.thread_id = ${threadId})
        OR EXISTS (SELECT 1 FROM orchestration_v2_legacy_imports legacy WHERE legacy.thread_id = ${threadId} AND legacy.transcript_imported_at IS NULL)
      )`;
    const frozen = yield* frozenMessages(threadId);
    return [
      ...legacyReferences.map((row) => row.id),
      ...[...frozen.values()].flatMap((messages) =>
        [...messages.values()].flatMap((message) => message.attachments.map(({ id }) => id)),
      ),
    ];
  });

  return {
    frozenMessages,
    exactForkSource,
    findBoundary,
    timelineIndex,
    projection,
    freezeProjection,
    withFrozenMessages,
    attachmentIds,
  };
};

export type BetterT3ForkHistory = ReturnType<typeof makeBetterT3ForkHistory>;
