import type {
  OrchestrationV2AppThread,
  OrchestrationV2ThreadProjection,
  RunId,
} from "@t3tools/contracts";
import { MessageId, resolveResultlessRetryTarget } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

/** The thread fields only Better T3 shows in lists. */
export const betterT3ShellFields = (
  thread: OrchestrationV2AppThread,
  replyRetryMessageId: MessageId | undefined,
) => ({
  ...(thread.editedAppId === undefined ? {} : { editedAppId: thread.editedAppId }),
  ...(replyRetryMessageId === undefined ? {} : { replyRetryMessageId }),
  messageReply: thread.messageReply,
  deepPlan: thread.deepPlan ?? null,
  deepPlanExecution: thread.deepPlanExecution,
  fetchWorker: thread.fetchWorker,
  harnessSync: thread.harnessSync ?? null,
});

/** The question of a reply topic that ended without an answer and can be asked again. */
export function betterT3ReplyRetry(
  projection: OrchestrationV2ThreadProjection,
  latestRunId: RunId | undefined,
) {
  if (projection.thread.messageReply === undefined) return undefined;
  const retry = resolveResultlessRetryTarget(projection);
  return retry !== null && retry.runId === latestRunId ? retry.messageId : undefined;
}

/** `betterT3ReplyRetry` for the shell query; `presented` is the latest run, `active` the live one. */
export const betterT3ReplyRetryColumn = (sql: SqlClient.SqlClient) => sql`
  CASE WHEN json_type(t.payload_json, '$.messageReply') = 'object'
    AND t.archived_at IS NULL
    AND presented.status IN ('failed', 'interrupted')
    AND active.run_id IS NULL
    AND (json_extract(presented.payload_json, '$.startedAt') IS NOT NULL
      OR json_extract(presented.payload_json, '$.workspacePreparation') IS NULL)
    AND NOT EXISTS (
      SELECT 1 FROM orchestration_v2_projection_turn_items answer
      WHERE answer.thread_id = t.thread_id AND answer.run_id = presented.run_id
        AND answer.type = 'assistant_message'
    )
    AND NOT EXISTS (
      SELECT 1 FROM orchestration_v2_projection_messages answer
      WHERE answer.thread_id = t.thread_id AND answer.run_id = presented.run_id
        AND answer.role = 'assistant'
    )
    THEN json_extract(presented.payload_json, '$.userMessageId')
  END AS reply_retry_message_id`;

export const betterT3StoredReplyRetry = (
  row: {
    readonly reply_retry_message_id: string | null;
    readonly latest_run_id: string | null;
  },
  latestRunId: string | null | undefined,
  pendingRuntimeRequest: unknown,
) =>
  row.reply_retry_message_id !== null &&
  row.latest_run_id === latestRunId &&
  pendingRuntimeRequest === null
    ? { replyRetryMessageId: MessageId.make(row.reply_retry_message_id) }
    : {};

/** Threads that run a chat app are reached through the app, so no list shows them. */
export const betterT3ListedThreads = (sql: SqlClient.SqlClient, includeDeleted: boolean) =>
  includeDeleted ? sql`` : sql` AND t.thread_id NOT GLOB 'agent-app:*'`;
