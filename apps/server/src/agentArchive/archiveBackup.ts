// @effect-diagnostics nodeBuiltinImport:off -- whole archives stream between node:sqlite, plain files and one ZIP file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  type AgentAppManifest,
  AgentArchiveError,
  ArchiveMediaKind,
  ArchivePreview,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { exportedAppEntry } from "../agentApps/agentAppExport.ts";
import {
  type ArchiveDatabase,
  type ArchivePaths,
  archiveMediaFile,
  indexSearch,
  resolveSnapshot,
  type SearchSource,
} from "./ArchiveDatabase.ts";
import { planMediaJobs } from "./ArchiveMediaJobs.ts";
import { searchableText } from "./chatExportParser.ts";
import { fileLines } from "./fileLines.ts";
import { twinsOf } from "./pictureTwins.ts";
import type { ZipEntry } from "./zipWriter.ts";

// A whole archive as one ZIP file: the app's document, every row worth keeping as JSON lines, and the
// media under their hash. Rows instead of the database file: what comes in is another person's file,
// and SQLite should never open one.

export const BACKUP_ENTRY = "t3-archive.json";
const BACKUP_VERSION = 1;
const DATA = "data/";
const LINES_BYTES = 256 * 1024;

type Value = NodeSqlite.SQLInputValue;

interface Table {
  readonly name: string;
  readonly columns: ReadonlyArray<string>;
  /** What to read instead of the whole table. */
  readonly rows?: string;
  /** Columns the importing side fills itself. */
  readonly fixed?: Readonly<Record<string, string>>;
  readonly accepts?: (row: Readonly<Record<string, Value>>) => boolean;
  /** Held back until everything else is stored, because nothing removes it after a failed import. */
  readonly last?: true;
}

/** Videos whose sound still waits for its transcript: only the job says so, and jobs stay behind. */
const UNHEARD =
  "SELECT substr(key, 7) FROM jobs WHERE key LIKE 'audio:%' AND state NOT IN ('done', 'failed')";

const isMediaKind = Schema.is(ArchiveMediaKind);
const isMediaId = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

/** In an order that meets every reference. Jobs, waits and what a provider still holds stay behind. */
const TABLES: ReadonlyArray<Table> = [
  { name: "people", columns: ["key", "name"] },
  { name: "senders", columns: ["sender", "person_key"] },
  {
    name: "snapshots",
    columns: [
      "id",
      "number",
      "file_name",
      "file_sha256",
      "platform",
      "first_at",
      "last_at",
      "entries",
      "media_count",
      "added",
      "unchanged",
      "missing",
      "created_at",
    ],
    fixed: { status: "importing" },
  },
  {
    name: "media",
    columns: [
      "id",
      "name",
      "kind",
      "mime_type",
      "size_bytes",
      "width",
      "height",
      "duration_ms",
      "extracted_text",
      "created_at",
    ],
    // The id becomes a path.
    accepts: (row) => isMediaId(row.id) && isMediaKind(row.kind),
  },
  {
    name: "messages",
    columns: [
      "id",
      "identity",
      "sent_at",
      "sender",
      "person_key",
      "kind",
      "text",
      "raw",
      "media_id",
      "media_name",
      "media_kind",
      "media_state",
    ],
  },
  { name: "snapshot_messages", columns: ["snapshot_id", "position", "message_id"] },
  {
    name: "issues",
    columns: [
      "id",
      "snapshot_id",
      "kind",
      "raw",
      "context",
      "state",
      "note",
      "sent_at",
      "message_id",
    ],
  },
  { name: "pictures", columns: ["media_id", "look", "hash", "width", "height"] },
  {
    name: "media_analysis",
    columns: ["media_id", "analysis", "model", "updated_at"],
    rows: `SELECT * FROM media_analysis WHERE media_id NOT IN (${UNHEARD})`,
  },
  {
    name: "transcripts",
    columns: ["media_id", "text", "language", "segments", "provider_deleted", "updated_at"],
  },
  {
    name: "sections",
    columns: ["id", "input_hash", "from_at", "to_at", "summary", "detail", "updated_at"],
  },
  {
    name: "reports",
    columns: [
      "id",
      "snapshot_id",
      "kind",
      "person_key",
      "title",
      "input_hash",
      "body",
      "detail",
      "from_at",
      "to_at",
      "updated_at",
    ],
  },
  {
    // Messages are indexed from their own text.
    name: "search",
    columns: ["source", "ref", "body"],
    rows: "SELECT d.source, d.ref, s.body FROM search_docs d JOIN search s ON s.rowid = d.id WHERE d.source <> 'message'",
    accepts: (row) =>
      ["transcript", "media", "section", "report"].includes(String(row.source)) &&
      typeof row.ref === "string" &&
      typeof row.body === "string",
  },
  {
    name: "meta",
    columns: ["key", "value"],
    rows: "SELECT key, value FROM meta WHERE key LIKE 'plan:%' OR key = 'last_message_id'",
    accepts: (row) => /^(?:plan:.+|last_message_id)$/.test(String(row.key)),
    last: true,
  },
];

