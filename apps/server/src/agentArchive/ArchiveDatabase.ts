// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite needs real paths and modes, and opening must finish in the same turn as the query behind it.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { AgentArchiveError, ArchiveSettings } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

/** One directory per app: archive.sqlite (WAL), media/<sha[0..2]>/<sha>, thumbs/<sha>.webp|jpg, staging/<importId>/ */
export interface ArchivePaths {
  readonly root: string;
  readonly database: string;
  readonly media: string;
  readonly thumbs: string;
  readonly staging: string;
}

/** Holds no dependency on AgentApps, so AgentApps can close and remove an app's archive. */
export class ArchiveDatabase extends Context.Service<
  ArchiveDatabase,
  {
    readonly paths: (appId: string) => ArchivePaths;
    /** Whether the app has an archive; reads answer empty without creating one. */
    readonly exists: (appId: string) => Effect.Effect<boolean>;
    /** Runs synchronously on the app's cached handle; creates file (0600) and schema on first use. */
    readonly use: <A>(
      appId: string,
      run: (database: NodeSqlite.DatabaseSync) => A,
    ) => Effect.Effect<A, AgentArchiveError>;
    /** `use` inside BEGIN IMMEDIATE … COMMIT; a throw rolls back. Keep each under ~50 ms. */
    readonly transaction: <A>(
      appId: string,
      run: (database: NodeSqlite.DatabaseSync) => A,
    ) => Effect.Effect<A, AgentArchiveError>;
    /** Lives until `close`; fork everything that works on this app into it. */
    readonly scope: (appId: string) => Effect.Effect<Scope.Scope>;
    /** Interrupts the app's scope, then closes the handle. */
    readonly close: (appId: string) => Effect.Effect<void>;
    /** `close`, then deletes the app's whole `archive/` directory. */
    readonly remove: (appId: string) => Effect.Effect<void>;
    /** Apps that have an archive on disk, for recovery at startup. */
    readonly apps: Effect.Effect<ReadonlyArray<string>>;
  }
>()("t3/agentArchive/ArchiveDatabase") {}

const ARCHIVE_SCHEMA_VERSION = 1;

const ARCHIVE_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- keys: schema_version, settings (ArchiveSettings JSON), paused ('1'), lane_wait:<lane> ({until, reason})

