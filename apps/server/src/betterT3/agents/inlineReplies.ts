import type {
  InlineReplyPage,
  OrchestrationV2TurnItem,
  ProjectId as ProjectIdType,
  RunId,
} from "@t3tools/contracts";
import {
  InlineReplyRow,
  MessageId,
  NonNegativeInt,
  ProjectId,
  SubagentId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import type { ProjectionStoreV2Error } from "../../orchestration-v2/ProjectionStore.ts";
import { projectTurnItemForWire, truncateDetail } from "../../orchestration-v2/WireProjection.ts";

const INLINE_REPLY_PAGE_ROWS = 48;
const INLINE_REPLY_PAGE_BYTES = 1_000_000;
const INLINE_REPLY_REMOVE_ROWS = 128;
// Clients show one line of it; the rest is room for markup the preview strips.
const INLINE_REPLY_QUESTION_CHARS = 1_000;
const InlineReplyCursor = Schema.fromJsonString(
  Schema.Tuple([Schema.String, ThreadId, NonNegativeInt, TurnItemId]),
);
const decodeInlineReplyCursor = Schema.decodeUnknownEffect(InlineReplyCursor);
const encodeInlineReplyCursor = Schema.encodeSync(InlineReplyCursor);
const encodeInlineReplyRow = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(InlineReplyRow)),
);

export interface BetterT3InlineReplyReads {
  readonly getInlineReplyScope: (
    threadId: ThreadId,
  ) => Effect.Effect<
    { readonly projectId: ProjectIdType; readonly childThreadIds: ReadonlyArray<ThreadId> } | null,
    ProjectionStoreV2Error
  >;
  readonly getInlineReplyPage: (input: {
    readonly threadId: ThreadId;
    readonly before?: string;
  }) => Effect.Effect<InlineReplyPage, ProjectionStoreV2Error>;
  readonly listPendingInlineReplyTranscripts: (input: {
    readonly threadId: ThreadId;
    readonly after?: ThreadId;
  }) => Effect.Effect<ReadonlyArray<ThreadId>, ProjectionStoreV2Error>;
  readonly getInlineReplyRow: (input: {
    readonly threadId: ThreadId;
    readonly childThreadId: ThreadId;
    readonly itemId: TurnItemId;
  }) => Effect.Effect<InlineReplyRow | null, ProjectionStoreV2Error>;
  readonly listRemovedInlineReplyMessages: (input: {
    readonly threadId: ThreadId;
    readonly childThreadId: ThreadId;
    readonly runId?: RunId;
    readonly after?: MessageId;
  }) => Effect.Effect<ReadonlyArray<MessageId>, ProjectionStoreV2Error>;
}

/** The orchestrator passes these reads on as they are. */
export const betterT3InlineReplyReads = ({
  getInlineReplyScope,
  getInlineReplyPage,
  listPendingInlineReplyTranscripts,
  getInlineReplyRow,
  listRemovedInlineReplyMessages,
}: BetterT3InlineReplyReads): BetterT3InlineReplyReads => ({
  getInlineReplyScope,
  getInlineReplyPage,
  listPendingInlineReplyTranscripts,
  getInlineReplyRow,
  listRemovedInlineReplyMessages,
});

function capInlineReplyRowForWire(row: InlineReplyRow, maxBytes: number): InlineReplyRow {
  const { item } = row.row;
  const compact = {
    ...item,
    text: truncateDetail(item.text) ?? "",
    ...(item.replyTo === undefined
      ? {}
      : { replyTo: { ...item.replyTo, text: truncateDetail(item.replyTo.text) ?? "" } }),
  };
  const abbreviated = { ...row, row: { ...row.row, item: compact } };
  if (Buffer.byteLength(JSON.stringify(abbreviated), "utf8") <= maxBytes) return abbreviated;

  const attachments = compact.attachments?.map((attachment) => {
    if (!("source" in attachment)) return attachment;
    const { source: _source, ...reference } = attachment;
    return reference;
  });
  return {
    ...row,
    row: {
      ...row.row,
      item:
        compact.type === "user_message"
          ? {
              ...compact,
              context: undefined,
              workflowScript: undefined,
              attachments: attachments ?? [],
            }
          : { ...compact, ...(attachments === undefined ? {} : { attachments }) },
    },
  };
}

