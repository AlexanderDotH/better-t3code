import type { UsageProject, UsageSpeed } from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PreAggregatedDayBucket } from "../../usage/usageAggregation.ts";

const usageSessionKey = (provider: string, sessionId: string) => `${provider}\0${sessionId}`;

/** Reads which project each provider session belongs to. One read serves one scan. */
export const makeBetterT3UsageProjects = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const readProjectsBySession = Effect.fn("UsageService.readProjectsBySession")(function* () {
    const rows = yield* sql<{
      readonly driver: string;
      readonly sessionId: string;
      readonly id: string;
      readonly title: string;
    }>`
      SELECT provider_thread.driver, json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId') AS sessionId,
        project.project_id AS id, project.title
      FROM orchestration_v2_projection_provider_threads AS provider_thread
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = provider_thread.thread_id
      JOIN projection_projects AS project ON project.project_id = thread.project_id
      WHERE json_extract(provider_thread.payload_json, '$.nativeThreadRef.strength') = 'strong'
        AND sessionId IS NOT NULL
      GROUP BY provider_thread.driver, sessionId
      HAVING COUNT(DISTINCT project.project_id) = 1
    `.pipe(NodeSqliteClient.readOnly);
    return new Map<string, UsageProject>(
      rows.map(({ driver, sessionId, id, title }) => [
        usageSessionKey(driver === "claudeAgent" ? "claude" : driver, sessionId),
        { id, title: title.trim() || id },
      ]),
    );
  });

  return readProjectsBySession().pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not attribute usage to projects", cause).pipe(
        Effect.as(new Map<string, UsageProject>()),
      ),
    ),
    Effect.map((projectsBySession) => ({
      projectFor: (record: UsageRecord) =>
        projectsBySession.get(usageSessionKey(record.provider, record.sessionId)),
      projectsOf: (provider: string, sessionIds: ReadonlyArray<string>) =>
        sessionIds.map((id) => projectsBySession.get(usageSessionKey(provider, id)) ?? null),
    })),
  );
});

/** Distinct sessions of one source, counted for each speed they used. */
export function makeBetterT3SessionsBySpeed() {
  const sessions: Record<UsageSpeed, Set<string>> = {
    standard: new Set(),
    fast: new Set(),
    ultrafast: new Set(),
  };
  return {
    addBucket: ({ speed, sessionIds }: PreAggregatedDayBucket) => {
      if (speed === undefined) return;
      for (const sessionId of sessionIds) sessions[speed].add(sessionId);
    },
    addRecord: (record: UsageRecord) => {
      if (record.sessionId.length === 0 || record.unresolvedServiceTierTurnId !== undefined) return;
      sessions[record.speed].add(record.sessionId);
    },
    counts: (): Record<UsageSpeed, number> => ({
      standard: sessions.standard.size,
      fast: sessions.fast.size,
      ultrafast: sessions.ultrafast.size,
    }),
  };
}