CREATE TABLE IF NOT EXISTS people (key TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS senders (sender TEXT PRIMARY KEY, person_key TEXT REFERENCES people(key));

CREATE TABLE IF NOT EXISTS imports (
  id TEXT PRIMARY KEY, file_name TEXT NOT NULL, status TEXT NOT NULL, percent REAL NOT NULL DEFAULT 0,
  error TEXT, preview TEXT, people TEXT NOT NULL DEFAULT '[]', format TEXT, snapshot_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, file_name TEXT NOT NULL, file_sha256 TEXT NOT NULL,
  platform TEXT NOT NULL, status TEXT NOT NULL, -- 'importing' until every row is stored, then 'ready'
  first_at TEXT, last_at TEXT, entries INTEGER NOT NULL DEFAULT 0, media_count INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0, unchanged INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- media.id is the SHA-256 of the bytes; the file is stored once at media/<id[0..2]>/<id>
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL, width INTEGER, height INTEGER, duration_ms INTEGER,
  extracted_text TEXT, created_at TEXT NOT NULL
);
-- Pictures that look the same share \`look\`, the id of the first one found; see pictureTwins.ts for the hash
CREATE TABLE IF NOT EXISTS pictures (
  media_id TEXT PRIMARY KEY REFERENCES media(id), look TEXT NOT NULL, hash TEXT NOT NULL, width INTEGER, height INTEGER
);
CREATE INDEX IF NOT EXISTS pictures_look ON pictures(look);

-- identity = sha256 hex of JSON [minute, person_key ?? sender ?? '', kind, normalised text, media sha ?? normalised attachment name ?? '', occurrence]
-- occurrence counts identical entries from 0 in export order, so repeated messages all survive
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, identity TEXT NOT NULL UNIQUE,
  sent_at TEXT NOT NULL, sender TEXT, person_key TEXT, kind TEXT NOT NULL, -- 'message' | 'system'
  text TEXT NOT NULL, raw TEXT NOT NULL,
  media_id TEXT REFERENCES media(id), media_name TEXT, media_kind TEXT,
  media_state TEXT -- NULL | 'present' | 'missing' | 'omitted'
);
CREATE INDEX IF NOT EXISTS messages_media ON messages(media_id) WHERE media_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_sent ON messages(sent_at);

CREATE TABLE IF NOT EXISTS snapshot_messages (
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id), position INTEGER NOT NULL, message_id INTEGER NOT NULL REFERENCES messages(id),
  PRIMARY KEY (snapshot_id, position)
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS snapshot_message ON snapshot_messages(snapshot_id, message_id);

CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY, snapshot_id TEXT NOT NULL REFERENCES snapshots(id), kind TEXT NOT NULL,
  raw TEXT NOT NULL, context TEXT, state TEXT NOT NULL DEFAULT 'open', note TEXT, sent_at TEXT, message_id INTEGER
);

CREATE TABLE IF NOT EXISTS media_analysis (
  media_id TEXT PRIMARY KEY REFERENCES media(id), analysis TEXT NOT NULL, model TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transcripts (
  media_id TEXT PRIMARY KEY REFERENCES media(id), text TEXT NOT NULL, language TEXT, segments TEXT NOT NULL,
  provider_ref TEXT, provider_deleted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);

-- Work units of the deep analysis. A unit whose input hash did not change is never analysed again.
CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY, -- stable across snapshots, e.g. 'w:2026-W07:0'
  input_hash TEXT NOT NULL, from_at TEXT NOT NULL, to_at TEXT NOT NULL, summary TEXT, detail TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL REFERENCES snapshots(id), kind TEXT NOT NULL, person_key TEXT,
  title TEXT NOT NULL, input_hash TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '{}',
  from_at TEXT, to_at TEXT, updated_at TEXT NOT NULL
);
-- What a report found in one part of the chat, so a newer export only has its new parts read.
CREATE TABLE IF NOT EXISTS readings (
  key TEXT PRIMARY KEY, task TEXT NOT NULL, snapshot_id TEXT NOT NULL REFERENCES snapshots(id), findings TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, lane TEXT NOT NULL, stage INTEGER NOT NULL,
  ref TEXT NOT NULL, snapshot_id TEXT, input_hash TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL, -- queued | running | done | failed | blocked | cancelled
  attempts INTEGER NOT NULL DEFAULT 0, not_before INTEGER NOT NULL DEFAULT 0,
  checkpoint TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_next ON jobs(state, lane, stage, id);
CREATE INDEX IF NOT EXISTS jobs_ref ON jobs(ref);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, snapshot_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, role TEXT NOT NULL,
  text TEXT NOT NULL, state TEXT NOT NULL, progress TEXT, error TEXT, sources TEXT NOT NULL DEFAULT '[]',
  snapshot_id TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages(chat_id, created_at);

-- search.rowid = search_docs.id, which is the message id for a 'message' and negative for every other source
-- source: 'message' | 'transcript' | 'media' | 'section' | 'report'; ref: the row's id as text
CREATE TABLE IF NOT EXISTS search_docs (id INTEGER PRIMARY KEY, source TEXT NOT NULL, ref TEXT NOT NULL, UNIQUE (source, ref));
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(body, tokenize = "unicode61 remove_diacritics 2");
`;

export type SearchSource = "message" | "transcript" | "media" | "section" | "report";

const APP_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const APP_ID_MAX = 64;
const BUSY_TIMEOUT_MS = 2_000;
const CACHE_KIB = 16 * 1024;
const WAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024;

const SQLITE_BUSY = 5;
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_NOTADB = 26;

const isArchiveError = Schema.is(AgentArchiveError);

/** The primary SQLite code of a node:sqlite error; extended codes keep it in their low byte. */
const sqliteCode = (cause: unknown): number | undefined =>
  cause instanceof Error && "errcode" in cause && typeof cause.errcode === "number"
    ? cause.errcode & 0xff
    : undefined;

/** Where something broke, without its message: that can quote the chat, as JSON.parse does. */
export const archiveFaultForLog = (cause: unknown) => ({
  error: cause instanceof Error ? cause.name : typeof cause,
  sqliteCode: sqliteCode(cause),
  at:
    cause instanceof Error
      ? (cause.stack ?? "")
          .split("\n")
          .filter((line) => /^\s+at /.test(line))
          .slice(0, 8)
      : [],
});

const toArchiveError = (cause: unknown): AgentArchiveError => {
  if (isArchiveError(cause)) return cause;
  switch (sqliteCode(cause)) {
    case SQLITE_FULL:
      return new AgentArchiveError({
        code: "failed",
        reason: "The disk is full. Free some space, then try again.",
      });
    case SQLITE_BUSY:
      return new AgentArchiveError({
        code: "busy",
        reason: "The archive is in use. Try again in a moment.",
      });
    case SQLITE_CORRUPT:
    case SQLITE_NOTADB:
      return new AgentArchiveError({
        code: "failed",
        reason:
          "The archive's database is damaged. Clear the app's data, then import the export again.",
      });
    default:
      return new AgentArchiveError({
        code: "failed",
        reason: "The archive could not be read or changed. Try again.",
      });
  }
};

const statements = new WeakMap<NodeSqlite.DatabaseSync, Map<string, NodeSqlite.StatementSync>>();

/** A prepared statement kept for as long as the handle is open. Only for SQL from a small, fixed set. */
export const prepared = (
  database: NodeSqlite.DatabaseSync,
  sql: string,
): NodeSqlite.StatementSync => {
  let known = statements.get(database);
  if (known === undefined) {
    known = new Map();
    statements.set(database, known);
  }
  let statement = known.get(sql);
  if (statement === undefined) {
    statement = database.prepare(sql);
    known.set(sql, statement);
  }
  return statement;
};

/** These two mark the hits in an excerpt, so stored text must not hold them. */
export const SEARCH_HIT_START = "\u0002";
export const SEARCH_HIT_END = "\u0003";
const SEARCH_HIT_MARKS = /[\u0002\u0003]/g;

/** Replaces the entry of (source, ref); an empty body removes it. Every writer of searchable text calls this. */
export const indexSearch = (
  database: NodeSqlite.DatabaseSync,
  source: SearchSource,
  ref: string | number,
  body: string,
): void => {
  const key = String(ref);
  const text = body.replace(SEARCH_HIT_MARKS, "").trim();
  const known = prepared(database, "SELECT id FROM search_docs WHERE source = ? AND ref = ?").get(
    source,
    key,
  );
  if (known !== undefined) {
    const id = known.id as number;
    prepared(database, "DELETE FROM search WHERE rowid = ?").run(id);
    if (text === "") {
      prepared(database, "DELETE FROM search_docs WHERE id = ?").run(id);
      return;
    }
    prepared(database, "INSERT INTO search (rowid, body) VALUES (?, ?)").run(id, text);
    return;
  }
  if (text === "") return;
  const id =
    source === "message"
      ? Number(key)
      : Number(
          prepared(
            database,
            "SELECT min(0, coalesce(min(id), 0)) - 1 AS id FROM search_docs",
          ).get()!.id,
        );
  prepared(database, "INSERT INTO search_docs (id, source, ref) VALUES (?, ?, ?)").run(
    id,
    source,
    key,
  );
  prepared(database, "INSERT INTO search (rowid, body) VALUES (?, ?)").run(id, text);
};

/** Absolute path of a stored medium. */
export const archiveMediaFile = (paths: ArchivePaths, mediaId: string): string =>
  NodePath.join(paths.media, mediaId.slice(0, 2), mediaId);

/** The snapshot a read is about: the given one when ready, else the newest ready one, else null. */
export const resolveSnapshot = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string | undefined,
): { readonly id: string; readonly number: number } | null => {
  const row = prepared(
    database,
    "SELECT id, number FROM snapshots WHERE status = 'ready' ORDER BY id = ? DESC, number DESC LIMIT 1",
  ).get(snapshotId ?? "");
  return row === undefined ? null : { id: row.id as string, number: row.number as number };
};