const CHAT_TABLES: ReadonlyArray<Table> = [
  {
    name: "chats",
    columns: ["id", "title", "snapshot_id", "created_at", "updated_at"],
    last: true,
  },
  {
    name: "chat_messages",
    columns: [
      "id",
      "chat_id",
      "role",
      "text",
      "state",
      "error",
      "sources",
      "snapshot_id",
      "created_at",
    ],
    rows: "SELECT *, iif(state = 'pending', 'cancelled', state) AS state FROM chat_messages",
    last: true,
  },
];

const Backup = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal("t3-archive"),
    version: Schema.Int,
    preview: ArchivePreview,
  }),
);
const decodeBackup = Schema.decodeUnknownOption(Backup);
const decodeBackupVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ version: Schema.Number })),
);
const encodeBackup = Schema.encodeSync(Backup);

const countOf = (database: NodeSqlite.DatabaseSync, sql: string) =>
  Number(database.prepare(`SELECT count(*) AS count FROM ${sql}`).get()!.count);

/** What the other side shows before it takes the archive over. `external` is what is still to do there. */
const describe = (
  database: NodeSqlite.DatabaseSync,
  options: { readonly chats: boolean; readonly createdAt: string },
): ArchivePreview => {
  const range = database
    .prepare("SELECT min(first_at) AS firstAt, max(last_at) AS lastAt FROM snapshots")
    .get()!;
  const newest = database
    .prepare("SELECT id, platform FROM snapshots ORDER BY number DESC LIMIT 1")
    .get()!;
  const entries = countOf(database, "messages");
  const media = countOf(database, "media");
  const images = new Set<string>();
  const videos = new Set<string>(
    database
      .prepare(`SELECT media_id AS id FROM media_analysis WHERE media_id IN (${UNHEARD})`)
      .all()
      .map((row) => row.id as string),
  );
  let others = 0;
  let recordings = 0;
  let recordingBytes = 0;
  const audio = database.prepare("SELECT size_bytes FROM media WHERE id = ? AND kind = 'audio'");
  for (const { kind, ref } of planMediaJobs(database, newest.id as string)) {
    if (kind === "image") images.add(twinsOf(database, ref)[0]!);
    else if (kind === "video") videos.add(ref);
    else if (kind === "audio") {
      const recording = audio.get(ref);
      if (recording === undefined) continue;
      recordings += 1;
      recordingBytes += recording.size_bytes as number;
    } else others += 1;
  }
  return {
    platform:
      newest.platform === "android" || newest.platform === "ios" ? newest.platform : "unknown",
    firstAt: range.firstAt as string | null,
    lastAt: range.lastAt as string | null,
    entries,
    systemEntries: countOf(database, "messages WHERE kind = 'system'"),
    senders: [],
    media: database
      .prepare("SELECT kind, count(*) AS count, sum(size_bytes) AS bytes FROM media GROUP BY kind")
      .all()
      .map((row) => ({
        kind: row.kind as ArchiveMediaKind,
        count: row.count as number,
        bytes: row.bytes as number,
      })),
    references: countOf(database, "messages WHERE media_state IN ('present', 'missing')"),
    referencesResolved: countOf(database, "messages WHERE media_state = 'present'"),
    omittedMedia: countOf(database, "messages WHERE media_state = 'omitted'"),
    missingFiles: [],
    missingFileCount: 0,
    unparsedLines: 0,
    newEntries: entries,
    knownEntries: 0,
    newMedia: media,
    knownMedia: 0,
    external: {
      model: images.size + videos.size + others,
      images: images.size,
      videos: videos.size,
      documents: others,
      transcription: recordings + videos.size,
      transcriptionBytes: recordingBytes,
    },
    archive: {
      createdAt: options.createdAt,
      snapshots: countOf(database, "snapshots"),
      described: countOf(database, `media_analysis WHERE media_id NOT IN (${UNHEARD})`),
      transcribed: countOf(database, "transcripts"),
      sections: countOf(database, "sections WHERE detail IS NOT NULL"),
      reports: countOf(database, "reports WHERE body <> ''"),
      chats: options.chats ? countOf(database, "chats") : 0,
    },
  };
};