/** The replies that answer a message of a thread live in child threads of their own. */
export const makeBetterT3InlineReplies = (upstream: {
  readonly sql: SqlClient.SqlClient;
  readonly readError: (threadId: ThreadId) => (cause: unknown) => ProjectionStoreV2Error;
  readonly requireThread: (
    threadId: ThreadId,
  ) => Effect.Effect<void, ProjectionStoreV2Error | SqlError>;
  readonly decodeItem: (
    payload: string,
  ) => Effect.Effect<OrchestrationV2TurnItem, Schema.SchemaError>;
}): BetterT3InlineReplyReads => {
  const { sql, readError, requireThread, decodeItem } = upstream;
  const visibleConversationRun = sql`
    (run.status IS NULL OR run.status <> 'rolled_back')
    AND NOT (item.type = 'user_message'
      AND json_extract(item.payload_json, '$.inputIntent') IS 'queued_turn'
      AND run.status IS 'cancelled')
  `;
  const inlineReplyChildLink = sql`child.project_id = parent.project_id
    AND child.thread_id <> parent.thread_id
    AND json_extract(child.payload_json, '$.messageReply.sourceThreadId') = parent.thread_id`;
  const replyChildren = (threadId: ThreadId) => sql`
    FROM orchestration_v2_projection_threads AS parent
    JOIN orchestration_v2_projection_threads AS child ON ${inlineReplyChildLink}
    WHERE parent.thread_id = ${threadId} AND parent.deleted_at IS NULL
  `;
  const getInlineReplyScope: BetterT3InlineReplyReads["getInlineReplyScope"] = Effect.fn(
    "ProjectionStore.getInlineReplyScope",
  )(
    function* (threadId) {
      const rows = yield* sql<{
        readonly project_id: string;
        readonly child_thread_id: string | null;
      }>`
        SELECT parent.project_id, child.thread_id AS child_thread_id
        FROM orchestration_v2_projection_threads AS parent
        LEFT JOIN orchestration_v2_projection_threads AS child
          ON ${inlineReplyChildLink} AND child.deleted_at IS NULL
        WHERE parent.thread_id = ${threadId} AND parent.deleted_at IS NULL
      `;
      const [parent] = rows;
      return parent === undefined
        ? null
        : {
            projectId: ProjectId.make(parent.project_id),
            childThreadIds: rows.flatMap(({ child_thread_id }) =>
              child_thread_id === null ? [] : [ThreadId.make(child_thread_id)],
            ),
          };
    },
    (effect, threadId) => effect.pipe(Effect.mapError(readError(threadId))),
  );
  const inlineReplyCreatedAt = sql`COALESCE(message.created_at,
    json_extract(item.payload_json, '$.startedAt'), child.created_at)`;
  const readInlineReplyItems = (
    threadId: ThreadId,
    filter: Statement.Fragment,
    limit: number,
  ) => sql<{
    readonly thread_id: string;
    readonly reply_topic_id: string;
    readonly created_at: string;
    readonly ordinal: number;
    readonly turn_item_id: string;
    readonly payload_json: string | null;
    readonly question_id: string | null;
    readonly question_text: string | null;
  }>`
    WITH children AS (
      SELECT child.thread_id, child.created_at,
        json_extract(child.payload_json, '$.messageReply.replyTopicId') AS reply_topic_id
      ${replyChildren(threadId)} AND child.deleted_at IS NULL
    ), selected AS (
      SELECT child.thread_id, child.reply_topic_id, item.ordinal, item.turn_item_id,
        ${inlineReplyCreatedAt} AS created_at,
        item.rowid AS item_rowid
      FROM children AS child
      JOIN orchestration_v2_projection_turn_items AS item ON item.thread_id = child.thread_id
      LEFT JOIN orchestration_v2_projection_messages AS message ON message.thread_id = item.thread_id
        AND message.message_id = json_extract(item.payload_json, '$.messageId')
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
      WHERE item.type IN ('user_message', 'assistant_message')
        AND ${visibleConversationRun} ${filter}
      ORDER BY created_at DESC, child.thread_id DESC, item.ordinal DESC, item.turn_item_id DESC
      LIMIT ${limit}
    )
    SELECT selected.thread_id, selected.reply_topic_id, selected.created_at, selected.ordinal,
      selected.turn_item_id, CASE WHEN ROW_NUMBER() OVER newest = 1 OR
        SUM(length(CAST(item.payload_json AS BLOB))) OVER newest <= ${INLINE_REPLY_PAGE_BYTES}
        THEN item.payload_json END AS payload_json,
      json_extract(question.payload_json, '$.messageId') AS question_id,
      substr(json_extract(question.payload_json, '$.text'), 1, ${INLINE_REPLY_QUESTION_CHARS})
        AS question_text
    FROM selected
    JOIN orchestration_v2_projection_turn_items AS item ON item.rowid = selected.item_rowid
    LEFT JOIN orchestration_v2_projection_turn_items AS question
      ON item.type = 'assistant_message' AND question.rowid = (
        SELECT item.rowid FROM orchestration_v2_projection_turn_items AS item
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
        WHERE item.thread_id = selected.thread_id AND item.type = 'user_message'
          AND item.ordinal < selected.ordinal
          AND json_extract(item.payload_json, '$.createdBy') IS 'user'
          AND ${visibleConversationRun}
        ORDER BY item.ordinal DESC, item.turn_item_id DESC
        LIMIT 1
      )
    WINDOW newest AS (ORDER BY selected.created_at DESC, selected.thread_id DESC,
      selected.ordinal DESC, selected.turn_item_id DESC)
    ORDER BY selected.created_at DESC, selected.thread_id DESC, selected.ordinal DESC,
      selected.turn_item_id DESC
  `;

  const materializeInlineReplyRow = Effect.fn("ProjectionStore.materializeInlineReplyRow")(
    function* (
      record: Effect.Success<ReturnType<typeof readInlineReplyItems>>[number],
    ): Effect.fn.Return<
      { readonly row: InlineReplyRow; readonly encodedBytes: number } | null,
      Schema.SchemaError | ProjectionStoreV2Error
    > {
      if (record.payload_json === null) return null;
      const item = projectTurnItemForWire(yield* decodeItem(record.payload_json));
      if (item.type !== "user_message" && item.type !== "assistant_message") return null;
      const threadId = ThreadId.make(record.thread_id);
      const replyTopicId = SubagentId.make(record.reply_topic_id);
      const row: InlineReplyRow = {
        threadId,
        replyTopicId,
        createdAt: record.created_at,
        row: {
          position: record.ordinal,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: item.id,
          // Topics interleave with the main chat, so an answer names the question it belongs to.
          item:
            item.type === "assistant_message" &&
            item.replyTo === undefined &&
            record.question_id !== null
              ? {
                  ...item,
                  replyTo: {
                    messageId: MessageId.make(record.question_id),
                    replyTopicId,
                    role: "user",
                    text: record.question_text ?? "",
                  },
                }
              : item,
        },
      };
      const encodedBytes = Buffer.byteLength(yield* encodeInlineReplyRow(row), "utf8");
      if (encodedBytes <= INLINE_REPLY_PAGE_BYTES) return { row, encodedBytes };

      const capped = capInlineReplyRowForWire(row, INLINE_REPLY_PAGE_BYTES);
      const cappedBytes = Buffer.byteLength(yield* encodeInlineReplyRow(capped), "utf8");
      if (cappedBytes > INLINE_REPLY_PAGE_BYTES)
        return yield* readError(threadId)("Inline reply metadata exceeds the payload limit.");
      return { row: capped, encodedBytes: cappedBytes };
    },
  );

  const getInlineReplyPage: BetterT3InlineReplyReads["getInlineReplyPage"] = Effect.fn(
    "ProjectionStore.getInlineReplyPage",
  )(
    function* ({ threadId, before }) {
      const cursor =
        before === undefined
          ? undefined
          : yield* decodeInlineReplyCursor(Buffer.from(before, "base64url").toString("utf8"));
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* requireThread(threadId);
          const [snapshot] = yield* sql<{ readonly sequence: number }>`
            SELECT COALESCE(MAX(sequence), 0) AS sequence FROM orchestration_events
            WHERE application_event_version = 2 AND aggregate_kind = 'thread'
          `;
          const candidates = yield* readInlineReplyItems(
            threadId,
            cursor === undefined
              ? sql``
              : sql`AND (${inlineReplyCreatedAt}, child.thread_id, item.ordinal, item.turn_item_id)
                  < (${cursor[0]}, ${cursor[1]}, ${cursor[2]}, ${cursor[3]})`,
            INLINE_REPLY_PAGE_ROWS + 1,
          );
          const rows: InlineReplyRow[] = [];
          let bytes = 0;
          for (const candidate of candidates.slice(0, INLINE_REPLY_PAGE_ROWS)) {
            const entry = yield* materializeInlineReplyRow(candidate);
            if (entry === null) break;
            bytes += entry.encodedBytes + 1;
            if (rows.length > 0 && bytes > INLINE_REPLY_PAGE_BYTES) break;
            rows.push(entry.row);
          }
          const oldest = rows.at(-1);
          const nextCursor =
            oldest !== undefined && candidates.length > rows.length
              ? Buffer.from(
                  encodeInlineReplyCursor([
                    oldest.createdAt,
                    oldest.threadId,
                    oldest.row.position,
                    oldest.row.sourceItemId,
                  ]),
                  "utf8",
                ).toString("base64url")
              : null;
          return { rows: rows.reverse(), nextCursor, snapshotSequence: snapshot?.sequence ?? 0 };
        }),
      );
    },
    (effect, input) => effect.pipe(Effect.mapError(readError(input.threadId))),
  );

  const listPendingInlineReplyTranscripts: BetterT3InlineReplyReads["listPendingInlineReplyTranscripts"] =
    Effect.fn("ProjectionStore.listPendingInlineReplyTranscripts")(
      function* ({ threadId, after }) {
        const rows = yield* sql<{ readonly thread_id: string }>`
          SELECT child.thread_id ${replyChildren(threadId)}
            AND child.deleted_at IS NULL AND EXISTS (
              SELECT 1 FROM orchestration_v2_legacy_imports AS legacy
              WHERE legacy.thread_id = child.thread_id AND legacy.transcript_imported_at IS NULL
            )
          ${after === undefined ? sql`` : sql`AND child.thread_id > ${after}`}
          ORDER BY child.thread_id
          LIMIT ${INLINE_REPLY_PAGE_ROWS}
        `;
        return rows.map((row) => ThreadId.make(row.thread_id));
      },
      (effect, input) => effect.pipe(Effect.mapError(readError(input.threadId))),
    );

  const getInlineReplyRow: BetterT3InlineReplyReads["getInlineReplyRow"] = Effect.fn(
    "ProjectionStore.getInlineReplyRow",
  )(
    function* ({ threadId, childThreadId, itemId }) {
      const [record] = yield* readInlineReplyItems(
        threadId,
        sql`AND child.thread_id = ${childThreadId} AND item.turn_item_id = ${itemId}`,
        1,
      );
      return record === undefined
        ? null
        : ((yield* materializeInlineReplyRow(record))?.row ?? null);
    },
    (effect, input) => effect.pipe(Effect.mapError(readError(input.threadId))),
  );

  const listRemovedInlineReplyMessages: BetterT3InlineReplyReads["listRemovedInlineReplyMessages"] =
    Effect.fn("ProjectionStore.listRemovedInlineReplyMessages")(
      function* ({ threadId, childThreadId, runId, after }) {
        const [child] = yield* sql<{ readonly deleted_at: string | null }>`
          SELECT child.deleted_at ${replyChildren(threadId)}
          AND child.thread_id = ${childThreadId}
        `;
        if (child === undefined || (runId === undefined && child.deleted_at === null)) return [];
        const rows = yield* sql<{ readonly message_id: string }>`
          SELECT DISTINCT json_extract(item.payload_json, '$.messageId') AS message_id
          FROM orchestration_v2_projection_turn_items AS item
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
          WHERE item.thread_id = ${childThreadId} AND item.type IN ('user_message', 'assistant_message')
            ${runId === undefined ? sql`` : sql`AND item.run_id = ${runId} AND NOT (${visibleConversationRun})`}
            ${after === undefined ? sql`` : sql`AND message_id > ${after}`}
          ORDER BY message_id
          LIMIT ${INLINE_REPLY_REMOVE_ROWS}
        `;
        return rows.map((row) => MessageId.make(row.message_id));
      },
      (effect, input) => effect.pipe(Effect.mapError(readError(input.threadId))),
    );

  return {
    getInlineReplyScope,
    getInlineReplyPage,
    listPendingInlineReplyTranscripts,
    getInlineReplyRow,
    listRemovedInlineReplyMessages,
  };
};
