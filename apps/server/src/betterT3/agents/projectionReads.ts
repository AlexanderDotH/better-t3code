import type {
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
  PlanId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { frozenConversationItem } from "../../orchestration-v2/FrozenMessageHistory.ts";
import type { ProjectionStoreV2Error } from "../../orchestration-v2/ProjectionStore.ts";
import type { BetterT3ForkHistory, BetterT3TimelineIndex } from "./forkHistory.ts";
import { makeBetterT3InlineReplies, type BetterT3InlineReplyReads } from "./inlineReplies.ts";

export interface BetterT3ProjectionReads extends BetterT3InlineReplyReads {
  readonly hasRetryAssistantOutput: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId | null;
    readonly createdAt: DateTime.Utc;
    readonly afterOrdinal: number;
  }) => Effect.Effect<boolean, ProjectionStoreV2Error>;
  readonly freezeConversationItems: (
    threadId: ThreadId,
    items: ReadonlyArray<OrchestrationV2TurnItem>,
  ) => Effect.Effect<ReadonlyArray<OrchestrationV2TurnItem>, ProjectionStoreV2Error>;
  readonly getVisibleConversationMessage: (
    threadId: ThreadId,
    messageId: MessageId,
  ) => Effect.Effect<OrchestrationV2ConversationMessage | null, ProjectionStoreV2Error>;
  /** Where a fork at this message or plan ends in the thread's visible history. */
  readonly findForkBoundary: (
    threadId: ThreadId,
    point: { readonly messageId: MessageId } | { readonly planId: PlanId },
  ) => Effect.Effect<
    { readonly position: number; readonly runId: RunId | null } | null,
    ProjectionStoreV2Error
  >;
}

const onReader =
  <Args extends ReadonlyArray<unknown>, A, E, R>(
    method: (...args: Args) => Effect.Effect<A, E, R>,
  ) =>
  (...args: Args): Effect.Effect<A, E, R> =>
    method(...args).pipe(NodeSqliteClient.readOnly);

export const makeBetterT3ProjectionReads = (upstream: {
  readonly sql: SqlClient.SqlClient;
  readonly forks: BetterT3ForkHistory;
  readonly readError: (threadId: ThreadId) => (cause: unknown) => ProjectionStoreV2Error;
  readonly requireThread: (
    threadId: ThreadId,
  ) => Effect.Effect<void, ProjectionStoreV2Error | SqlError>;
  readonly decodeItem: (
    payload: string,
  ) => Effect.Effect<OrchestrationV2TurnItem, Schema.SchemaError>;
  readonly readTimelineIndex: (
    threadId: ThreadId,
    seen: ReadonlySet<ThreadId>,
  ) => Effect.Effect<BetterT3TimelineIndex, ProjectionStoreV2Error>;
  readonly readSnapshotTimelineIndex: (
    threadId: ThreadId,
    includeAttempts: boolean,
  ) => Effect.Effect<BetterT3TimelineIndex, ProjectionStoreV2Error>;
  readonly getThreadRecords: (
    threadId: ThreadId,
    fields: readonly ["messages"],
    filter: { readonly messageIds: ReadonlyArray<MessageId> },
  ) => Effect.Effect<
    { readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage> },
    ProjectionStoreV2Error
  >;
}): BetterT3ProjectionReads => {
  const { sql, forks, readError } = upstream;
  const inlineReplies = makeBetterT3InlineReplies(upstream);

  const hasRetryAssistantOutput = Effect.fn("ProjectionStore.hasRetryAssistantOutput")(function* (
    input: Parameters<BetterT3ProjectionReads["hasRetryAssistantOutput"]>[0],
  ) {
    const createdAt = DateTime.formatIso(input.createdAt);
    const rows = yield* sql<{ present: number }>`SELECT
      EXISTS(SELECT 1 FROM orchestration_v2_projection_messages
        WHERE thread_id = ${input.threadId} AND role = 'assistant'
          AND ${
            input.runId === null ? sql`created_at >= ${createdAt}` : sql`run_id = ${input.runId}`
          })
      OR EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${input.threadId} AND type = 'assistant_message'
          AND ${input.runId === null ? sql`ordinal > ${input.afterOrdinal}` : sql`run_id = ${input.runId}`}) AS present
    `.pipe(Effect.mapError(readError(input.threadId)));
    return rows[0]?.present === 1;
  });

  const freezeConversationItems = Effect.fn("ProjectionStore.freezeConversationItems")(
    function* (threadId: ThreadId, items: ReadonlyArray<OrchestrationV2TurnItem>) {
      const frozen = yield* forks.frozenMessages(threadId);
      return items.map((item) => frozenConversationItem(item, frozen));
    },
    (effect, threadId) => effect.pipe(Effect.mapError(readError(threadId))),
  );

  const getVisibleConversationMessage = Effect.fn("ProjectionStore.getVisibleConversationMessage")(
    function* (threadId: ThreadId, messageId: MessageId) {
      const index = yield* upstream.readTimelineIndex(threadId, new Set());
      const row = index.visible.find(
        (row) =>
          row.item.messageId === messageId &&
          (row.item.type === "user_message" || row.item.type === "assistant_message"),
      );
      if (!row) return null;
      const source = yield* upstream.getThreadRecords(row.sourceThreadId, ["messages"], {
        messageIds: [messageId],
      });
      const frozen = yield* forks
        .frozenMessages(threadId)
        .pipe(Effect.mapError(readError(threadId)));
      return (
        frozen.get(row.sourceThreadId)?.get(messageId) ??
        source.messages.find((message) => message.id === messageId) ??
        null
      );
    },
  );

  const findForkBoundary: BetterT3ProjectionReads["findForkBoundary"] = (threadId, point) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const index = yield* upstream.readSnapshotTimelineIndex(threadId, false);
          const position = yield* forks.findBoundary(index, point);
          const row = index.visible[position];
          return row === undefined ? null : { position, runId: row.item.runId };
        }),
      )
      .pipe(Effect.mapError(readError(threadId)));

  return {
    getInlineReplyScope: onReader(inlineReplies.getInlineReplyScope),
    getInlineReplyPage: onReader(inlineReplies.getInlineReplyPage),
    listPendingInlineReplyTranscripts: onReader(inlineReplies.listPendingInlineReplyTranscripts),
    getInlineReplyRow: onReader(inlineReplies.getInlineReplyRow),
    listRemovedInlineReplyMessages: onReader(inlineReplies.listRemovedInlineReplyMessages),
    hasRetryAssistantOutput: onReader(hasRetryAssistantOutput),
    freezeConversationItems: onReader(freezeConversationItems),
    getVisibleConversationMessage: onReader(getVisibleConversationMessage),
    findForkBoundary: onReader(findForkBoundary),
  };
};