const linesOf = async function* (database: NodeSqlite.DatabaseSync, table: Table) {
  let lines = [JSON.stringify(table.columns)];
  let size = 0;
  const rows = table.rows ?? `SELECT ${table.columns.join(", ")} FROM ${table.name}`;
  for (const row of database.prepare(rows).iterate()) {
    const line = JSON.stringify(table.columns.map((column) => row[column]));
    lines.push(line);
    size += line.length;
    if (size < LINES_BYTES) continue;
    yield Buffer.from(`${lines.join("\n")}\n`);
    lines = [];
    size = 0;
  }
  if (lines.length > 0) yield Buffer.from(`${lines.join("\n")}\n`);
};

/** A reader of its own sees the archive as it was when the export began, whatever is stored meanwhile. */
export const openBackupReader = (paths: ArchivePaths) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const database = new NodeSqlite.DatabaseSync(paths.database, { readOnly: true });
      database.exec("BEGIN");
      return database;
    }),
    (database) => Effect.sync(() => database.close()),
  );

/** The entries of the ZIP file, and about how many bytes they take. */
export const backupEntries = (input: {
  readonly database: NodeSqlite.DatabaseSync;
  readonly paths: ArchivePaths;
  readonly app: AgentAppManifest;
  readonly chats: boolean;
  readonly createdAt: string;
}) => {
  const { database, paths } = input;
  if (countOf(database, "snapshots WHERE status <> 'ready'") > 0) {
    throw new AgentArchiveError({
      code: "busy",
      reason: "An import is being stored or deleted. Wait until that is done, then export again.",
    });
  }
  const media = database
    .prepare("SELECT id, name, size_bytes AS size FROM media ORDER BY id")
    .all();
  const entries = async function* (): AsyncGenerator<ZipEntry> {
    yield exportedAppEntry(input.app, { archive: true, records: 0, files: 0 });
    const backup = encodeBackup({
      format: "t3-archive",
      version: BACKUP_VERSION,
      preview: describe(database, input),
    });
    yield { name: BACKUP_ENTRY, content: Buffer.from(backup) };
    for (const table of [...TABLES, ...(input.chats ? CHAT_TABLES : [])]) {
      yield {
        name: `${DATA}${table.name}.jsonl`,
        content: { chunks: linesOf(database, table), compress: true },
      };
    }
    for (const row of media) {
      const file = archiveMediaFile(paths, row.id as string);
      // Deleted since the export began, or lost before: its messages are kept without it.
      if (!NodeFS.existsSync(file)) continue;
      const extension = /\.[a-z0-9]{1,5}$/i.exec(row.name as string)?.[0].toLowerCase() ?? "";
      yield {
        name: `media/${row.id as string}${extension}`,
        content: {
          chunks: NodeFS.createReadStream(file, { highWaterMark: 1024 * 1024 }),
          compress: false,
        },
      };
    }
  };
  return {
    entries: entries(),
    count: media.length + TABLES.length + CHAT_TABLES.length + 2,
    bytes: media.reduce(
      (sum, row) => sum + (row.size as number),
      NodeFS.statSync(paths.database).size,
    ),
  };
};

const damaged = () =>
  new AgentArchiveError({
    code: "unreadable",
    reason:
      "This archive file is damaged or incomplete. Export the archive again and use the new file.",
  });

interface StoredFile {
  readonly name: string;
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export const readBackupPreview = Effect.fn("archiveBackup.readPreview")(function* (
  files: ReadonlyArray<StoredFile>,
) {
  const entry = files.find((file) => file.name === BACKUP_ENTRY);
  if (entry === undefined) return yield* damaged();
  const text = yield* Effect.tryPromise({
    try: () => NodeFS.promises.readFile(entry.path, "utf8"),
    catch: damaged,
  });
  const version = Option.getOrNull(decodeBackupVersion(text))?.version ?? 0;
  if (version > BACKUP_VERSION) {
    return yield* new AgentArchiveError({
      code: "unreadable",
      reason:
        "A newer version of T3 Code exported this archive. Update T3 Code, then import it again.",
    });
  }
  const backup = decodeBackup(text);
  if (Option.isNone(backup)) return yield* damaged();
  return backup.value.preview;
});

/** Message ids come with the archive, because reports and answers cite them, so nothing may hold one yet. */
export const requireEmptyArchive = (database: NodeSqlite.DatabaseSync) => {
  const taken = database
    .prepare(
      "SELECT 1 WHERE EXISTS (SELECT 1 FROM snapshots) OR EXISTS (SELECT 1 FROM messages) OR EXISTS (SELECT 1 FROM chats)",
    )
    .get();
  if (taken === undefined) return;
  throw new AgentArchiveError({
    code: "invalid",
    reason:
      "Only an empty archive can take over another one. Delete its imports and questions first, or import the file into a new copy of the app.",
  });
};

const isValue = (value: unknown): value is Value =>
  value === null || typeof value === "string" || typeof value === "number";

const parseRow = (line: string): ReadonlyArray<Value> => {
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    throw damaged();
  }
  if (!Array.isArray(row) || !row.every(isValue)) throw damaged();
  return row;
};

