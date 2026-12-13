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
  type AgentAppRecord,
  type AgentAppSaveRecordInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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

/** Opens read-write even to read: only then can SQLite roll back a write a crash cut short. */
const withDatabase = <A>(file: string, use: (database: NodeSqlite.DatabaseSync) => A): A => {
  const database = new NodeSqlite.DatabaseSync(file);
  try {
    database.exec(`PRAGMA max_page_count = ${AGENT_APP_DATA_MAX_BYTES / PAGE_BYTES}`);
    database.exec(SCHEMA);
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
    const data = {
      ...(previous === undefined ? {} : (JSON.parse(previous.data as string) as object)),
      ...input.data,
    } as Record<string, unknown>;
    // A document may save a record it read, which carries these beside its fields.
    for (const own of Object.keys(OWN_COLUMNS)) delete data[own];
    const json = JSON.stringify(data);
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
