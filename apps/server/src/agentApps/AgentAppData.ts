// @effect-diagnostics nodeBuiltinImport:off -- Each app owns one small SQLite file that is opened per call, so deleting the app never meets an open handle.
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";

import {
  AGENT_APP_DATA_MAX_BYTES,
  AGENT_APP_RECORD_MAX_CHARS,
  AGENT_APP_RECORDS_MAX_LIMIT,
  AGENT_APP_RESPONSE_MAX_BYTES,
  AgentAppInvalidError,
  AgentAppTooLargeError,
  type AgentAppDataInfo,
  type AgentAppListRecordsInput,
  AgentAppRecord,
  AgentAppSaveRecordInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const PAGE_BYTES = 4096;
const SQLITE_FULL = 13;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS records (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (collection, id)
  )`;

const OWN_COLUMNS: Readonly<Record<string, string>> = {
  id: "id",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

/** Field names reach SQL as text; the contract allows only letters, digits and underscores. */
const fieldExpression = (field: string) =>
  Object.hasOwn(OWN_COLUMNS, field) ? OWN_COLUMNS[field]! : `json_extract(data, '$.${field}')`;

const tooLarge = (reason: string) => new AgentAppTooLargeError({ reason });

const isTooLarge = Schema.is(AgentAppTooLargeError);

const failure = (cause: unknown) =>
  isTooLarge(cause)
    ? cause
    : cause instanceof Error && "errcode" in cause && cause.errcode === SQLITE_FULL
      ? tooLarge(
          `An app's stored records can take at most ${AGENT_APP_DATA_MAX_BYTES / 1024 / 1024} MB.`,
        )
      : new AgentAppInvalidError({
          reason: `The app's stored records could not be used: ${cause instanceof Error ? cause.message : String(cause)}`,
        });

const prepareDatabase = (database: NodeSqlite.DatabaseSync) => {
  database.exec(`PRAGMA max_page_count = ${AGENT_APP_DATA_MAX_BYTES / PAGE_BYTES}`);
  database.exec(SCHEMA);
};

/** Opens read-write even to read: only then can SQLite roll back a write a crash cut short. */
const withDatabase = <A>(file: string, use: (database: NodeSqlite.DatabaseSync) => A): A => {
  const database = new NodeSqlite.DatabaseSync(file);
  try {
    prepareDatabase(database);
    return use(database);
  } finally {
    database.close();
  }
};

/** Runs `use` on the app's records, or answers `empty` for an app that never stored any. */
const withExisting = <A>(file: string, empty: A, use: (database: NodeSqlite.DatabaseSync) => A) =>
  Effect.try({
    try: () => (NodeFS.existsSync(file) ? withDatabase(file, use) : empty),
    catch: failure,
  });

const write = <A>(file: string, use: (database: NodeSqlite.DatabaseSync) => A) =>
  Effect.try({
    try: () => {
      // SQLite would create the file readable for every local user.
      NodeFS.closeSync(NodeFS.openSync(file, "a", 0o600));
      return withDatabase(file, use);
    },
    catch: failure,
  });

/** A document may save a record it read, which carries the record's own columns beside its fields. */
const withoutOwnColumns = (data: object) => {
  const fields = { ...data } as Record<string, unknown>;
  for (const own of Object.keys(OWN_COLUMNS)) delete fields[own];
  return fields;
};

