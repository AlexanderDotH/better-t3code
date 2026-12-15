// @effect-diagnostics nodeBuiltinImport:off -- the files sit beside node:sqlite's under real paths.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type * as NodeSqlite from "node:sqlite";

import type { AgentArchiveError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { ArchiveDatabase } from "./ArchiveDatabase.ts";
import { archiveMediaFile, indexSearch, prepared } from "./ArchiveDatabase.ts";
import type { ArchiveJobs } from "./ArchiveJobs.ts";
import { readPlans } from "./archiveSections.ts";
import { forgetJob, providerCopiesOf } from "./providerCopies.ts";

/** Keeps each transaction under 50 ms, also when every message has to leave the search index. */
const MESSAGES_PER_TURN = 250;
const MEDIA_PER_TURN = 50;

const LAST_MESSAGE_ID = "last_message_id";

/** The highest id a message ever had. SQLite would hand out ids of deleted messages again. */
export const lastMessageId = (database: NodeSqlite.DatabaseSync): number =>
  Number(
    prepared(
      database,
      `SELECT max(
         coalesce((SELECT max(id) FROM messages), 0),
         coalesce((SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${LAST_MESSAGE_ID}'), 0)
       ) AS id`,
    ).get()!.id,
  );

const countShared = (database: NodeSqlite.DatabaseSync, left: string, right: string) =>
  Number(
    prepared(
      database,
      `SELECT COUNT(*) AS count FROM snapshot_messages l
       WHERE l.snapshot_id = ?
         AND EXISTS (SELECT 1 FROM snapshot_messages r WHERE r.snapshot_id = ? AND r.message_id = l.message_id)`,
    ).get(left, right)!.count,
  );

/** Counts a ready snapshot against the ready one imported before it. */
export const countAgainstPrevious = (database: NodeSqlite.DatabaseSync, snapshotId: string) => {
  const entries = Number(
    prepared(database, "SELECT COUNT(*) AS count FROM snapshot_messages WHERE snapshot_id = ?").get(
      snapshotId,
    )!.count,
  );
  const previous = prepared(
    database,
    `SELECT id, (SELECT COUNT(*) FROM snapshot_messages WHERE snapshot_id = p.id) AS entries
     FROM snapshots p
     WHERE status = 'ready' AND number < (SELECT number FROM snapshots WHERE id = ?)
     ORDER BY number DESC LIMIT 1`,
  ).get(snapshotId);
  const unchanged =
    previous === undefined ? 0 : countShared(database, snapshotId, previous.id as string);
  const missing = previous === undefined ? 0 : Number(previous.entries) - unchanged;
  prepared(
    database,
    "UPDATE snapshots SET entries = ?, added = ?, unchanged = ?, missing = ? WHERE id = ?",
  ).run(entries, entries - unchanged, unchanged, missing, snapshotId);
};

const ORPHANED_MEDIA = `
  SELECT id FROM media m
  WHERE NOT EXISTS (SELECT 1 FROM messages WHERE media_id = m.id)
    AND id NOT IN (
      SELECT value FROM issues, json_each(issues.context, '$.mediaIds') WHERE issues.context IS NOT NULL
    )
  LIMIT ${MEDIA_PER_TURN}`;

/**
 * Deletes a snapshot with every message, medium and result no other snapshot uses. May be cut short
 * at any point: the snapshot is not `ready` from the first step on, and a second call goes on.
 */
export const removeSnapshot = Effect.fn("snapshotRemoval.removeSnapshot")(function* (
  database: ArchiveDatabase["Service"],
  jobs: Pick<ArchiveJobs["Service"], "cancelJob" | "enqueue">,
  appId: string,
  snapshotId: string,
): Effect.fn.Return<void, AgentArchiveError> {
  const dropJobs = Effect.fnUntraced(function* (
    rows: ReadonlyArray<{ readonly key: string; readonly state: string }>,
    beforeDeleting: Effect.Effect<void, AgentArchiveError> = Effect.void,
  ) {
    for (const { key, state } of rows) {
      if (state === "queued" || state === "running") yield* jobs.cancelJob(appId, key);
    }
    yield* beforeDeleting;
    yield* database.transaction(appId, (sqlite) => {
      for (const { key } of rows) prepared(sqlite, "DELETE FROM jobs WHERE key = ?").run(key);
    });
  });
  const toJobs = (rows: ReadonlyArray<Record<string, unknown>>) =>
    rows.map((row) => ({ key: row.key as string, state: row.state as string }));

  yield* database.transaction(appId, (sqlite) => {
    // Without it, SQLite reads the whole table for every deleted message to check the reference.
    sqlite.exec(
      "CREATE INDEX IF NOT EXISTS snapshot_messages_message ON snapshot_messages(message_id)",
    );
    sqlite
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
      .run(LAST_MESSAGE_ID, String(lastMessageId(sqlite)));
    sqlite.prepare("UPDATE snapshots SET status = 'deleting' WHERE id = ?").run(snapshotId);
  });

  yield* dropJobs(
    toJobs(
      yield* database.use(appId, (sqlite) =>
        sqlite
          .prepare(
            `SELECT key, state FROM jobs
             WHERE snapshot_id = ? AND kind IN ('plan', 'section', 'period', 'report', 'issue')`,
          )
          .all(snapshotId),
      ),
    ),
  );

  yield* database.transaction(appId, (sqlite) => {
    const reports = sqlite.prepare("SELECT id FROM reports WHERE snapshot_id = ?").all(snapshotId);
    for (const report of reports) indexSearch(sqlite, "report", report.id as string, "");
    sqlite.prepare("DELETE FROM reports WHERE snapshot_id = ?").run(snapshotId);
    sqlite.prepare("DELETE FROM readings WHERE snapshot_id = ?").run(snapshotId);
    sqlite.prepare("DELETE FROM issues WHERE snapshot_id = ?").run(snapshotId);
    sqlite.prepare("DELETE FROM meta WHERE key = ?").run(`plan:${snapshotId}`);
    sqlite.prepare("UPDATE chats SET snapshot_id = NULL WHERE snapshot_id = ?").run(snapshotId);
    sqlite
      .prepare("UPDATE chat_messages SET snapshot_id = NULL WHERE snapshot_id = ?")
      .run(snapshotId);
    sqlite
      .prepare(
        `UPDATE jobs SET snapshot_id =
           (SELECT id FROM snapshots WHERE status = 'ready' ORDER BY number DESC LIMIT 1)
         WHERE snapshot_id = ?`,
      )
      .run(snapshotId);
  });

  for (let left = true; left;) {
    left = yield* database.transaction(appId, (sqlite) => {
      const rows = prepared(
        sqlite,
        "SELECT position, message_id AS id FROM snapshot_messages WHERE snapshot_id = ? LIMIT ?",
      ).all(snapshotId, MESSAGES_PER_TURN);
      for (const row of rows) {
        const id = row.id as number;
        prepared(
          sqlite,
          "DELETE FROM snapshot_messages WHERE snapshot_id = ? AND position = ?",
        ).run(snapshotId, row.position as number);
        const used = prepared(
          sqlite,
          "SELECT 1 FROM snapshot_messages WHERE message_id = ? LIMIT 1",
        ).get(id);
        if (used !== undefined) continue;
        indexSearch(sqlite, "message", id, "");
        prepared(sqlite, "DELETE FROM messages WHERE id = ?").run(id);
      }
      return rows.length === MESSAGES_PER_TURN;
    });
    yield* Effect.yieldNow;
  }

  // The import of an exported archive stores all messages first, so a stop leaves some in no snapshot.
  for (let left = true; left;) {
    left = yield* database.transaction(appId, (sqlite) => {
      const rows = prepared(
        sqlite,
        `SELECT id FROM messages m
         WHERE NOT EXISTS (SELECT 1 FROM snapshot_messages WHERE message_id = m.id) LIMIT ?`,
      ).all(MESSAGES_PER_TURN);
      for (const row of rows) {
        indexSearch(sqlite, "message", row.id as number, "");
        prepared(sqlite, "DELETE FROM messages WHERE id = ?").run(row.id as number);
      }
      return rows.length === MESSAGES_PER_TURN;
    });
    yield* Effect.yieldNow;
  }

  const paths = database.paths(appId);
  for (;;) {
    const orphans = yield* database.use(appId, (sqlite) =>
      prepared(sqlite, ORPHANED_MEDIA)
        .all()
        .map((row) => row.id as string),
    );
    if (orphans.length === 0) break;
    yield* dropJobs(
      yield* database.use(appId, (sqlite) =>
        orphans.flatMap((id) =>
          toJobs(prepared(sqlite, "SELECT key, state FROM jobs WHERE ref = ?").all(id)),
        ),
      ),
      database
        .use(appId, (sqlite) => orphans.flatMap((id) => providerCopiesOf(sqlite, id)))
        .pipe(Effect.flatMap((copies) => jobs.enqueue(appId, copies.map(forgetJob)))),
    );
    // Files first: a stop in between leaves rows this loop finds again, never files nobody knows.
    yield* Effect.promise(() =>
      Promise.all(
        orphans
          .flatMap((id) => [
            archiveMediaFile(paths, id),
            ...["webp", "jpg", "png"].map((type) => NodePath.join(paths.thumbs, `${id}.${type}`)),
          ])
          .map((file) => NodeFSP.rm(file, { force: true }).catch(() => undefined)),
      ),
    );
    yield* database.transaction(appId, (sqlite) => {
      for (const id of orphans) {
        indexSearch(sqlite, "media", id, "");
        indexSearch(sqlite, "transcript", id, "");
        prepared(sqlite, "DELETE FROM media_analysis WHERE media_id = ?").run(id);
        prepared(sqlite, "DELETE FROM transcripts WHERE media_id = ?").run(id);
        prepared(sqlite, "DELETE FROM pictures WHERE media_id = ?").run(id);
        prepared(sqlite, "DELETE FROM media WHERE id = ?").run(id);
      }
    });
    yield* Effect.yieldNow;
  }

  yield* database.transaction(appId, (sqlite) => {
    const next = sqlite
      .prepare(
        `SELECT id FROM snapshots
         WHERE status = 'ready' AND number > (SELECT number FROM snapshots WHERE id = ?)
         ORDER BY number LIMIT 1`,
      )
      .get(snapshotId);
    sqlite.prepare("DELETE FROM snapshots WHERE id = ?").run(snapshotId);
    if (next !== undefined) countAgainstPrevious(sqlite, next.id as string);
    const planned = new Set(
      readPlans(sqlite).flatMap(({ plan }) =>
        plan.sections.map((section) => `${section.id} ${section.hash}`),
      ),
    );
    // A section also goes when it was analysed for the deleted messages of a week that stays.
    for (const row of sqlite.prepare("SELECT id, input_hash FROM sections").all()) {
      const id = row.id as string;
      if (planned.has(`${id} ${row.input_hash as string}`)) continue;
      indexSearch(sqlite, "section", id, "");
      sqlite.prepare("DELETE FROM sections WHERE id = ?").run(id);
    }
  });
});