const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(ArchiveSettings));

/** `meta.settings`, or null before the first confirmed import. */
export const readSettings = (database: NodeSqlite.DatabaseSync): ArchiveSettings | null => {
  const row = prepared(database, "SELECT value FROM meta WHERE key = 'settings'").get();
  return row === undefined ? null : Option.getOrNull(decodeSettings(row.value));
};

const openDatabase = (paths: ArchivePaths): NodeSqlite.DatabaseSync => {
  for (const directory of [paths.root, paths.media, paths.thumbs, paths.staging]) {
    NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
    NodeFS.chmodSync(directory, 0o700);
  }
  // SQLite would create the file readable for every local user; its -wal and -shm copy this mode.
  NodeFS.closeSync(NodeFS.openSync(paths.database, "a", 0o600));
  NodeFS.chmodSync(paths.database, 0o600);
  const database = new NodeSqlite.DatabaseSync(paths.database);
  try {
    database.exec(`
      PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA checkpoint_fullfsync = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -${CACHE_KIB};
      PRAGMA journal_size_limit = ${WAL_SIZE_LIMIT_BYTES};
    `);
    const known = database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'meta'").get();
    const version =
      known === undefined
        ? 0
        : Number(
            database.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value ??
              0,
          );
    if (version > ARCHIVE_SCHEMA_VERSION) {
      throw new AgentArchiveError({
        code: "failed",
        reason:
          "A newer version of T3 Code wrote this archive. Update T3 Code to open it. Nothing was changed.",
      });
    }
    database.exec("BEGIN IMMEDIATE");
    database.exec(ARCHIVE_SCHEMA);
    database
      .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)")
      .run(String(ARCHIVE_SCHEMA_VERSION));
    database.exec("COMMIT");
    return database;
  } catch (cause) {
    database.close();
    throw cause;
  }
};