type Row = Readonly<Record<string, Value>>;

const toRow = (table: Table, header: ReadonlyArray<Value>, values: ReadonlyArray<Value>): Row => {
  if (values.length !== header.length) throw damaged();
  const found = new Map(header.map((column, index) => [column, values[index]!]));
  const row = Object.fromEntries(
    table.columns.map((column) => [column, found.get(column) ?? null] as const),
  );
  if (table.accepts?.(row) === false) throw damaged();
  return row;
};

const putRows = (
  database: NodeSqlite.DatabaseSync,
  table: Table,
  rows: ReadonlyArray<Row>,
): void => {
  if (table.name === "search") {
    for (const { source, ref, body } of rows) {
      indexSearch(database, source as SearchSource, ref as string, body as string);
    }
    return;
  }
  const fixed = Object.entries(table.fixed ?? {});
  const columns = [...table.columns, ...fixed.map(([column]) => column)];
  const insert = database.prepare(
    `INSERT OR REPLACE INTO ${table.name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  );
  for (const row of rows) {
    insert.run(...table.columns.map((column) => row[column]!), ...fixed.map(([, value]) => value));
    if (table.name === "messages") {
      indexSearch(database, "message", row.id as number, searchableText(row.text as string));
    }
  }
};

/**
 * Stores an unpacked backup. Its snapshots stay `importing`, so a stop leaves nothing but what the next
 * sweep removes. Returns what makes them ready, for the transaction that ends the import.
 */
export const storeBackup = Effect.fn("archiveBackup.store")(function* (input: {
  readonly database: ArchiveDatabase["Service"];
  readonly appId: string;
  readonly files: ReadonlyArray<StoredFile>;
  readonly onProgress: (fraction: number) => Effect.Effect<void, AgentArchiveError>;
}) {
  const { database, appId, files, onProgress } = input;
  const paths = database.paths(appId);
  const tables = new Map(files.map((file) => [file.name, file]));
  const stored = new Map(files.map((file) => [file.sha256, file]));
  const held: Array<{ readonly table: Table; readonly rows: ReadonlyArray<Row> }> = [];

  const placeMedia = (rows: ReadonlyArray<Row>) =>
    Effect.tryPromise({
      try: async () => {
        for (const { id } of rows) {
          const file = stored.get(id as string);
          if (file === undefined) continue;
          const target = archiveMediaFile(paths, id as string);
          await NodeFS.promises.mkdir(NodePath.dirname(target), { recursive: true, mode: 0o700 });
          await NodeFS.promises.rename(file.path, target);
        }
      },
      catch: () =>
        new AgentArchiveError({
          code: "failed",
          reason: "The unpacked files could not be stored. Import the file again.",
        }),
    });

  const all = [...TABLES, ...CHAT_TABLES];
  const total = all.reduce(
    (sum, { name }) => sum + (tables.get(`${DATA}${name}.jsonl`)?.sizeBytes ?? 0),
    1,
  );
  let read = 0;
  for (const table of all) {
    const file = tables.get(`${DATA}${table.name}.jsonl`);
    if (file === undefined) {
      if (CHAT_TABLES.includes(table)) continue;
      return yield* damaged();
    }
    let header: ReadonlyArray<Value> | undefined;
    yield* Stream.fromAsyncIterable(fileLines(file.path), damaged).pipe(
      Stream.runForEach((lines) =>
        Effect.gen(function* () {
          const rows = yield* Effect.try({
            try: () =>
              lines.flatMap((line) => {
                const values = parseRow(line);
                if (header !== undefined) return [toRow(table, header, values)];
                header = values;
                return [];
              }),
            catch: damaged,
          });
          if (table.last) held.push({ table, rows });
          else yield* database.transaction(appId, (sqlite) => putRows(sqlite, table, rows));
          if (table.name === "media") yield* placeMedia(rows);
          read += lines.reduce((sum, line) => sum + line.length + 1, 0);
          yield* onProgress(Math.min(1, read / total));
          yield* Effect.yieldNow;
        }),
      ),
    );
  }

  return (sqlite: NodeSqlite.DatabaseSync) => {
    for (const { table, rows } of held) putRows(sqlite, table, rows);
    sqlite.prepare("UPDATE snapshots SET status = 'ready' WHERE status = 'importing'").run();
    const newest = resolveSnapshot(sqlite, undefined);
    if (newest === null) throw damaged();
    return newest.id;
  };
});
