// @effect-diagnostics nodeBuiltinImport:off -- files move inside the archive directory, beside node:sqlite's.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type * as NodeSqlite from "node:sqlite";

import {
  AgentArchiveError,
  type ArchiveChange,
  type ArchiveImport,
  type ArchiveMediaKind,
  type ArchiveMessage,
  ArchivePerson,
  ArchivePreview,
  type ArchiveSettings,
  type ArchiveSnapshot,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ArchiveAccess from "./ArchiveAccess.ts";
import { readBackupPreview, requireEmptyArchive, storeBackup } from "./archiveBackup.ts";
import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import { archiveFaultForLog, archiveMediaFile, indexSearch, prepared } from "./ArchiveDatabase.ts";
import * as ArchiveJobs from "./ArchiveJobs.ts";
import { planMediaJobs } from "./ArchiveMediaJobs.ts";
import * as ArchiveModel from "./ArchiveModel.ts";
import { UNTRUSTED_DATA_RULE, untrustedData } from "./ArchiveModel.ts";
import { MESSAGE_COLUMNS, toArchiveMessage } from "./ArchiveReads.ts";
import { planJob, readPlan } from "./archiveSections.ts";
import { ChatExportFormat, layoutFromFormat, searchableText } from "./chatExportParser.ts";
import { countAgainstPrevious, lastMessageId, removeSnapshot } from "./snapshotRemoval.ts";
import {
  type ChatExport,
  type ExportMedium,
  identify,
  readExport,
  readExportShape,
  readStagedBackup,
  stageExport,
} from "./stagedExport.ts";

export class ArchiveImports extends Context.Service<
  ArchiveImports,
  {
    /** The import in progress or waiting for review, else the latest failed one; plus every ready snapshot, newest first. */
    readonly list: (appId: string) => Effect.Effect<
      {
        readonly current: ArchiveImport | null;
        readonly snapshots: ReadonlyArray<ArchiveSnapshot>;
      },
      AgentArchiveError
    >;
    readonly preview: (
      appId: string,
      input: { readonly file: string; readonly people: ReadonlyArray<ArchivePerson> },
    ) => Effect.Effect<{ readonly importId: string }, AgentArchiveError>;
    readonly detectFormat: (
      appId: string,
      input: { readonly importId: string; readonly settings: ArchiveSettings },
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly assign: (
      appId: string,
      input: { readonly importId: string; readonly sender: string; readonly person: string | null },
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly confirm: (
      appId: string,
      input: { readonly importId: string; readonly settings: ArchiveSettings },
    ) => Effect.Effect<{ readonly importId: string }, AgentArchiveError>;
    readonly cancel: (appId: string, importId: string) => Effect.Effect<void, AgentArchiveError>;
    readonly deleteSnapshot: (
      appId: string,
      snapshotId: string,
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly compare: (
      appId: string,
      input: {
        readonly from: string;
        readonly to: string;
        readonly change?: ArchiveChange;
        readonly offset?: number;
        readonly limit?: number;
      },
    ) => Effect.Effect<
      {
        readonly total: number;
        readonly offset: number;
        readonly counts: {
          readonly added: number;
          readonly unchanged: number;
          readonly missing: number;
        };
        readonly items: ReadonlyArray<{
          readonly change: ArchiveChange;
          readonly message: ArchiveMessage;
        }>;
      },
      AgentArchiveError
    >;
    /** Startup: fails imports a stop cut short, removes their staging directory and half-stored snapshots. */
    readonly recover: Effect.Effect<void>;
  }
>()("t3/agentArchive/ArchiveImports") {}

/** Keeps each transaction well under 50 ms, with the search index. */
const MESSAGES_PER_TURN = 250;
const LOOKUPS_PER_TURN = 2_000;
const MEDIA_PER_TURN = 100;
const MISSING_FILES_SHOWN = 50;
const COMPARE_PAGE = 50;

const WORKING = ["extracting", "parsing", "importing"] as const;
const ACTIVE = `('extracting', 'parsing', 'review', 'importing')`;
const STOPPED = "The import was stopped before it finished. Import the file again.";

const People = Schema.fromJsonString(Schema.Array(ArchivePerson));
const Preview = Schema.fromJsonString(ArchivePreview);
const Format = Schema.fromJsonString(ChatExportFormat);
const decodePeople = Schema.decodeUnknownSync(People);
const encodePeople = Schema.encodeSync(People);
const decodePreview = Schema.decodeUnknownSync(Preview);
const encodePreview = Schema.encodeSync(Preview);
const decodeFormat = Schema.decodeUnknownSync(Format);
const encodeFormat = Schema.encodeSync(Format);

const invalid = (reason: string) => new AgentArchiveError({ code: "invalid", reason });
const importNotFound = () =>
  new AgentArchiveError({ code: "not-found", reason: "This import no longer exists." });
const snapshotNotFound = () =>
  new AgentArchiveError({
    code: "not-found",
    reason: "This import is no longer in the archive. Choose another one.",
  });

interface ImportRow {
  readonly id: string;
  readonly fileName: string;
  readonly status: ArchiveImport["status"];
  readonly percent: number;
  readonly error: string | null;
  readonly preview: ArchivePreview | null;
  readonly people: ReadonlyArray<ArchivePerson>;
  readonly format: ChatExportFormat | null;
  readonly snapshotId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const toImportRow = (row: Record<string, unknown>): ImportRow => ({
  id: row.id as string,
  fileName: row.file_name as string,
  status: row.status as ArchiveImport["status"],
  percent: row.percent as number,
  error: row.error as string | null,
  preview: row.preview === null ? null : decodePreview(row.preview),
  people: decodePeople(row.people),
  format: row.format === null ? null : decodeFormat(row.format),
  snapshotId: row.snapshot_id as string | null,
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

const findImport = (sqlite: NodeSqlite.DatabaseSync, importId: string): ImportRow => {
  const row = prepared(sqlite, "SELECT * FROM imports WHERE id = ?").get(importId);
  if (row === undefined) throw importNotFound();
  return toImportRow(row);
};

const findReview = (sqlite: NodeSqlite.DatabaseSync, importId: string) => {
  const row = findImport(sqlite, importId);
  if (row.status !== "review" || row.preview === null) {
    throw invalid("This import is not waiting for review.");
  }
  return { ...row, preview: row.preview };
};

const toSnapshot = (row: Record<string, unknown>): ArchiveSnapshot => ({
  snapshotId: row.id as string,
  number: row.number as number,
  fileName: row.file_name as string,
  createdAt: row.created_at as string,
  platform: row.platform as string,
  firstAt: row.first_at as string | null,
  lastAt: row.last_at as string | null,
  entries: row.entries as number,
  mediaCount: row.media_count as number,
  added: row.added as number,
  unchanged: row.unchanged as number,
  missing: row.missing as number,
});

/** The only person whose words the sender's name contains; two matches decide nothing. */
const suggestPerson = (sender: string, people: ReadonlyArray<ArchivePerson>) => {
  const name = sender.toLocaleLowerCase();
  const matching = people.filter((person) =>
    (person.match ?? [person.name]).some((word) => {
      const wanted = word.trim().normalize("NFC").toLocaleLowerCase();
      return wanted !== "" && name.includes(wanted);
    }),
  );
  return matching.length === 1 ? matching[0]!.key : null;
};

const timeRange = (messages: ChatExport["messages"]) => {
  let firstAt: string | null = null;
  let lastAt: string | null = null;
  // Clocks change and messages arrive late, so the first entry is not always the oldest.
  for (const { entry } of messages) {
    if (firstAt === null || entry.sentAt < firstAt) firstAt = entry.sentAt;
    if (lastAt === null || entry.sentAt > lastAt) lastAt = entry.sentAt;
  }
  return { firstAt, lastAt };
};

interface Comparison {
  readonly key: string;
  readonly counts: Readonly<Record<ArchiveChange, number>>;
  /** In reading order: what is gone stands before the next entry both exports hold. */
  readonly rows: ReadonlyArray<{
    readonly change: ArchiveChange;
    readonly snapshotId: string;
    readonly position: number;
  }>;
}

const unknownFormat = () =>
  invalid(
    "The model could not work out this export's format. Export the chat again with another phone language, or cancel this import.",
  );

const formatPrompt = (shape: string) => `A chat was exported as text. Name how each entry starts.

The lines below show only its shape: every digit became 9 and every letter x. Entries start with a date and a time; some lines continue the entry before.
${untrustedData("first_lines", shape.split("\n"))}
${UNTRUSTED_DATA_RULE}

Answer with "template": the start of an entry with these placeholders in place of its parts, and every other character kept as it is: {day} {month} {year} {hour} {minute} {second} {ampm} {sender} {text}.
Example: for "99.99.99, 99:99 - xxxx: xxx" the template is "{day}.{month}.{year}, {hour}:{minute} - {sender}: {text}".
Leave out {second} and {ampm} when the lines have none. Where the order of day and month is open, take the one common for the separator.`;

export const makeArchiveImports = Effect.gen(function* () {
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const access = yield* ArchiveAccess.ArchiveAccess;
  const jobs = yield* ArchiveJobs.ArchiveJobs;
  const model = yield* ArchiveModel.ArchiveModel;
  const random = yield* SecureRandom.SecureRandom;

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const newId = random.uuidV4().pipe(Effect.orDie);
  const running = new Map<string, Fiber.Fiber<unknown>>();
  const locks = new Map<string, Semaphore.Semaphore>();
  /** Held by everything that adds or deletes messages and media, so neither sees the other halfway. */
  const locked = (appId: string) => {
    let lock = locks.get(appId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(appId, lock);
    }
    return lock.withPermit;
  };
  const stagingOf = (appId: string, importId: string) =>
    NodePath.join(database.paths(appId).staging, importId);
  const removeStaging = (appId: string, importId: string) =>
    Effect.promise(() =>
      NodeFSP.rm(stagingOf(appId, importId), {
        recursive: true,
        force: true,
        maxRetries: 3,
      }).catch(() => undefined),
    );

  const setProgress = Effect.fnUntraced(function* (
    appId: string,
    importId: string,
    status: ArchiveImport["status"],
    percent: number,
  ) {
    const at = yield* now;
    yield* database.use(appId, (sqlite) =>
      prepared(
        sqlite,
        `UPDATE imports SET status = ?, percent = ?, updated_at = ? WHERE id = ? AND status IN ${ACTIVE}`,
      ).run(status, percent, at, importId),
    );
  });

  /** Writes whole percents only, so a long import stays at a hundred small writes. */
  const progressOf = (appId: string, importId: string, status: ArchiveImport["status"]) => {
    let written = 0;
    return (fraction: number) => {
      const percent = Math.min(99, Math.floor(fraction * 100));
      if (percent <= written) return Effect.void;
      written = percent;
      return setProgress(appId, importId, status, percent);
    };
  };

  /** Hands a finished import to the queue. Safe to repeat: a stop in between leaves the staging directory. */
  const finishImport = Effect.fn("ArchiveImports.finishImport")(function* (
    appId: string,
    row: Pick<ImportRow, "id" | "fileName" | "snapshotId">,
  ) {
    const { snapshotId } = row;
    if (snapshotId !== null) {
      const media = yield* database.use(appId, (sqlite) => planMediaJobs(sqlite, snapshotId));
      yield* jobs.enqueue(appId, [...media, planJob(snapshotId)]);
    }
    yield* access.removeUploadedFile(appId, row.fileName);
    yield* removeStaging(appId, row.id);
  });

  const dropSnapshot = Effect.fn("ArchiveImports.dropSnapshot")(function* (
    appId: string,
    snapshotId: string,
  ) {
    yield* removeSnapshot(database, jobs, appId, snapshotId);
    const newest = yield* database.use(appId, (sqlite) => {
      const snapshot = ArchiveDatabase.resolveSnapshot(sqlite, undefined);
      // Without a plan its analysis never began, and deleting another import must not start it.
      return snapshot === null || readPlan(sqlite, snapshot.id) === null ? null : snapshot;
    });
    // Sections are shared, so the deleted snapshot may have held the ones the newest still needs.
    if (newest !== null) yield* jobs.enqueue(appId, [planJob(newest.id)]);
  });

  /** Removes what stopped imports and deletions left. Nothing else may be working on the archive. */
  const sweep = Effect.fn("ArchiveImports.sweep")(function* (appId: string) {
    const halves = yield* database.use(appId, (sqlite) =>
      sqlite.prepare("SELECT id, status FROM snapshots WHERE status <> 'ready'").all(),
    );
    for (const { id, status } of halves) {
      // A half import never reached the queue.
      yield* status === "deleting"
        ? dropSnapshot(appId, id as string)
        : removeSnapshot(database, jobs, appId, id as string);
    }
    const staged = yield* Effect.promise(() =>
      NodeFSP.readdir(database.paths(appId).staging).catch(() => []),
    );
    for (const importId of staged) {
      const row = yield* database.use(appId, (sqlite) => {
        const found = prepared(sqlite, "SELECT * FROM imports WHERE id = ?").get(importId);
        return found === undefined ? undefined : toImportRow(found);
      });
      if (row?.status === "completed") yield* finishImport(appId, row);
      else if (row === undefined || row.status === "failed" || row.status === "cancelled") {
        yield* removeStaging(appId, importId);
      }
    }
  });

  const markFailed = Effect.fn("ArchiveImports.markFailed")(function* (
    appId: string,
    importId: string,
    error: string,
  ) {
    const at = yield* now;
    yield* database.use(appId, (sqlite) =>
      sqlite
        .prepare(
          `UPDATE imports SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status IN ${ACTIVE}`,
        )
        .run(error, at, importId),
    );
  });

  const reasonOf = (appId: string, cause: Cause.Cause<AgentArchiveError>) => {
    const failure = cause.reasons.find(Cause.isFailReason);
    if (failure !== undefined) return Effect.succeed(failure.error.reason);
    return Effect.logError("An agent app archive import failed", {
      appId,
      ...archiveFaultForLog(Cause.squash(cause)),
    }).pipe(Effect.as("The import failed for an unexpected reason. Import the file again."));
  };

  /**
   * Works on one import in the app's scope. Whatever ends the work early leaves the import failed.
   * Callers are uninterruptible: a client that leaves must not leave an import nobody works on.
   */
  const start = Effect.fn("ArchiveImports.start")(function* (
    appId: string,
    importId: string,
    work: Effect.Effect<void, AgentArchiveError>,
  ) {
    const settle = Effect.fnUntraced(
      function* (cause: Cause.Cause<AgentArchiveError>) {
        // Also the way out when the app is closed or deleted: no time to clean up, the next start does.
        if (Cause.hasInterrupts(cause)) return yield* markFailed(appId, importId, STOPPED);
        yield* markFailed(appId, importId, yield* reasonOf(appId, cause));
        yield* locked(appId)(sweep(appId));
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("An agent app archive import could not be cleaned up", {
          appId,
          ...archiveFaultForLog(Cause.squash(cause)),
        }),
      ),
    );
    const scope = yield* database.scope(appId);
    const fiber = yield* work.pipe(
      Effect.interruptible,
      Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : settle(exit.cause))),
      Effect.exit,
      Effect.forkIn(scope),
    );
    running.set(appId, fiber);
  });

  const storedPersonOf = (sqlite: NodeSqlite.DatabaseSync, sender: string) =>
    (prepared(sqlite, "SELECT person_key FROM senders WHERE sender = ?").get(sender)?.person_key ??
      null) as string | null;

  /** How much of the export the archive already holds, and what analysing the rest sends out. */
  const countKnown = Effect.fn("ArchiveImports.countKnown")(function* (
    appId: string,
    chat: ChatExport,
    personOf: (sender: string) => string | null,
  ) {
    const entries = chat.messages.length;
    let knownEntries = 0;
    const isEmpty = yield* database.use(
      appId,
      (sqlite) => sqlite.prepare("SELECT 1 FROM messages LIMIT 1").get() === undefined,
    );
    if (!isEmpty) {
      const identities = yield* identify(chat.messages, personOf);
      for (let at = 0; at < identities.length; at += LOOKUPS_PER_TURN) {
        knownEntries += yield* database.use(appId, (sqlite) => {
          const lookup = prepared(sqlite, "SELECT 1 FROM messages WHERE identity = ?");
          return identities
            .slice(at, at + LOOKUPS_PER_TURN)
            .filter((identity) => lookup.get(identity) !== undefined).length;
        });
        yield* Effect.yieldNow;
      }
    }

    let knownMedia = 0;
    const external = {
      images: 0,
      videos: 0,
      documents: 0,
      transcription: 0,
      transcriptionBytes: 0,
    };
    yield* database.use(appId, (sqlite) => {
      const stored = prepared(
        sqlite,
        `SELECT EXISTS (SELECT 1 FROM media_analysis WHERE media_id = m.id) AS analysed,
                EXISTS (SELECT 1 FROM transcripts WHERE media_id = m.id) AS transcribed
         FROM media m WHERE id = ?`,
      );
      // Two files that claim one name wait for the issue job; neither is analysed by itself.
      const undecided = new Set(
        chat.issues
          .filter((issue) => issue.kind === "ambiguous-file")
          .flatMap((issue) => issue.context.mediaIds),
      );
      for (const { media } of chat.messages) if (media?.id) undecided.delete(media.id);
      for (const medium of chat.media.values()) {
        const known = stored.get(medium.id);
        if (known !== undefined) knownMedia += 1;
        if (undecided.has(medium.id)) continue;
        if (medium.kind === "audio") {
          if (known?.transcribed === 1) continue;
          external.transcription += 1;
          external.transcriptionBytes += medium.sizeBytes;
          continue;
        }
        if (medium.kind === "video" && known?.transcribed !== 1) external.transcription += 1;
        if (known?.analysed === 1) continue;
        if (medium.kind === "image" || medium.kind === "sticker") external.images += 1;
        else if (medium.kind === "video") external.videos += 1;
        else external.documents += 1;
      }
    });
    return {
      newEntries: entries - knownEntries,
      knownEntries,
      newMedia: chat.media.size - knownMedia,
      knownMedia,
      external: {
        ...external,
        // One more job looks at everything that could not be matched.
        model:
          external.images + external.videos + external.documents + (chat.issues.length > 0 ? 1 : 0),
      },
    } satisfies Partial<ArchivePreview>;
  });

  const previewOf = Effect.fn("ArchiveImports.previewOf")(function* (
    appId: string,
    chat: ChatExport,
    people: ReadonlyArray<ArchivePerson>,
  ) {
    const counts = new Map<string, number>();
    const missing = new Set<string>();
    let systemEntries = 0;
    let references = 0;
    let referencesResolved = 0;
    let omittedMedia = 0;
    for (const { entry, media } of chat.messages) {
      if (entry.sender === null) systemEntries += 1;
      else counts.set(entry.sender, (counts.get(entry.sender) ?? 0) + 1);
      if (media === null) continue;
      if (media.state === "omitted") omittedMedia += 1;
      else {
        references += 1;
        if (media.state === "present") referencesResolved += 1;
        else if (media.name !== null) missing.add(media.name);
      }
    }
    const known = new Set(people.map((person) => person.key));
    const senders = yield* database.use(appId, (sqlite) =>
      [...counts]
        .sort(([, left], [, right]) => right - left)
        .map(([sender, count]) => {
          const stored = storedPersonOf(sqlite, sender);
          return {
            sender,
            count,
            person: stored !== null && known.has(stored) ? stored : suggestPerson(sender, people),
          };
        }),
    );
    const kinds = new Map<ArchiveMediaKind, { count: number; bytes: number }>();
    for (const medium of chat.media.values()) {
      const total = kinds.get(medium.kind) ?? { count: 0, bytes: 0 };
      kinds.set(medium.kind, {
        count: total.count + 1,
        bytes: total.bytes + medium.sizeBytes,
      });
    }
    const persons = new Map(senders.map(({ sender, person }) => [sender, person]));
    return {
      platform: chat.platform,
      ...timeRange(chat.messages),
      entries: chat.messages.length,
      systemEntries,
      senders,
      media: [...kinds].map(([kind, total]) => ({ kind, ...total })),
      references,
      referencesResolved,
      omittedMedia,
      missingFiles: [...missing].slice(0, MISSING_FILES_SHOWN),
      missingFileCount: missing.size,
      unparsedLines: chat.unparsedLines,
      ...(yield* countKnown(appId, chat, (sender) => persons.get(sender) ?? null)),
    } satisfies ArchivePreview;
  });

  const writeReview = Effect.fn("ArchiveImports.writeReview")(function* (
    appId: string,
    importId: string,
    input: {
      readonly preview?: ArchivePreview;
      readonly format?: ChatExportFormat;
      readonly error?: string;
    },
  ) {
    const at = yield* now;
    yield* database.use(appId, (sqlite) =>
      sqlite
        .prepare(
          `UPDATE imports SET status = 'review', percent = 100, error = ?, updated_at = ?,
             preview = coalesce(?, preview), format = coalesce(?, format)
           WHERE id = ? AND status IN ${ACTIVE}`,
        )
        .run(
          input.error ?? null,
          at,
          input.preview === undefined ? null : encodePreview(input.preview),
          input.format === undefined ? null : encodeFormat(input.format),
          importId,
        ),
    );
  });

  const list: ArchiveImports["Service"]["list"] = Effect.fn("ArchiveImports.list")(
    function* (appId) {
      if (!(yield* database.exists(appId))) return { current: null, snapshots: [] };
      return yield* database.use(appId, (sqlite) => {
        const latest = sqlite.prepare("SELECT * FROM imports ORDER BY rowid DESC LIMIT 1").get();
        const row = latest === undefined ? undefined : toImportRow(latest);
        return {
          current:
            row === undefined || row.status === "completed" || row.status === "cancelled"
              ? null
              : {
                  importId: row.id,
                  fileName: row.fileName,
                  status: row.status,
                  percent: row.percent,
                  error: row.error,
                  preview: row.preview,
                  snapshotId: row.snapshotId,
                  createdAt: row.createdAt,
                  updatedAt: row.updatedAt,
                },
          snapshots: sqlite
            .prepare("SELECT * FROM snapshots WHERE status = 'ready' ORDER BY number DESC")
            .all()
            .map(toSnapshot),
        };
      });
    },
  );

  const preview: ArchiveImports["Service"]["preview"] = Effect.fn("ArchiveImports.preview")(
    function* (appId, { file, people }) {
      if (new Set(people.map((person) => person.key)).size !== people.length) {
        return yield* invalid(
          "Two people have the same key. Give every person a key of their own.",
        );
      }
      const upload = yield* access.uploadedFile(appId, file);
      const importId = yield* newId;
      const at = yield* now;
      yield* database.transaction(appId, (sqlite) => {
        const active = sqlite
          .prepare(`SELECT status FROM imports WHERE status IN ${ACTIVE} LIMIT 1`)
          .get();
        if (active !== undefined) {
          throw new AgentArchiveError({
            code: "busy",
            reason:
              active.status === "review"
                ? "Another import is waiting for review. Confirm or cancel it first."
                : "Another import is still running. Wait until it is done, or cancel it.",
          });
        }
        sqlite
          .prepare(
            `INSERT INTO imports (id, file_name, status, people, created_at, updated_at)
             VALUES (?, ?, 'extracting', ?, ?, ?)`,
          )
          .run(importId, file, encodePeople(people), at, at);
      });
      const directory = stagingOf(appId, importId);
      yield* start(
        appId,
        importId,
        Effect.gen(function* () {
          yield* locked(appId)(sweep(appId));
          yield* stageExport({
            archivePath: upload.path,
            directory,
            onProgress: progressOf(appId, importId, "extracting"),
          });
          yield* setProgress(appId, importId, "parsing", 0);
          const backup = yield* readStagedBackup(directory);
          if (backup !== null) {
            yield* database.use(appId, requireEmptyArchive);
            return yield* writeReview(appId, importId, {
              preview: yield* readBackupPreview(backup),
            });
          }
          const chat = yield* readExport(directory, null);
          yield* setProgress(appId, importId, "parsing", 50);
          yield* writeReview(appId, importId, { preview: yield* previewOf(appId, chat, people) });
        }),
      );
      return { importId };
    },
    Effect.uninterruptible,
  );

  const detectFormat: ArchiveImports["Service"]["detectFormat"] = Effect.fn(
    "ArchiveImports.detectFormat",
  )(function* (appId, { importId, settings }) {
    const at = yield* now;
    const row = yield* database.transaction(appId, (sqlite) => {
      const review = findReview(sqlite, importId);
      if (review.preview.archive !== undefined) {
        throw invalid("This file is an exported archive, so its format is known. Confirm it.");
      }
      sqlite
        .prepare("UPDATE imports SET status = 'parsing', percent = 0, updated_at = ? WHERE id = ?")
        .run(at, importId);
      return review;
    });
    const directory = stagingOf(appId, importId);
    const ask = Effect.gen(function* () {
      const shape = yield* readExportShape(directory);
      const format = yield* model
        .json({
          appId,
          settings: yield* access.withAgent(appId, settings),
          prompt: formatPrompt(shape),
          schema: ChatExportFormat,
        })
        .pipe(Effect.mapError((failure) => invalid(failure.reason)));
      if (layoutFromFormat(format) === null) return yield* unknownFormat();
      const chat = yield* readExport(directory, format);
      if (chat.messages.length <= row.preview.entries) return yield* unknownFormat();
      return { format, preview: yield* previewOf(appId, chat, row.people) };
    });
    yield* start(
      appId,
      importId,
      ask.pipe(
        Effect.flatMap((found) => writeReview(appId, importId, found)),
        // Whatever could be read before stays there to import or cancel.
        Effect.catchIf(
          (error) => error.code === "invalid",
          (error) => writeReview(appId, importId, { error: error.reason }),
        ),
      ),
    );
  }, Effect.uninterruptible);

  const assign: ArchiveImports["Service"]["assign"] = Effect.fn("ArchiveImports.assign")(
    function* (appId, { importId, sender, person }) {
      const update = yield* database.transaction(appId, (sqlite) => {
        const row = findReview(sqlite, importId);
        if (!row.preview.senders.some((candidate) => candidate.sender === sender)) {
          throw invalid("This sender is not in the export.");
        }
        if (person !== null && !row.people.some((candidate) => candidate.key === person)) {
          throw invalid("This person is not one of the app's people.");
        }
        const next: ArchivePreview = {
          ...row.preview,
          senders: row.preview.senders.map((candidate) =>
            candidate.sender === sender ? { ...candidate, person } : candidate,
          ),
        };
        sqlite
          .prepare("UPDATE imports SET preview = ? WHERE id = ?")
          .run(encodePreview(next), importId);
        return { preview: next, format: row.format };
      });
      const chat = yield* readExport(stagingOf(appId, importId), update.format);
      const persons = new Map(
        update.preview.senders.map((candidate) => [candidate.sender, candidate.person]),
      );
      const counts = yield* countKnown(appId, chat, (name) => persons.get(name) ?? null);
      const at = yield* now;
      yield* database.transaction(appId, (sqlite) => {
        const row = findReview(sqlite, importId);
        sqlite
          .prepare("UPDATE imports SET preview = ?, error = NULL, updated_at = ? WHERE id = ?")
          .run(encodePreview({ ...row.preview, ...counts }), at, importId);
      });
    },
    (effect, appId) => locked(appId)(effect),
  );

  const storeMedia = Effect.fn("ArchiveImports.storeMedia")(function* (
    appId: string,
    media: ReadonlyArray<ExportMedium>,
    onProgress: (fraction: number) => Effect.Effect<void, AgentArchiveError>,
  ) {
    const paths = database.paths(appId);
    const at = yield* now;
    for (let start = 0; start < media.length; start += MEDIA_PER_TURN) {
      const batch = media.slice(start, start + MEDIA_PER_TURN);
      // Rows first: a stop in between leaves rows without a file, which the next sweep finds.
      yield* database.transaction(appId, (sqlite) => {
        const insert = prepared(
          sqlite,
          `INSERT INTO media (id, name, kind, mime_type, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
        );
        for (const medium of batch) {
          insert.run(medium.id, medium.name, medium.kind, medium.mimeType, medium.sizeBytes, at);
        }
      });
      yield* Effect.tryPromise({
        try: async () => {
          for (const medium of batch) {
            const target = archiveMediaFile(paths, medium.id);
            const stored = await NodeFSP.stat(target).catch(() => undefined);
            if (stored?.size === medium.sizeBytes) continue;
            await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true, mode: 0o700 });
            await NodeFSP.rename(medium.path, target);
          }
        },
        catch: () =>
          new AgentArchiveError({
            code: "failed",
            reason: "The unpacked files could not be stored. Import the file again.",
          }),
      });
      yield* onProgress((start + batch.length) / media.length);
    }
  });

  const storeMessages = Effect.fn("ArchiveImports.storeMessages")(function* (
    appId: string,
    snapshotId: string,
    chat: ChatExport,
    personOf: (sender: string) => string | null,
    onProgress: (fraction: number) => Effect.Effect<void, AgentArchiveError>,
  ) {
    const identities = yield* identify(chat.messages, personOf);
    const ids: number[] = [];
    for (let start = 0; start < chat.messages.length; start += MESSAGES_PER_TURN) {
      yield* database.transaction(appId, (sqlite) => {
        const insert = prepared(
          sqlite,
          `INSERT INTO messages (id, identity, sent_at, sender, person_key, kind, text, raw,
             media_id, media_name, media_kind, media_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const known = prepared(sqlite, "SELECT id FROM messages WHERE identity = ?");
        const link = prepared(
          sqlite,
          "INSERT INTO snapshot_messages (snapshot_id, position, message_id) VALUES (?, ?, ?)",
        );
        let lastId = lastMessageId(sqlite);
        const end = Math.min(start + MESSAGES_PER_TURN, chat.messages.length);
        for (let position = start; position < end; position++) {
          const { entry, media } = chat.messages[position]!;
          const identity = identities[position]!;
          let id = known.get(identity)?.id as number | undefined;
          if (id === undefined) {
            id = ++lastId;
            insert.run(
              id,
              identity,
              entry.sentAt,
              entry.sender,
              entry.sender === null ? null : personOf(entry.sender),
              entry.kind,
              entry.text,
              entry.raw,
              media?.id ?? null,
              media?.name ?? null,
              media?.kind ?? null,
              media?.state ?? null,
            );
            indexSearch(sqlite, "message", id, searchableText(entry.text));
          }
          link.run(snapshotId, position, id);
          ids.push(id);
        }
      });
      yield* onProgress(ids.length / chat.messages.length);
      yield* Effect.yieldNow;
    }
    for (let start = 0; start < chat.issues.length; start += MESSAGES_PER_TURN) {
      yield* database.transaction(appId, (sqlite) => {
        const insert = prepared(
          sqlite,
          "INSERT INTO issues (snapshot_id, kind, raw, context, sent_at, message_id) VALUES (?, ?, ?, ?, ?, ?)",
        );
        for (const issue of chat.issues.slice(start, start + MESSAGES_PER_TURN)) {
          insert.run(
            snapshotId,
            issue.kind,
            issue.raw,
            JSON.stringify(issue.context),
            issue.sentAt,
            issue.message === null ? null : ids[issue.message]!,
          );
        }
      });
      yield* Effect.yieldNow;
    }
  });

  const confirm: ArchiveImports["Service"]["confirm"] = Effect.fn("ArchiveImports.confirm")(
    function* (appId, { importId, settings }) {
      const snapshotId = yield* newId;
      const at = yield* now;
      const row = yield* database.transaction(appId, (sqlite) => {
        const review = findReview(sqlite, importId);
        if (review.preview.entries === 0) {
          throw invalid(
            "No message could be read from this export. Let the model find out its format first.",
          );
        }
        if (review.preview.archive !== undefined) requireEmptyArchive(sqlite);
        sqlite
          .prepare(
            `UPDATE imports SET status = 'importing', percent = 0, error = NULL, snapshot_id = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(snapshotId, at, importId);
        return review;
      });
      const people = new Map(
        [...row.people, ...settings.people].map((person) => [person.key, person.name]),
      );
      const persons = new Map(row.preview.senders.map(({ sender, person }) => [sender, person]));
      const personOf = (sender: string) => persons.get(sender) ?? null;
      const progress = progressOf(appId, importId, "importing");

      /** `finish` makes what was stored visible, and names the snapshot to analyse. */
      const complete = Effect.fnUntraced(function* (
        finish: (sqlite: NodeSqlite.DatabaseSync) => string,
      ) {
        const doneAt = yield* now;
        return yield* database.transaction(appId, (sqlite) => {
          const person = sqlite.prepare(
            "INSERT INTO people (key, name) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name",
          );
          for (const [key, name] of people) person.run(key, name);
          const sender = sqlite.prepare(
            "INSERT INTO senders (sender, person_key) VALUES (?, ?) ON CONFLICT (sender) DO UPDATE SET person_key = excluded.person_key",
          );
          for (const [name, key] of persons) sender.run(name, key);
          sqlite
            .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)")
            .run(JSON.stringify(settings));
          const stored = finish(sqlite);
          const { changes } = sqlite
            .prepare(
              `UPDATE imports SET status = 'completed', percent = 100, snapshot_id = ?, updated_at = ?
               WHERE id = ? AND status = 'importing'`,
            )
            .run(stored, doneAt, importId);
          if (changes === 0) throw invalid(STOPPED);
          return stored;
        });
      });

      const storeArchive = Effect.gen(function* () {
        const files = yield* readStagedBackup(stagingOf(appId, importId));
        return yield* complete(
          yield* storeBackup({ database, appId, files: files ?? [], onProgress: progress }),
        );
      });

      const storeChat = Effect.gen(function* () {
        const chat = yield* readExport(stagingOf(appId, importId), row.format);
        yield* progress(0.05);
        yield* database.transaction(appId, (sqlite) =>
          sqlite
            .prepare(
              `INSERT INTO snapshots (id, number, file_name, file_sha256, platform, status, created_at)
               VALUES (?, (SELECT coalesce(max(number), 0) + 1 FROM snapshots), ?, ?, ?, 'importing', ?)`,
            )
            .run(snapshotId, row.fileName, chat.sha256, chat.platform, at),
        );
        yield* storeMedia(appId, [...chat.media.values()], (fraction) =>
          progress(0.05 + fraction * 0.25),
        );
        yield* storeMessages(appId, snapshotId, chat, personOf, (fraction) =>
          progress(0.3 + fraction * 0.65),
        );
        const { firstAt, lastAt } = timeRange(chat.messages);
        return yield* complete((sqlite) => {
          countAgainstPrevious(sqlite, snapshotId);
          sqlite
            .prepare(
              `UPDATE snapshots SET status = 'ready', first_at = ?, last_at = ?, media_count =
                 (SELECT COUNT(DISTINCT m.media_id) FROM snapshot_messages s JOIN messages m ON m.id = s.message_id
                  WHERE s.snapshot_id = snapshots.id)
               WHERE id = ?`,
            )
            .run(firstAt, lastAt, snapshotId);
          return snapshotId;
        });
      });
      yield* start(
        appId,
        importId,
        locked(appId)(row.preview.archive === undefined ? storeChat : storeArchive).pipe(
          Effect.flatMap((stored) =>
            finishImport(appId, { id: importId, fileName: row.fileName, snapshotId: stored }),
          ),
        ),
      );
      return { importId };
    },
    Effect.uninterruptible,
  );

  const cancel: ArchiveImports["Service"]["cancel"] = Effect.fn("ArchiveImports.cancel")(function* (
    appId,
    importId,
  ) {
    const at = yield* now;
    const row = yield* database.transaction(appId, (sqlite) => {
      const found = findImport(sqlite, importId);
      if (found.status === "completed") {
        throw invalid(
          "This import is already complete. Delete it from the list of imports instead.",
        );
      }
      sqlite
        .prepare("UPDATE imports SET status = 'cancelled', updated_at = ? WHERE id = ?")
        .run(at, importId);
      return found;
    });
    const fiber = running.get(appId);
    if (fiber !== undefined && WORKING.some((status) => status === row.status)) {
      yield* Fiber.interrupt(fiber);
    }
    yield* locked(appId)(sweep(appId));
    if (row.status !== "cancelled") yield* access.removeUploadedFile(appId, row.fileName);
  }, Effect.uninterruptible);

  const deleteSnapshot: ArchiveImports["Service"]["deleteSnapshot"] = Effect.fn(
    "ArchiveImports.deleteSnapshot",
  )(function* (appId, snapshotId) {
    yield* database.use(appId, (sqlite) => {
      const importing = sqlite.prepare("SELECT 1 FROM imports WHERE status = 'importing'").get();
      if (importing !== undefined) {
        throw new AgentArchiveError({
          code: "busy",
          reason: "An import is still running. Wait until it is done, then delete this one.",
        });
      }
      const found = sqlite
        .prepare("SELECT 1 FROM snapshots WHERE id = ? AND status = 'ready'")
        .get(snapshotId);
      if (found === undefined) throw snapshotNotFound();
    });
    comparisons.delete(appId);
    const scope = yield* database.scope(appId);
    // In the app's scope, so a client that leaves does not stop it halfway.
    const fiber = yield* locked(appId)(dropSnapshot(appId, snapshotId)).pipe(Effect.forkIn(scope));
    yield* Fiber.join(fiber);
  });

  const messageIdsOf = Effect.fnUntraced(function* (appId: string, snapshotId: string) {
    const ids: number[] = [];
    for (let more = true; more;) {
      const page = yield* database.use(appId, (sqlite) =>
        prepared(
          sqlite,
          `SELECT message_id AS id FROM snapshot_messages
           WHERE snapshot_id = ? AND position >= ? ORDER BY position LIMIT ?`,
        ).all(snapshotId, ids.length, LOOKUPS_PER_TURN),
      );
      for (const row of page) ids.push(row.id as number);
      more = page.length === LOOKUPS_PER_TURN;
      yield* Effect.yieldNow;
    }
    return ids;
  });

  /** The last one per app: a ready snapshot never changes, and its pages are read one after another. */
  const comparisons = new Map<string, Comparison>();
  const comparisonOf = Effect.fn("ArchiveImports.comparisonOf")(function* (
    appId: string,
    from: string,
    to: string,
  ) {
    const key = `${from}:${to}`;
    const known = comparisons.get(appId);
    if (known?.key === key) return known;
    const before = yield* messageIdsOf(appId, from);
    const after = yield* messageIdsOf(appId, to);
    const kept = new Set(after);
    const goneBefore = new Map<number, Comparison["rows"][number][]>();
    let gone: Comparison["rows"][number][] = [];
    for (const [position, id] of before.entries()) {
      if (!kept.has(id)) gone.push({ change: "missing", snapshotId: from, position });
      else if (gone.length > 0) {
        goneBefore.set(id, gone);
        gone = [];
      }
    }
    const old = new Set(before);
    const counts = { added: 0, unchanged: 0, missing: 0 };
    const rows: Comparison["rows"][number][] = [];
    for (const [position, id] of after.entries()) {
      const change = old.has(id) ? "unchanged" : "added";
      counts[change] += 1;
      for (const row of goneBefore.get(id) ?? []) rows.push(row);
      rows.push({ change, snapshotId: to, position });
    }
    for (const row of gone) rows.push(row);
    counts.missing = rows.length - after.length;
    const comparison = { key, counts, rows };
    comparisons.set(appId, comparison);
    return comparison;
  });

  const compare: ArchiveImports["Service"]["compare"] = Effect.fn("ArchiveImports.compare")(
    function* (appId, { from, to, change, offset = 0, limit = COMPARE_PAGE }) {
      if (!(yield* database.exists(appId))) return yield* snapshotNotFound();
      const ready = yield* database.use(appId, (sqlite) =>
        [from, to].every(
          (snapshotId) => ArchiveDatabase.resolveSnapshot(sqlite, snapshotId)?.id === snapshotId,
        ),
      );
      if (!ready) return yield* snapshotNotFound();
      const { counts, rows } = yield* comparisonOf(appId, from, to);
      const wanted = change === undefined ? rows : rows.filter((row) => row.change === change);
      const items = yield* database.use(appId, (sqlite) => {
        const message = prepared(
          sqlite,
          `SELECT ${MESSAGE_COLUMNS} FROM snapshot_messages s JOIN messages m ON m.id = s.message_id
           WHERE s.snapshot_id = ? AND s.position = ?`,
        );
        return wanted.slice(offset, offset + limit).flatMap((row) => {
          const found = message.get(row.snapshotId, row.position);
          return found === undefined
            ? []
            : [{ change: row.change, message: toArchiveMessage(found) }];
        });
      });
      return { total: wanted.length, offset, counts, items };
    },
  );

  const recover = database.apps.pipe(
    Effect.flatMap((apps) =>
      Effect.forEach(
        apps,
        (appId) =>
          Effect.gen(function* () {
            const at = yield* now;
            yield* database.use(appId, (sqlite) =>
              sqlite
                .prepare(
                  `UPDATE imports SET status = 'failed', error = ?, updated_at = ?
                   WHERE status IN ('extracting', 'parsing', 'importing')`,
                )
                .run(STOPPED, at),
            );
            yield* locked(appId)(sweep(appId));
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("An agent app archive could not be recovered", {
                appId,
                ...archiveFaultForLog(Cause.squash(cause)),
              }),
            ),
          ),
        { discard: true },
      ),
    ),
    Effect.withSpan("ArchiveImports.recover"),
  );

  const service = ArchiveImports.of({
    list,
    preview,
    detectFormat,
    assign,
    confirm,
    cancel,
    deleteSnapshot,
    compare,
    recover,
  });
  return {
    ...service,
    /** Test hook: resolves when the app's latest background work has ended. */
    settled: (appId: string) =>
      Effect.suspend(() => {
        const fiber = running.get(appId);
        return fiber === undefined ? Effect.void : Effect.asVoid(Fiber.await(fiber));
      }),
  };
});

export const layer = Layer.effect(ArchiveImports, makeArchiveImports);
