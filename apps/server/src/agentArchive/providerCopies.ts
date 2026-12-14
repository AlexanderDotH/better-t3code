import type * as NodeSqlite from "node:sqlite";

import { prepared } from "./ArchiveDatabase.ts";
import type { ArchiveJob, ArchiveJobRequest } from "./ArchiveJobs.ts";

const FORGET = "forget:";

/** Asks AssemblyAI to delete what it still holds of a recording nobody waits for any more. */
export const forgetJob = (transcriptId: string): ArchiveJobRequest => ({
  kind: "audio",
  key: `${FORGET}${transcriptId}`,
  ref: transcriptId,
});

export const isForgetJob = (job: Pick<ArchiveJob, "key">) => job.key.startsWith(FORGET);

const IN_JOBS = `
  SELECT CASE WHEN key LIKE '${FORGET}%' THEN ref ELSE json_extract(checkpoint, '$.transcriptId') END AS id
    FROM jobs WHERE kind = 'audio' AND state <> 'done'`;

const read = (
  database: NodeSqlite.DatabaseSync,
  sql: string,
  ...values: ReadonlyArray<string>
): ReadonlyArray<string> =>
  prepared(database, `SELECT DISTINCT id FROM (${sql}) WHERE id IS NOT NULL`)
    .all(...values)
    .map((row) => row.id as string);

/** The transcripts AssemblyAI has not confirmed deleting, of the whole archive. */
export const providerCopies = (database: NodeSqlite.DatabaseSync) =>
  read(
    database,
    `${IN_JOBS} UNION ALL SELECT provider_ref AS id FROM transcripts WHERE provider_deleted = 0`,
  );

/** The same of one medium. */
export const providerCopiesOf = (database: NodeSqlite.DatabaseSync, mediaId: string) =>
  read(
    database,
    `${IN_JOBS} AND ref = ?1
     UNION ALL SELECT provider_ref AS id FROM transcripts WHERE provider_deleted = 0 AND media_id = ?1`,
    mediaId,
  );

/** The same of cancelled jobs, which forget them here: a retry transcribes the recording again. */
export const takeCancelledCopies = (database: NodeSqlite.DatabaseSync) => {
  const copies = read(
    database,
    `${IN_JOBS} AND state = 'cancelled'
     UNION ALL SELECT t.provider_ref AS id FROM transcripts t JOIN jobs j ON j.key = 'audio:' || t.media_id
      WHERE t.provider_deleted = 0 AND j.state = 'cancelled'`,
  );
  prepared(
    database,
    "UPDATE jobs SET checkpoint = NULL WHERE kind = 'audio' AND state = 'cancelled'",
  ).run();
  return copies;
};