interface AppArchive {
  /** One `close` or `remove` at a time. */
  readonly lock: Semaphore.Semaphore;
  handle: NodeSqlite.DatabaseSync | undefined;
  /** Stays the closed one while closing, so work forked then is interrupted at once. */
  scope: Scope.Closeable;
  /** While the directory is deleted, nothing may open a new file in it. */
  removing: boolean;
}

/** Keeps one open handle per app under `<directory>/<appId>/archive/`. Closes them all with its scope. */
export const makeArchiveDatabase = Effect.fn("ArchiveDatabase.make")(function* (options: {
  readonly directory: string;
}) {
  const archives = new Map<string, AppArchive>();
  let stopped = false;

  const archiveOf = (appId: string): AppArchive => {
    let archive = archives.get(appId);
    if (archive === undefined) {
      archive = {
        lock: Semaphore.makeUnsafe(1),
        handle: undefined,
        scope: Scope.makeUnsafe("parallel"),
        removing: false,
      };
      archives.set(appId, archive);
    }
    return archive;
  };

  const paths = (appId: string): ArchivePaths => {
    const root = NodePath.join(options.directory, appId, "archive");
    return {
      root,
      database: NodePath.join(root, "archive.sqlite"),
      media: NodePath.join(root, "media"),
      thumbs: NodePath.join(root, "thumbs"),
      staging: NodePath.join(root, "staging"),
    };
  };

  const isAppId = (appId: string) => appId.length <= APP_ID_MAX && APP_ID.test(appId);

  const closeHandle = (archive: AppArchive) => {
    const handle = archive.handle;
    archive.handle = undefined;
    if (handle?.isOpen) handle.close();
  };

  const handleOf = (appId: string): NodeSqlite.DatabaseSync => {
    if (!isAppId(appId)) {
      throw new AgentArchiveError({ code: "not-found", reason: "This app does not exist." });
    }
    const archive = archiveOf(appId);
    if (stopped || archive.removing) {
      throw new AgentArchiveError({
        code: "busy",
        reason: "The archive is being closed. Try again in a moment.",
      });
    }
    const location = paths(appId);
    // Whoever deletes an app's directory may race with a query that opened the file again.
    if (archive.handle !== undefined && !NodeFS.existsSync(location.database)) closeHandle(archive);
    archive.handle ??= openDatabase(location);
    return archive.handle;
  };

  // These four are untraced: every read and every job calls them, inside a span of its own.
  const exists = (appId: string) =>
    Effect.sync(
      () =>
        isAppId(appId) &&
        archives.get(appId)?.removing !== true &&
        NodeFS.existsSync(paths(appId).database),
    );

  const scope = (appId: string) => Effect.sync(() => archiveOf(appId).scope);

  const attempt = <A>(appId: string, run: () => A): Effect.Effect<A, AgentArchiveError> =>
    Effect.suspend(() => {
      try {
        return Effect.succeed(run());
      } catch (cause) {
        const error = toArchiveError(cause);
        return isArchiveError(cause)
          ? Effect.fail(error)
          : Effect.logWarning("An agent app archive operation failed", {
              appId,
              ...archiveFaultForLog(cause),
            }).pipe(Effect.andThen(Effect.fail(error)));
      }
    });

  const use: ArchiveDatabase["Service"]["use"] = (appId, run) =>
    attempt(appId, () => run(handleOf(appId)));

  const transaction: ArchiveDatabase["Service"]["transaction"] = (appId, run) =>
    attempt(appId, () => {
      const database = handleOf(appId);
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = run(database);
        database.exec("COMMIT");
        return result;
      } catch (cause) {
        if (database.isTransaction) database.exec("ROLLBACK");
        throw cause;
      }
    });

  const shutDown = (appId: string, deletes: boolean) =>
    Effect.suspend(() => {
      const archive = archiveOf(appId);
      return Scope.close(archive.scope, Exit.void).pipe(
        Effect.exit,
        Effect.andThen(
          Effect.sync(() => {
            archive.removing = deletes;
            closeHandle(archive);
          }),
        ),
        Effect.andThen(deletes ? deleteDirectory(appId) : Effect.void),
        Effect.ensuring(
          Effect.sync(() => {
            archive.removing = false;
            archive.scope = Scope.makeUnsafe("parallel");
          }),
        ),
        archive.lock.withPermit,
        Effect.uninterruptible,
      );
    });

  const deleteDirectory = (appId: string) =>
    Effect.promise(async () => {
      const location = paths(appId);
      // The database goes first: a stop halfway then leaves no archive that lists missing files.
      for (const suffix of ["", "-wal", "-shm"]) {
        await NodeFSP.rm(location.database + suffix, { force: true });
      }
      await NodeFSP.rm(location.root, { recursive: true, force: true, maxRetries: 3 });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logError("An agent app archive could not be deleted completely", {
          appId,
          ...archiveFaultForLog(Cause.squash(cause)),
        }),
      ),
    );

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...archives.keys()], (appId) => shutDown(appId, false), {
      concurrency: "unbounded",
      discard: true,
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stopped = true;
          for (const archive of archives.values()) closeHandle(archive);
        }),
      ),
    ),
  );

  return ArchiveDatabase.of({
    paths,
    exists,
    use,
    transaction,
    scope,
    close: Effect.fn("ArchiveDatabase.close")(function* (appId) {
      yield* shutDown(appId, false);
    }),
    remove: Effect.fn("ArchiveDatabase.remove")(function* (appId) {
      if (isAppId(appId)) yield* shutDown(appId, true);
    }),
    apps: Effect.sync(() =>
      NodeFS.existsSync(options.directory)
        ? NodeFS.readdirSync(options.directory).filter(
            (appId) => isAppId(appId) && NodeFS.existsSync(paths(appId).database),
          )
        : [],
    ),
  });
});

export const layer = Layer.effect(
  ArchiveDatabase,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* makeArchiveDatabase({
      directory: NodePath.join(config.stateDir, "agent-apps"),
    });
  }),
);
