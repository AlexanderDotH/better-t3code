import {
  EventId,
  MessageId,
  MessageReplyReference,
  OrchestrationHarnessSyncState,
  type OrchestrationV2AppThread,
  StoredDeepPlanRun,
  SubagentId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type { EventSinkV2Shape } from "../../orchestration-v2/EventSink.ts";

// Part of stored ids, so it must not change.
const IMPORT_EVENT_PREFIX = "migration:v1";

export interface BetterT3LegacyThreadRow {
  readonly deep_plan_json: string | null;
  readonly harness_sync_json: string | null;
  readonly fork_json: string | null;
}

/** A reply topic's messages come from its v1 subagent, under ids made unique by its thread. */
export interface BetterT3LegacyMessageRow {
  readonly reply_to_json?: string | null;
  readonly reply_topic_id?: string | null;
  readonly source_subagent_id?: string;
  readonly source_thread_id?: string;
}

interface LegacySubagentRow {
  readonly subagent_id: string;
  readonly parent_subagent_id: string | null;
  readonly agent_name: string;
  readonly agent_started_at: string;
  readonly agent_updated_at: string;
  readonly message_reply_json: string | null;
}

const decodeDeepPlan = Schema.decodeUnknownOption(StoredDeepPlanRun);
const decodeHarnessSync = Schema.decodeUnknownOption(OrchestrationHarnessSyncState);
const decodeReply = Schema.decodeUnknownOption(MessageReplyReference);
const decodeReplyTopic = Schema.decodeUnknownOption(
  Schema.Struct({ replyTo: MessageReplyReference }),
);

function parseJson(json: string | null | undefined): unknown {
  try {
    return JSON.parse(json ?? "null");
  } catch {
    return undefined;
  }
}

const dateTimeOr = (value: string, fallback: DateTime.Utc) =>
  Option.getOrElse(DateTime.make(value), () => fallback);

export const betterT3LegacyThreadColumns = (sql: SqlClient.SqlClient) => sql`
        thread.deep_plan_json,
        thread.fork_json,
        (SELECT json_object(
          'providerInstanceId', link.provider_instance_id,
          'providerLabel', link.provider_label,
          'activity', link.activity,
          'sourceUpdatedAt', link.source_updated_at,
          'lastSyncedAt', link.last_synced_at
        ) FROM projection_harness_chat_sync_links AS link WHERE link.thread_id = thread.thread_id) AS harness_sync_json`;

export function betterT3LegacyThreadFields(
  row: BetterT3LegacyThreadRow & { readonly thread_id: string },
): Pick<OrchestrationV2AppThread, "deepPlan" | "harnessSync"> {
  const deepPlan = Option.getOrNull(decodeDeepPlan(parseJson(row.deep_plan_json)));
  return {
    deepPlan: deepPlan?.threadId === row.thread_id ? deepPlan : null,
    harnessSync: row.fork_json
      ? null
      : Option.getOrNull(decodeHarnessSync(parseJson(row.harness_sync_json))),
  };
}

function legacySubagentThreadId(sourceThreadId: string, subagentId: string) {
  return ThreadId.make(
    `${IMPORT_EVENT_PREFIX}:subagent:${encodeURIComponent(sourceThreadId)}:${encodeURIComponent(subagentId)}`,
  );
}

export const betterT3LegacyMessageId = (
  row: BetterT3LegacyMessageRow & { readonly message_id: string },
) =>
  row.source_subagent_id === undefined
    ? row.message_id
    : `${IMPORT_EVENT_PREFIX}:message:${row.message_id}`;

export function betterT3LegacyReply(row: BetterT3LegacyMessageRow) {
  const originalReply = Option.getOrUndefined(decodeReply(parseJson(row.reply_to_json)));
  const replyTo =
    originalReply?.replyTopicId && row.source_thread_id
      ? {
          ...originalReply,
          messageId: MessageId.make(
            `${IMPORT_EVENT_PREFIX}:message:${legacySubagentThreadId(row.source_thread_id, originalReply.replyTopicId)}:${originalReply.messageId}`,
          ),
        }
      : originalReply;
  return {
    ...(replyTo === undefined ? {} : { replyTo }),
    ...(row.reply_topic_id ? { replyTopicId: SubagentId.make(row.reply_topic_id) } : {}),
  };
}

export const makeBetterT3LegacyImport = <
  ThreadRow extends BetterT3LegacyThreadRow & { readonly thread_id: string },
  MessageRow extends BetterT3LegacyMessageRow,
>(upstream: {
  readonly sql: SqlClient.SqlClient;
  readonly eventSink: Pick<EventSinkV2Shape, "write">;
  readonly importedThread: (row: ThreadRow, importedAt: DateTime.Utc) => OrchestrationV2AppThread;
}) => {
  const { sql, eventSink, importedThread } = upstream;

  /** The messages of a thread made from a v1 subagent; null for every other thread. */
  const listSubagentMessages = Effect.fn("LegacyV1ThreadImporter.listSubagentMessages")(function* (
    threadId: ThreadId,
  ) {
    const mappings = yield* sql<{
      readonly source_thread_id: string;
      readonly subagent_id: string;
    }>`
      SELECT source_thread_id, subagent_id FROM orchestration_v2_legacy_subagent_threads
      WHERE thread_id = ${threadId}
    `.pipe(NodeSqliteClient.readOnly);
    const mapping = mappings[0];
    if (mapping === undefined) return null;
    return yield* sql<MessageRow>`
      SELECT ${threadId} || ':' || message_id AS message_id, ${threadId} AS thread_id,
        subagent_id AS source_subagent_id, ${mapping.source_thread_id} AS source_thread_id,
        role, text, attachments_json, context_json, reply_to_json, reply_topic_id,
        is_streaming, created_at, updated_at,
        ROW_NUMBER() OVER (ORDER BY created_at ASC, message_id ASC) AS ordinal
      FROM projection_thread_subagent_messages
      WHERE thread_id = ${mapping.source_thread_id} AND subagent_id = ${mapping.subagent_id}
        AND role IN ('user', 'assistant')
      ORDER BY created_at ASC, message_id ASC
    `.pipe(NodeSqliteClient.readOnly);
  });

  /** Creates a child thread for every v1 subagent that has none and returns how many. */
  const importSubagentThreads = Effect.fn("LegacyV1ThreadImporter.importSubagentThreads")(
    function* (now: DateTime.Utc) {
      const subagents = yield* sql<ThreadRow & LegacySubagentRow>`
        SELECT thread.*, '[]' AS pull_requests_json, NULL AS harness_sync_json,
          agent.subagent_id, agent.parent_subagent_id, agent.name AS agent_name,
          agent.started_at AS agent_started_at, agent.updated_at AS agent_updated_at,
          agent.message_reply_json
        FROM projection_thread_subagents AS agent
        JOIN projection_threads AS thread ON thread.thread_id = agent.thread_id
        WHERE NOT EXISTS (
          SELECT 1 FROM orchestration_v2_legacy_subagent_threads AS mapped
          WHERE mapped.source_thread_id = agent.thread_id AND mapped.subagent_id = agent.subagent_id
        )
        ORDER BY agent.started_at ASC, agent.subagent_id ASC
      `;
      for (const row of subagents) {
        const parent = importedThread(row, now);
        const childId = legacySubagentThreadId(row.thread_id, row.subagent_id);
        const reply = Option.getOrUndefined(decodeReplyTopic(parseJson(row.message_reply_json)));
        const child: OrchestrationV2AppThread = {
          ...parent,
          id: childId,
          title: row.agent_name,
          deepPlan: null,
          harnessSync: null,
          lineage: {
            parentThreadId:
              row.parent_subagent_id === null
                ? parent.id
                : legacySubagentThreadId(row.thread_id, row.parent_subagent_id),
            relationshipToParent: "subagent",
            rootThreadId: parent.id,
          },
          ...(reply === undefined
            ? {}
            : {
                messageReply: {
                  replyTopicId: SubagentId.make(row.subagent_id),
                  sourceThreadId: parent.id,
                  messageId: reply.replyTo.messageId,
                },
              }),
          createdAt: dateTimeOr(row.agent_started_at, parent.createdAt),
          updatedAt: dateTimeOr(row.agent_updated_at, parent.updatedAt),
        };
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* eventSink.write({
              events: [
                {
                  id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${childId}:created`),
                  type: "thread.created",
                  threadId: childId,
                  providerInstanceId: child.providerInstanceId,
                  occurredAt: child.createdAt,
                  payload: child,
                },
              ],
            });
            yield* sql`
              INSERT INTO orchestration_v2_legacy_subagent_threads (thread_id, source_thread_id, subagent_id)
              VALUES (${childId}, ${parent.id}, ${row.subagent_id})
            `;
            yield* sql`
              INSERT INTO orchestration_v2_legacy_imports
                (thread_id, source_updated_at, shell_imported_at, imported_message_count)
              VALUES (${childId}, ${row.agent_updated_at}, ${DateTime.formatIso(now)}, 0)
            `;
          }),
        );
      }
      return subagents.length;
    },
  );

  return { listSubagentMessages, importSubagentThreads };
};
