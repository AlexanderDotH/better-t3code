import type * as SqlClient from "effect/sql/SqlClient";

/** The thread whose history the row `fork` shows: of a run fork, or of a fork at one message or plan. */
export const betterT3InheritedForkSource = (sql: SqlClient.SqlClient) => sql`COALESCE(
      CASE WHEN json_extract(fork.payload_json, '$.forkedFrom.type') = 'run'
        THEN json_extract(fork.payload_json, '$.forkedFrom.threadId') END,
      CASE WHEN json_type(fork.payload_json, '$.forkHistoryItemCount') IS NOT NULL
        THEN (
          SELECT transfer.source_thread_id
          FROM orchestration_v2_projection_context_transfers AS transfer
          WHERE transfer.target_thread_id = fork.thread_id AND transfer.type = 'fork'
            AND (json_type(transfer.payload_json, '$.sourcePoint.messageId') IS NOT NULL
              OR json_type(transfer.payload_json, '$.sourcePoint.planId') IS NOT NULL)
          ORDER BY transfer.updated_at ASC, transfer.context_transfer_id ASC LIMIT 1
        ) END
    )`;
