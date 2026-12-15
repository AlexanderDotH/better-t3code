import type { ArchiveSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import { prepared } from "./ArchiveDatabase.ts";
import { claimLine, groundClaim, partPrompt, ReadingAnswer } from "./archiveInsightPrompts.ts";
import type { ArchiveJobFailure } from "./ArchiveJobs.ts";
import * as ArchiveModel from "./ArchiveModel.ts";
import { archiveJobFailure, Note, readSectionResults } from "./archiveResults.ts";
import {
  hashSettings,
  type PlannedSection,
  readTranscript,
  transcriptLines,
  type TranscriptMessage,
} from "./archiveSections.ts";

type Sqlite = Parameters<typeof prepared>[0];

/** About 100,000 tokens, more with very short messages, so a part fits every model with 200,000. */
const PART_CHARS = 240_000;
/** Reading more than this for one task could use up a plan's whole limit. */
export const PARTS_MAX = 24;
const PART_NOTES_CHARS = { min: 4_000, max: 12_000 } as const;
const FINDING_CHARS = 400;
const EARLIER_CHARS = 20_000;
const PASSAGE_BEFORE = 8;
const PASSAGE_AFTER = 14;

/** Consecutive sections one model call reads as a whole. */
export interface ChatPart {
  readonly number: number;
  readonly sections: ReadonlyArray<PlannedSection>;
  readonly messages: number;
  readonly fromAt: string;
  readonly toAt: string;
}

export const partHeading = ({ number, fromAt, toAt }: ChatPart, total: number) =>
  `## Part ${number} of ${total}, ${fromAt.slice(0, 10)} to ${toAt.slice(0, 10)}`;

const linesSize = (lines: ReadonlyArray<string>) =>
  lines.reduce((sum, line) => sum + JSON.stringify(line).length + 3, 0);

/** Cuts the chat at section borders into parts as large as one call can read with care. */
export const planParts = Effect.fn("archiveReading.planParts")(function* (
  database: ArchiveDatabase.ArchiveDatabase["Service"],
  appId: string,
  snapshotId: string,
  sections: ReadonlyArray<PlannedSection>,
) {
  const parts: Array<Array<PlannedSection>> = [];
  let media = new Map<string, number>();
  let room = 0;
  for (const section of sections) {
    const messages = yield* database.use(appId, (sqlite) =>
      readTranscript(sqlite, snapshotId, section),
    );
    let size = linesSize(transcriptLines(messages, { brief: true, media }));
    if (size > room) {
      parts.push([]);
      media = new Map();
      room = PART_CHARS;
      size = linesSize(transcriptLines(messages, { brief: true, media }));
    }
    parts.at(-1)!.push(section);
    room -= size;
    yield* Effect.yieldNow;
  }
  return parts.map((own, index): ChatPart => ({
    number: index + 1,
    sections: own,
    messages: own.reduce((sum, { messages }) => sum + messages, 0),
    fromAt: own[0]!.fromAt,
    toAt: own.at(-1)!.toAt,
  }));
});

export const readPart = (sqlite: Sqlite, snapshotId: string, part: ChatPart) => {
  const messages = part.sections.flatMap((section) => readTranscript(sqlite, snapshotId, section));
  return {
    ids: messages.map(({ id }) => id),
    lines: transcriptLines(messages, { brief: true }),
  };
};

/** The newest summaries that fit, of the sections before a part. */
const summariesBefore = (sqlite: Sqlite, sections: ReadonlyArray<PlannedSection>) => {
  const lines: Array<string> = [];
  let room = EARLIER_CHARS;
  for (const section of sections.toReversed()) {
    for (const { heading, summary } of readSectionResults(sqlite, [section], new Map())) {
      room -= summary.length;
      if (room < 0) return lines;
      lines.unshift(heading, summary);
    }
  }
  return lines;
};

/** The original conversation around these messages, the first ones first when not all fit. */
export const passageLines = (
  sqlite: Sqlite,
  snapshotId: string,
  messageIds: ReadonlyArray<number>,
  maxChars: number,
): { readonly lines: ReadonlyArray<string>; readonly ids: ReadonlyArray<number> } => {
  const chosen = new Map<number, TranscriptMessage>();
  let room = maxChars;
  for (const id of new Set(messageIds)) {
    const position = prepared(
      sqlite,
      "SELECT position FROM snapshot_messages WHERE snapshot_id = ? AND message_id = ?",
    ).get(snapshotId, id)?.position as number | undefined;
    if (position === undefined) continue;
    const added = readTranscript(sqlite, snapshotId, {
      first: position - PASSAGE_BEFORE,
      last: position + PASSAGE_AFTER,
    }).filter((message) => !chosen.has(message.position));
    const size = linesSize(transcriptLines(added, { brief: true }));
    if (size > room) continue;
    room -= size;
    for (const message of added) chosen.set(message.position, message);
  }
  const messages = [...chosen.values()].sort((a, b) => a.position - b.position);
  const media = new Map<string, number>();
  const lines: Array<string> = [];
  let start = 0;
  for (const [index, { position }] of messages.entries()) {
    if (messages[index + 1]?.position === position + 1) continue;
    if (start > 0) lines.push("…");
    lines.push(...transcriptLines(messages.slice(start, index + 1), { brief: true, media }));
    start = index + 1;
  }
  return { lines, ids: messages.map(({ id }) => id) };
};

/** What was found in one part. */
export const PartFindings = Schema.Struct({
  notes: Schema.Array(Note),
  /** Messages worth reading in the original, the most important first. */
  passages: Schema.Array(Schema.Number),
});
export type PartFindings = typeof PartFindings.Type;
export type FindingsByPart = Readonly<Record<string, PartFindings>>;

/** Names a task and the rules it is done by. The model is no part of it: finished work outlives a change. */
export const taskKey = (task: string, { language, instructions, people }: ArchiveSettings) =>
  hashSettings([task, language, instructions, people]);

const StoredFindings = Schema.fromJsonString(PartFindings);
const decodeFindings = Schema.decodeUnknownOption(StoredFindings);

/** The findings earlier runs of a task kept, also those for an older export. */
export const readFindings = (sqlite: Sqlite, task: string): FindingsByPart =>
  Object.fromEntries(
    prepared(sqlite, "SELECT key, findings FROM readings WHERE task = ?")
      .all(task)
      .flatMap((row) => {
        const findings = decodeFindings(row.findings);
        return Option.isNone(findings) ? [] : [[row.key as string, findings.value]];
      }),
  );

export const storeFindings = (
  sqlite: Sqlite,
  input: {
    readonly task: string;
    readonly snapshotId: string;
    readonly key: string;
    readonly findings: PartFindings;
  },
) => {
  // A report that is still being read for must not bring back what a deleted import said.
  prepared(
    sqlite,
    "INSERT OR REPLACE INTO readings (key, task, snapshot_id, findings) SELECT ?, ?, id, ? FROM snapshots WHERE id = ? AND status = 'ready'",
  ).run(input.key, input.task, JSON.stringify(input.findings), input.snapshotId);
};

/** Ties the findings a report used to its snapshot and drops what that snapshot no longer needs. */
export const keepFindings = (
  sqlite: Sqlite,
  input: {
    readonly task: string;
    readonly snapshotId: string;
    readonly keys: ReadonlyArray<string>;
  },
) => {
  const keys = JSON.stringify(input.keys);
  prepared(
    sqlite,
    "UPDATE readings SET snapshot_id = ? WHERE key IN (SELECT value FROM json_each(?))",
  ).run(input.snapshotId, keys);
  prepared(
    sqlite,
    "DELETE FROM readings WHERE task = ? AND snapshot_id = ? AND key NOT IN (SELECT value FROM json_each(?))",
  ).run(input.task, input.snapshotId, keys);
};

export const dropFindings = (sqlite: Sqlite, task: string) => {
  prepared(sqlite, "DELETE FROM readings WHERE task = ?").run(task);
};

export interface ReadingProgress {
  readonly findings: FindingsByPart;
  /** Of the parts this run is about. */
  readonly done: number;
  /** The part that was just read; null before the first one. */
  readonly latest: string | null;
}

/**
 * Reads parts of the chat for one task: every part goes into a model call of its own as a whole. At
 * most `atOnce` calls run at a time, shared by everything that uses the same reader.
 */
export const makePartReader = Effect.fnUntraced(function* (atOnce: number) {
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const model = yield* ArchiveModel.ArchiveModel;
  const places = yield* Semaphore.make(atOnce);

  return Effect.fn("archiveReading.read")(function* (input: {
    readonly appId: string;
    readonly settings: ArchiveSettings;
    readonly snapshotId: string;
    /** All sections of the snapshot, to tell what came before a part. */
    readonly sections: ReadonlyArray<PlannedSection>;
    readonly parts: ReadonlyArray<ChatPart>;
    readonly total: number;
    readonly task: string;
    readonly notesChars: number;
    readonly known: FindingsByPart;
    /** Runs before the first part and after each one, so that a restart goes on behind it. */
    readonly save: (progress: ReadingProgress) => Effect.Effect<void, ArchiveJobFailure>;
  }) {
    const { appId, parts, sections, settings, snapshotId, task } = input;
    const names = new Map(settings.people.map(({ key, name }) => [key, name]));
    const notesChars = Math.min(
      PART_NOTES_CHARS.max,
      Math.max(PART_NOTES_CHARS.min, Math.floor(input.notesChars / Math.max(1, parts.length))),
    );
    const ruled = taskKey(task, settings);
    const keyOf = (part: ChatPart) =>
      hashSettings([ruled, part.sections.map(({ id, hash }) => [id, hash])]);
    const keys = parts.map(keyOf);
    let findings = input.known;
    let failure: ArchiveJobFailure | undefined;
    const save = (latest: string | null) =>
      input.save({
        findings,
        done: keys.filter((key) => findings[key] !== undefined).length,
        latest,
      });

    const read = Effect.fnUntraced(function* (part: ChatPart) {
      const key = keyOf(part);
      // A limit or a missing permission stops every call, a single bad answer only its own part.
      if (findings[key] !== undefined || (failure !== undefined && failure.outcome !== "retry")) {
        return;
      }
      const chat = yield* database
        .use(appId, (sqlite) => ({
          ...readPart(sqlite, snapshotId, part),
          earlier: summariesBefore(
            sqlite,
            sections.filter(({ last }) => last < part.sections[0]!.first),
          ),
        }))
        .pipe(Effect.mapError(archiveJobFailure));
      const answer = yield* model.json({
        appId,
        settings,
        prompt: partPrompt(settings, {
          task,
          number: part.number,
          total: input.total,
          fromAt: part.fromAt,
          toAt: part.toAt,
          findings: Math.round(notesChars / FINDING_CHARS),
          earlier: chat.earlier,
          lines: chat.lines,
        }),
        schema: ReadingAnswer,
      });
      const shown = new Set(chat.ids);
      let room = notesChars;
      const notes = answer.findings.flatMap((finding): ReadonlyArray<Note> => {
        const claim = groundClaim({ ...finding, facet: "finding" }, shown, settings.people);
        if (claim.basis === "uncertain" || claim.claim === "") return [];
        const text = claimLine(claim, names);
        room -= text.length;
        return room < 0 ? [] : [{ text, ids: claim.messages }];
      });
      const passages = answer.passages.map(({ message }) => message).filter((id) => shown.has(id));
      findings = { ...findings, [key]: { notes, passages } };
      yield* save(key);
    });

    yield* save(null);
    yield* Effect.forEach(
      parts,
      (part) =>
        read(part).pipe(
          places.withPermit,
          Effect.catch((error) =>
            Effect.sync(() => {
              if (failure === undefined || failure.outcome === "retry") failure = error;
            }),
          ),
        ),
      { concurrency: "unbounded", discard: true },
    );
    if (failure !== undefined) return yield* failure;
    return parts.map((part, index) => ({
      part,
      key: keys[index]!,
      ...findings[keys[index]!]!,
    }));
  });
});
