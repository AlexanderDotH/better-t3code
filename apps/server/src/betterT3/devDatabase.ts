import { EventId, isDeepPlanRun, OrchestrationV2AppThreadJson } from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as LegacyV1ThreadImporter from "../orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

/** Work queued in the real app that a development copy must not pick up. */
export const BETTER_T3_CLEARED_TABLES: ReadonlyArray<string> = [
  "git_workbench_queue",
  "git_workbench_undo_snapshots",
  "knowledge_graph_semantic_queue",
  "projection_project_agent_claims",
  "projection_project_agent_messages",
  "projection_project_agent_message_recipients",
  "projection_project_agent_inbox_cursors",
];

const decodeStoredThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);

/** Imports pending V1 transcripts and pauses Deep Plans, so the copy does not continue them. */
export const prepareBetterT3DevDatabase = (snapshotPath: string) => {
  const stores = Layer.mergeAll(EventStore.layer, ProjectionStore.layer).pipe(
    Layer.provideMerge(NodeSqliteClient.layer({ filename: snapshotPath })),
  );
  const sink = EventSink.layer.pipe(Layer.provideMerge(stores));
  return Effect.gen(function* () {
    const importer = yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter;
    yield* importer.reconcileShells;
    yield* importer.importPendingTranscripts;
    const sql = yield* SqlClient.SqlClient;
    const eventSink = yield* EventSink.EventSinkV2;
    const activeDeepPlans = yield* sql<{ readonly payload_json: string }>`
      SELECT payload_json FROM orchestration_v2_projection_threads
      WHERE json_type(payload_json, '$.deepPlan') = 'object'
        AND json_extract(payload_json, '$.deepPlan.phase') IN
          ('planning', 'awaitingApproval', 'implementing', 'finalReview')
    `;
    for (const row of activeDeepPlans) {
      const thread = yield* decodeStoredThread(row.payload_json);
      const run = thread.deepPlan;
      if (!isDeepPlanRun(run) || run.threadId !== thread.id) continue;
      const now = yield* DateTime.now;
      const at = DateTime.formatIso(now);
      const eventId = yield* randomUuidV4;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`dev-snapshot:pause-deep-plan:${eventId}`),
            type: "thread.metadata-updated",
            threadId: thread.id,
            providerInstanceId: thread.providerInstanceId,
            occurredAt: now,
            payload: {
              ...thread,
              deepPlan: {
                ...run,
                phase: "paused",
                revision: run.revision + 1,
                pause: { kind: "user", reason: "Paused in this development copy.", at },
                updatedAt: at,
              },
            },
          },
        ],
      });
    }
  }).pipe(Effect.provide(LegacyV1ThreadImporter.layer.pipe(Layer.provideMerge(sink))));
};