const toRecord = (row: Record<string, unknown>): AgentAppRecord => ({
  id: row.id as string,
  data: JSON.parse(row.data as string) as AgentAppRecord["data"],
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

export const listRecords = (file: string, input: AgentAppListRecordsInput) =>
  withExisting<ReadonlyArray<AgentAppRecord>>(file, [], (database) => {
    const conditions = ["collection = ?"];
    const values: Array<string | number | null> = [input.collection];
    for (const [field, value] of Object.entries(input.where ?? {})) {
      conditions.push(`${fieldExpression(field)} IS ?`);
      values.push(typeof value === "boolean" ? Number(value) : value);
    }
    const direction = input.descending ? "DESC" : "ASC";
    const order = [
      ...(input.orderBy === undefined
        ? []
        : [`${fieldExpression(input.orderBy)} COLLATE NOCASE ${direction}`]),
      `rowid ${direction}`,
    ];
    const rows = database
      .prepare(
        `SELECT id, data, created_at, updated_at FROM records WHERE ${conditions.join(" AND ")} ORDER BY ${order.join(", ")} LIMIT ? OFFSET ?`,
      )
      .iterate(...values, input.limit ?? AGENT_APP_RECORDS_MAX_LIMIT, input.offset ?? 0);
    const records: AgentAppRecord[] = [];
    let chars = 0;
    for (const row of rows) {
      chars += (row.data as string).length;
      if (chars > AGENT_APP_RESPONSE_MAX_BYTES) {
        throw tooLarge("These records are too large to read at once. Use where or a lower limit.");
      }
      records.push(toRecord(row));
    }
    return records;
  });

/** Merges `data` into the record, so a button can change one field without resending the rest. */
export const saveRecord = (
  file: string,
  input: Omit<AgentAppSaveRecordInput, "id" | "recordId"> & {
    readonly recordId: string;
    readonly now: string;
  },
) =>
  write(file, (database) => {
    const previous = database
      .prepare("SELECT data FROM records WHERE collection = ? AND id = ?")
      .get(input.collection, input.recordId);
    const json = JSON.stringify(
      withoutOwnColumns({
        ...(previous === undefined ? {} : (JSON.parse(previous.data as string) as object)),
        ...input.data,
      }),
    );
    if (json.length > AGENT_APP_RECORD_MAX_CHARS) {
      throw tooLarge(
        `A record can hold at most ${AGENT_APP_RECORD_MAX_CHARS.toLocaleString("en-US")} characters.`,
      );
    }
    return toRecord(
      database
        .prepare(
          `INSERT INTO records (collection, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
           RETURNING id, data, created_at, updated_at`,
        )
        .get(input.collection, input.recordId, json, input.now, input.now)!,
    );
  });

export const deleteRecord = (file: string, collection: string, recordId: string) =>
  withExisting(
    file,
    false,
    (database) =>
      database
        .prepare("DELETE FROM records WHERE collection = ? AND id = ?")
        .run(collection, recordId).changes > 0,
  );

export const dataInfo = (file: string) =>
  withExisting<AgentAppDataInfo>(file, { collections: [], sizeBytes: 0 }, (database) => ({
    collections: database
      .prepare(
        "SELECT collection, COUNT(*) AS count FROM records GROUP BY collection ORDER BY collection",
      )
      .all()
      .map((row) => ({ name: row.collection as string, count: Number(row.count) })),
    sizeBytes: NodeFS.statSync(file).size,
  }));

const EXPORT_CHARS = 256 * 1024;
const ExportedRecord = Schema.fromJsonString(
  Schema.Struct({
    ...AgentAppRecord.fields,
    collection: AgentAppSaveRecordInput.fields.collection,
  }),
);
const decodeExportedRecord = Schema.decodeUnknownSync(ExportedRecord);

/** Every record as a line of JSON, oldest first. Reads in batches, so a large app never blocks the server. */
export const exportRecords = async function* (file: string): AsyncGenerator<Uint8Array> {
  let after = 0;
  while (NodeFS.existsSync(file)) {
    const lines = withDatabase(file, (database) => {
      const rows = database
        .prepare("SELECT rowid, * FROM records WHERE rowid > ? ORDER BY rowid")
        .iterate(after);
      const batch: string[] = [];
      let chars = 0;
      for (const { rowid, collection, id, data, created_at, updated_at } of rows) {
        const own = JSON.stringify({
          collection,
          id,
          createdAt: created_at,
          updatedAt: updated_at,
        });
        batch.push(`${own.slice(0, -1)},"data":${data as string}}\n`);
        after = rowid as number;
        chars += (data as string).length;
        if (chars > EXPORT_CHARS) break;
      }
      return batch;
    });
    if (lines.length === 0) return;
    yield Buffer.from(lines.join(""));
  }
};

/** Fills a database that does not exist yet with exported records. */
export const importRecords = Effect.fn("AgentAppData.importRecords")(function* (
  file: string,
  batches: Stream.Stream<ReadonlyArray<string>, AgentAppInvalidError>,
  unreadable: () => AgentAppInvalidError,
) {
  const attempt = (run: () => void) =>
    Effect.try({
      try: run,
      catch: (cause) => {
        const error = failure(cause);
        return isTooLarge(error) ? error : unreadable();
      },
    });
  NodeFS.closeSync(NodeFS.openSync(file, "wx", 0o600));
  const database = yield* Effect.acquireRelease(
    Effect.sync(() => new NodeSqlite.DatabaseSync(file)),
    (opened) => Effect.sync(() => opened.close()),
  );
  prepareDatabase(database);
  const insert = database.prepare(
    "INSERT INTO records (collection, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  database.exec("BEGIN");
  yield* Stream.runForEach(batches, (lines) =>
    attempt(() => {
      for (const line of lines) {
        const { collection, createdAt, data, id, updatedAt } = decodeExportedRecord(line);
        const json = JSON.stringify(withoutOwnColumns(data));
        if (json.length > AGENT_APP_RECORD_MAX_CHARS) throw new Error("The record is too large.");
        insert.run(collection, id, json, createdAt, updatedAt);
      }
    }).pipe(Effect.andThen(Effect.yieldNow)),
  );
  yield* attempt(() => database.exec("COMMIT"));
}, Effect.scoped);
