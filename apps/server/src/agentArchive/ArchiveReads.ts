import type * as NodeSqlite from "node:sqlite";

import {
  AgentArchiveError,
  ArchiveMediaAnalysis,
  ArchiveTranscript,
  type ArchiveIssue,
  type ArchiveJobState,
  type ArchiveMedia,
  type ArchiveMediaDetail,
  type ArchiveMediaKind,
  type ArchiveMessage,
  type ArchiveQuery,
  type ArchiveSource,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import {
  prepared,
  resolveSnapshot,
  SEARCH_HIT_END,
  SEARCH_HIT_START,
  type SearchSource,
} from "./ArchiveDatabase.ts";
import { readPlan } from "./archiveSections.ts";
import { twinsOf } from "./pictureTwins.ts";

interface Page<Item> {
  readonly total: number;
  readonly offset: number;
  readonly items: ReadonlyArray<Item>;
}

export interface ArchiveSearchHit {
  readonly source: SearchSource;
  /** The row's id as text: a message, medium, section or report. */
  readonly ref: string;
  readonly excerpt: string;
  readonly message: ArchiveSource | null;
}

export class ArchiveReads extends Context.Service<
  ArchiveReads,
  {
    readonly messages: (
      appId: string,
      query: Extract<ArchiveQuery, { view: "messages" }>,
    ) => Effect.Effect<Page<ArchiveMessage>, AgentArchiveError>;
    readonly media: (
      appId: string,
      query: Extract<ArchiveQuery, { view: "media" }>,
    ) => Effect.Effect<Page<ArchiveMedia>, AgentArchiveError>;
    readonly mediaItem: (
      appId: string,
      query: { readonly mediaId: string; readonly snapshotId?: string | undefined },
    ) => Effect.Effect<ArchiveMediaDetail, AgentArchiveError>;
    readonly issues: (
      appId: string,
      query: Extract<ArchiveQuery, { view: "issues" }>,
    ) => Effect.Effect<Page<ArchiveIssue>, AgentArchiveError>;
    /** Ranked hits across messages, transcripts, media descriptions, sections and reports of one snapshot. For the chat agent. */
    readonly search: (
      appId: string,
      input: {
        readonly snapshotId: string;
        readonly text: string;
        readonly sources?: ReadonlyArray<SearchSource> | undefined;
        readonly person?: string | undefined;
        readonly from?: string | undefined;
        readonly to?: string | undefined;
        readonly limit: number;
      },
    ) => Effect.Effect<ReadonlyArray<ArchiveSearchHit>, AgentArchiveError>;
    /** The sources for message ids, dropping every id that is not in the snapshot, in the given order. */
    readonly sources: (
      appId: string,
      input: { readonly snapshotId: string; readonly messageIds: ReadonlyArray<number> },
    ) => Effect.Effect<ReadonlyArray<ArchiveSource>, AgentArchiveError>;
  }
>()("t3/agentArchive/ArchiveReads") {}

const SUMMARY_MAX = 240;

/** A SELECT list over `messages m JOIN snapshot_messages s`, read by `toArchiveMessage` and `toArchiveSource`. */
export const MESSAGE_COLUMNS = `
  m.id AS message_id, s.position AS position, m.sent_at AS sent_at, m.sender AS sender,
  m.person_key AS person_key, (SELECT name FROM people WHERE key = m.person_key) AS person_name,
  m.kind AS kind, m.text AS text, m.media_id AS media_id, m.media_name AS media_name,
  m.media_kind AS media_kind, m.media_state AS media_state,
  (SELECT mime_type FROM media WHERE id = m.media_id) AS media_mime_type,
  coalesce(
    (SELECT json_extract(analysis, '$.summary') FROM media_analysis WHERE media_id = m.media_id),
    (SELECT substr(text, 1, ${SUMMARY_MAX + 1}) FROM transcripts WHERE media_id = m.media_id)
  ) AS media_summary`;

type Row = Readonly<Record<string, unknown>>;

const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
};

/** The person's name, else the sender as exported; empty for system entries. */
const nameOf = (row: Row): string =>
  row.kind === "system" ? "" : ((row.person_name ?? row.sender ?? "") as string);

/** Maps a row selected with MESSAGE_COLUMNS. */
export const toArchiveMessage = (row: Row, excerpt: string | null = null): ArchiveMessage => ({
  messageId: row.message_id as number,
  position: row.position as number,
  sentAt: row.sent_at as string,
  sender: row.sender as string | null,
  person: row.person_key as string | null,
  name: nameOf(row),
  kind: row.kind as ArchiveMessage["kind"],
  text: row.text as string,
  media:
    row.media_state === null
      ? null
      : {
          mediaId: row.media_id as string | null,
          name: (row.media_name ?? "") as string,
          kind: (row.media_kind ?? "other") as ArchiveMediaKind,
          mimeType: (row.media_mime_type ?? "") as string,
          state: row.media_state as "present" | "missing" | "omitted",
          summary:
            typeof row.media_summary === "string" ? shorten(row.media_summary, SUMMARY_MAX) : null,
        },
  excerpt,
});

const SOURCE_EXCERPT_MAX = 200;

/** Maps a row selected with MESSAGE_COLUMNS. */
const toArchiveSource = (row: Row): ArchiveSource => ({
  messageId: row.message_id as number,
  position: row.position as number,
  sentAt: row.sent_at as string,
  name: nameOf(row),
  excerpt: shorten(
    [row.text, row.media_summary, row.media_name].find(
      (text): text is string => typeof text === "string" && text.trim() !== "",
    ) ?? "",
    SOURCE_EXCERPT_MAX,
  ),
  mediaId: row.media_id as string | null,
});

const PAGE_DEFAULT = 50;
const MAX_WORDS = 32;
const EXCERPT_WORDS = 24;
const RANKED_EXCERPT_WORDS = 48;
const RANKED_MAX = 100;
const LOOSE_MAX_ENTRIES = 6_000;
const ALL_SOURCES: ReadonlyArray<SearchSource> = [
  "message",
  "transcript",
  "media",
  "section",
  "report",
];
const MAX_MEDIA_SOURCES = 100;

const EMPTY_PAGE = { total: 0, offset: 0, items: [] };

type Values = ReadonlyArray<NodeSqlite.SQLInputValue>;

/** Either an FTS5 expression, or, for a search without letters such as an emoji, the text to look for. */
type Search =
  | { readonly kind: "words"; readonly all: string; readonly terms: ReadonlyArray<string> }
  | { readonly kind: "symbols"; readonly text: string };

/** The index drops accents, so "uber" finds "über"; these are the spellings it keeps apart. */
const spellings = (word: string, isPrefix: boolean): ReadonlyArray<string> => [
  ...new Set([
    word,
    word.replace(/ß/giu, "ss"),
    // Half typed, "stras" may still become "straße".
    word.replace(isPrefix ? /ss|s$/gi : /ss/gi, "ß"),
    word.replace(/[äöü]/gi, (letter) => ({ ä: "ae", ö: "oe", ü: "ue" })[letter.toLowerCase()]!),
  ]),
];

/** Every word becomes a quoted phrase, so nothing a user types reaches FTS5 as syntax. */
const parseSearch = (text: string): Search | undefined => {
  const typed = text
    .normalize("NFC")
    .replace(/\p{Cc}/gu, " ")
    .trim();
  if (typed === "") return undefined;
  const words = typed
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, MAX_WORDS);
  if (words.length === 0) return { kind: "symbols", text: typed };
  const terms = words.map((word, index) => {
    // One letter starts thousands of words, which costs much and finds nothing in particular.
    const isPrefix = index === words.length - 1 && !/^[a-z0-9]$/i.test(word);
    const phrases = spellings(word, isPrefix).map(
      (form) => `"${form.replaceAll('"', " ")}"${isPrefix ? "*" : ""}`,
    );
    return phrases.length === 1 ? phrases[0]! : `(${phrases.join(" OR ")})`;
  });
  return { kind: "words", all: terms.join(" AND "), terms };
};

/** `**` marks the hits, so asterisks of the text are kept apart with an invisible space. */
const markHits = (text: string): string =>
  text
    .replace(/\s+/g, " ")
    .replace(new RegExp(`\\*(?=[*${SEARCH_HIT_START}${SEARCH_HIT_END}])`, "g"), "*​")
    .replace(new RegExp(`(?<=[${SEARCH_HIT_START}${SEARCH_HIT_END}])\\*`, "g"), "​*")
    .replaceAll(SEARCH_HIT_START, "**")
    .replaceAll(SEARCH_HIT_END, "**");

const symbolExcerpt = (text: string, symbols: string): string => {
  const at = text.indexOf(symbols);
  if (at < 0) return markHits(shorten(text, SOURCE_EXCERPT_MAX));
  const before = text.slice(0, at);
  const after = text.slice(at + symbols.length);
  const start = Array.from(before).slice(-60).join("");
  const end = Array.from(after).slice(0, 120).join("");
  return markHits(
    `${start.length < before.length ? "…" : ""}${start}${SEARCH_HIT_START}${symbols}${SEARCH_HIT_END}${end}${end.length < after.length ? "…" : ""}`,
  );
};

/** Excerpts by index row. The row ids narrow one run of the expression instead of repeating it per row. */
const readExcerpts = (
  database: NodeSqlite.DatabaseSync,
  expression: string,
  docs: ReadonlyArray<number>,
  words: number,
): Map<number, string> => {
  if (docs.length === 0) return new Map();
  return new Map(
    prepared(
      database,
      `SELECT rowid AS id, snippet(search, 0, '${SEARCH_HIT_START}', '${SEARCH_HIT_END}', '…', ${words}) AS excerpt
       FROM search WHERE search MATCH ? AND rowid BETWEEN ? AND ?
         AND +rowid IN (SELECT value FROM json_each(?))`,
    )
      .all(
        expression,
        docs.reduce((low, id) => Math.min(low, id)),
        docs.reduce((high, id) => Math.max(high, id)),
        JSON.stringify(docs),
      )
      .map((row) => [row.id as number, markHits(row.excerpt as string)]),
  );
};

/** A date without a time covers its whole day, since every longer time starts with it. */
const untilInclusive = (to: string) => `${to}~`;

const messageFilters = (filter: {
  readonly person?: string | undefined;
  readonly mediaKind?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}): { readonly sql: string; readonly values: Values } => {
  const conditions: Array<readonly [string, string | undefined]> = [
    ["m.person_key = ?", filter.person],
    ["m.media_kind = ?", filter.mediaKind],
    ["m.sent_at >= ?", filter.from],
    ["m.sent_at <= ?", filter.to === undefined ? undefined : untilInclusive(filter.to)],
  ];
  const used = conditions.filter(([, value]) => value !== undefined);
  return {
    sql: used.map(([condition]) => ` AND ${condition}`).join(""),
    values: used.map(([, value]) => value!),
  };
};

/** The messages an FTS5 expression leads to; a transcript or description leads to every message with that medium. */
const HIT_MESSAGES = `
  SELECT rowid AS id FROM search WHERE search MATCH ? AND rowid > 0
  UNION
  SELECT m.id FROM search f JOIN search_docs d ON d.id = f.rowid JOIN messages m ON m.media_id = d.ref
  WHERE search MATCH ? AND f.rowid < 0 AND d.source IN ('transcript', 'media')`;

const readRows = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  messageIds: ReadonlyArray<number>,
) =>
  prepared(
    database,
    `SELECT ${MESSAGE_COLUMNS} FROM json_each(?) ids
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ? AND s.message_id = ids.value
     CROSS JOIN messages m ON m.id = s.message_id ORDER BY ids.key`,
  ).all(JSON.stringify(messageIds), snapshotId);

const readMessages = (
  database: NodeSqlite.DatabaseSync,
  query: Extract<ArchiveQuery, { view: "messages" }>,
): Page<ArchiveMessage> => {
  const snapshot = resolveSnapshot(database, query.snapshotId);
  if (snapshot === null) return EMPTY_PAGE;
  const limit = query.limit ?? PAGE_DEFAULT;

  const wholeSnapshot = (offset: number): Page<ArchiveMessage> => ({
    total: prepared(
      database,
      "SELECT count(*) AS total FROM snapshot_messages WHERE snapshot_id = ?",
    ).get(snapshot.id)!.total as number,
    offset,
    items: prepared(
      database,
      `SELECT ${MESSAGE_COLUMNS} FROM (
         SELECT position, message_id FROM snapshot_messages
         WHERE snapshot_id = ? ORDER BY position LIMIT ? OFFSET ?
       ) s CROSS JOIN messages m ON m.id = s.message_id ORDER BY s.position`,
    )
      .all(snapshot.id, limit, offset)
      .map((row) => toArchiveMessage(row)),
  });

  if (query.around !== undefined) {
    const before = prepared(
      database,
      `SELECT (SELECT count(*) FROM snapshot_messages b
               WHERE b.snapshot_id = s.snapshot_id AND b.position < s.position) AS before
       FROM snapshot_messages s WHERE s.snapshot_id = ? AND s.message_id = ?`,
    ).get(snapshot.id, query.around)?.before as number | undefined;
    if (before !== undefined) return wholeSnapshot(before - (before % limit));
  }

  const offset = query.offset ?? 0;
  const search = query.query === undefined ? undefined : parseSearch(query.query);
  const filters = messageFilters(query);
  if (search === undefined && filters.sql === "") return wholeSnapshot(offset);

  const [from, values]: readonly [string, Values] =
    search?.kind === "words"
      ? [
          `(${HIT_MESSAGES}) h CROSS JOIN snapshot_messages s ON s.snapshot_id = ? AND s.message_id = h.id`,
          [search.all, search.all, snapshot.id],
        ]
      : ["snapshot_messages s", []];
  const matching = prepared(
    database,
    `SELECT s.message_id AS id FROM ${from}
     ${filters.sql === "" && search?.kind === "words" ? "" : "CROSS JOIN messages m ON m.id = s.message_id"}
     WHERE s.snapshot_id = ?${filters.sql}${search?.kind === "symbols" ? " AND instr(m.text, ?) > 0" : ""}
     ORDER BY s.position`,
  ).all(
    ...values,
    snapshot.id,
    ...filters.values,
    ...(search?.kind === "symbols" ? [search.text] : []),
  );
  const rows = readRows(
    database,
    snapshot.id,
    matching.slice(offset, offset + limit).map((row) => row.id as number),
  );
  return { total: matching.length, offset, items: withExcerpts(database, rows, search) };
};

const withExcerpts = (
  database: NodeSqlite.DatabaseSync,
  rows: ReadonlyArray<Row>,
  search: Search | undefined,
): ReadonlyArray<ArchiveMessage> => {
  if (search === undefined) return rows.map((row) => toArchiveMessage(row));
  if (search.kind === "symbols") {
    return rows.map((row) => toArchiveMessage(row, symbolExcerpt(row.text as string, search.text)));
  }
  const own = readExcerpts(
    database,
    search.all,
    rows.map((row) => row.message_id as number),
    EXCERPT_WORDS,
  );
  const mediaIds = rows.flatMap((row) =>
    row.media_id === null || own.has(row.message_id as number) ? [] : [row.media_id],
  );
  const docs = prepared(
    database,
    `SELECT id, ref FROM search_docs
     WHERE source IN ('transcript', 'media') AND ref IN (SELECT value FROM json_each(?)) ORDER BY source`,
  ).all(JSON.stringify(mediaIds));
  const found = readExcerpts(
    database,
    search.all,
    docs.map((doc) => doc.id as number),
    EXCERPT_WORDS,
  );
  // A transcript sorts last and so wins over a description of the same medium.
  const ofMedia = new Map(
    docs.flatMap((doc) => {
      const excerpt = found.get(doc.id as number);
      return excerpt === undefined ? [] : [[doc.ref, excerpt] as const];
    }),
  );
  return rows.map((row) =>
    toArchiveMessage(
      row,
      own.get(row.message_id as number) ?? ofMedia.get(row.media_id as string) ?? null,
    ),
  );
};

const decodeAnalysis = Schema.decodeUnknownOption(Schema.fromJsonString(ArchiveMediaAnalysis));
const decodeSegments = Schema.decodeUnknownOption(
  Schema.fromJsonString(ArchiveTranscript.fields.segments),
);

interface MediaUse {
  /** The file to show: of a picture that was sent in several sizes, the largest. */
  readonly mediaId: string;
  /** Every file of that picture; just the one for anything else. */
  readonly mediaIds: ReadonlyArray<string>;
  readonly references: number;
  readonly messageId: number | null;
}

const MEDIA_COLUMNS = "f.id, COALESCE(l.look, f.id) AS look, l.width * l.height AS pixels";

/** Puts the files that look the same together, in the place of the first. */
const joinTwins = (
  rows: ReadonlyArray<Record<string, NodeSqlite.SQLOutputValue>>,
): ReadonlyArray<MediaUse> => {
  const joined = new Map<
    string,
    { -readonly [Key in keyof MediaUse]: MediaUse[Key] } & { pixels: number }
  >();
  for (const row of rows) {
    const look = row.look as string;
    const mediaId = row.id as string;
    const pixels = (row.pixels ?? 0) as number;
    const known = joined.get(look);
    if (known === undefined) {
      joined.set(look, {
        mediaId,
        mediaIds: [mediaId],
        references: row.uses as number,
        messageId: row.message_id as number | null,
        pixels,
      });
      continue;
    }
    known.mediaIds = [...known.mediaIds, mediaId];
    known.references += row.uses as number;
    if (pixels > known.pixels) {
      known.mediaId = mediaId;
      known.pixels = pixels;
    }
  }
  return [...joined.values()];
};

/** Every medium of a snapshot in the order of its first message, then those no message mentions. */
const readMediaUses = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  filter: { readonly kind?: string | undefined; readonly person?: string | undefined },
): ReadonlyArray<MediaUse> => {
  const person = filter.person ?? null;
  const uses = prepared(
    database,
    `SELECT ${MEDIA_COLUMNS}, count(*) AS uses, min(s.position) AS first,
       m.id AS message_id, total(m.person_key IS ?3) > 0 AS by_person
     FROM messages m INDEXED BY messages_media
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ?1 AND s.message_id = m.id
     CROSS JOIN media f ON f.id = m.media_id
     LEFT JOIN pictures l ON l.media_id = f.id
     WHERE m.media_id IS NOT NULL AND (?2 IS NULL OR f.kind = ?2)
     GROUP BY m.media_id ORDER BY first`,
  ).all(snapshotId, filter.kind ?? null, person);
  if (person !== null) {
    const theirs = new Set(uses.filter((row) => row.by_person === 1).map((row) => row.look));
    return joinTwins(uses.filter((row) => theirs.has(row.look)));
  }
  const used = new Set(uses.map((row) => row.id));
  const unmentioned = prepared(
    database,
    `SELECT DISTINCT ${MEDIA_COLUMNS}, 0 AS uses, NULL AS message_id
     FROM issues i CROSS JOIN json_each(i.context, '$.mediaIds') j
     CROSS JOIN media f ON f.id = j.value LEFT JOIN pictures l ON l.media_id = f.id
     WHERE i.snapshot_id = ?1 AND i.kind = 'unreferenced-file' AND (?2 IS NULL OR f.kind = ?2)`,
  )
    .all(snapshotId, filter.kind ?? null)
    .filter((row) => !used.has(row.id));
  return joinTwins([...uses, ...unmentioned]);
};

/** Media whose transcript, description, caption or file name matches. */
const matchingMedia = (database: NodeSqlite.DatabaseSync, search: Search): ReadonlySet<string> => {
  const rows =
    search.kind === "symbols"
      ? prepared(
          database,
          `SELECT media_id AS id FROM messages WHERE media_id IS NOT NULL AND instr(text, ?) > 0`,
        ).all(search.text)
      : prepared(
          database,
          `SELECT d.ref AS id FROM search f JOIN search_docs d ON d.id = f.rowid
           WHERE search MATCH ? AND f.rowid < 0 AND d.source IN ('transcript', 'media')
           UNION
           SELECT m.media_id FROM search f CROSS JOIN messages m ON m.id = f.rowid
           WHERE search MATCH ? AND f.rowid > 0 AND m.media_id IS NOT NULL`,
        ).all(search.all, search.all);
  return new Set(rows.map((row) => row.id as string));
};

const readMediaRows = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  uses: ReadonlyArray<MediaUse>,
): ReadonlyArray<ArchiveMedia> => {
  const ids = JSON.stringify(uses.map((use) => use.mediaId));
  const files = new Map(
    prepared(
      database,
      `SELECT f.id, f.name, f.kind, f.mime_type, f.size_bytes, f.duration_ms,
         a.media_id IS NOT NULL AS analysed, t.media_id IS NOT NULL AS transcribed,
         coalesce(json_extract(a.analysis, '$.summary'), substr(t.text, 1, ${SUMMARY_MAX + 1})) AS summary
       FROM json_each(?) ids CROSS JOIN media f ON f.id = ids.value
       LEFT JOIN media_analysis a ON a.media_id = f.id LEFT JOIN transcripts t ON t.media_id = f.id`,
    )
      .all(ids)
      .map((row) => [row.id as string, row]),
  );
  const jobs = new Map<
    string,
    { readonly state: ArchiveJobState; readonly error: string | null }
  >();
  for (const row of prepared(
    database,
    `SELECT ref, kind, state, error FROM jobs
     WHERE ref IN (SELECT value FROM json_each(?)) AND kind IN ('image', 'video', 'audio', 'document', 'other')
     ORDER BY id`,
  ).all(ids)) {
    const state = row.state as ArchiveJobState;
    jobs.set(`${row.kind === "audio" ? "transcript" : "analysis"}:${row.ref as string}`, {
      state,
      error: state === "failed" || state === "blocked" ? (row.error as string | null) : null,
    });
  }
  const firstMessages = new Map(
    readRows(
      database,
      snapshotId,
      uses.flatMap((use) => use.messageId ?? []),
    ).map((row) => [row.message_id as number, row]),
  );
  return uses.flatMap((use) => {
    const file = files.get(use.mediaId);
    if (file === undefined) return [];
    const first = use.messageId === null ? undefined : firstMessages.get(use.messageId);
    // A picture's result can come from the job of another file that looks the same.
    const analysis =
      file.analysed === 1
        ? { state: "done" as const, error: null }
        : jobs.get(`analysis:${use.mediaId}`);
    const transcript = jobs.get(`transcript:${use.mediaId}`);
    return [
      {
        mediaId: use.mediaId,
        name: file.name as string,
        kind: file.kind as ArchiveMediaKind,
        mimeType: file.mime_type as string,
        sizeBytes: file.size_bytes as number,
        durationMs: file.duration_ms as number | null,
        references: use.references,
        firstAt: (first?.sent_at ?? null) as string | null,
        firstMessageId: use.messageId,
        senderName: first === undefined ? "" : nameOf(first),
        analysisState: analysis?.state ?? "none",
        transcriptState: transcript?.state ?? (file.transcribed === 1 ? "done" : "none"),
        error: analysis?.error ?? transcript?.error ?? null,
        summary: typeof file.summary === "string" ? shorten(file.summary, SUMMARY_MAX) : null,
      },
    ];
  });
};

const readMedia = (
  database: NodeSqlite.DatabaseSync,
  query: Extract<ArchiveQuery, { view: "media" }>,
): Page<ArchiveMedia> => {
  const snapshot = resolveSnapshot(database, query.snapshotId);
  if (snapshot === null) return EMPTY_PAGE;
  const offset = query.offset ?? 0;
  const search = query.query === undefined ? undefined : parseSearch(query.query);
  let uses = readMediaUses(database, snapshot.id, query);
  if (search !== undefined) {
    const matching = matchingMedia(database, search);
    const typed = query.query!.trim().toLowerCase();
    const named = new Set(
      prepared(database, "SELECT id FROM media WHERE instr(lower(name), ?) > 0")
        .all(typed)
        .map((row) => row.id as string),
    );
    uses = uses.filter((use) => use.mediaIds.some((id) => matching.has(id) || named.has(id)));
  }
  return {
    total: uses.length,
    offset,
    items: readMediaRows(
      database,
      snapshot.id,
      uses.slice(offset, offset + (query.limit ?? PAGE_DEFAULT)),
    ),
  };
};

const mediaNotFound = () =>
  new AgentArchiveError({ code: "not-found", reason: "This file is no longer in the archive." });

const readMediaItem = (
  database: NodeSqlite.DatabaseSync,
  query: { readonly mediaId: string; readonly snapshotId?: string | undefined },
): ArchiveMediaDetail => {
  const snapshotId = resolveSnapshot(database, query.snapshotId)?.id ?? "";
  const mediaIds = twinsOf(database, query.mediaId);
  const messages = prepared(
    database,
    `SELECT m.id FROM json_each(?) twin CROSS JOIN messages m ON m.media_id = twin.value
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ? AND s.message_id = m.id
     ORDER BY s.position`,
  )
    .all(JSON.stringify(mediaIds), snapshotId)
    .map((row) => row.id as number);
  const media = readMediaRows(database, snapshotId, [
    {
      mediaId: query.mediaId,
      mediaIds,
      references: messages.length,
      messageId: messages[0] ?? null,
    },
  ])[0];
  if (media === undefined) throw mediaNotFound();
  const stored = prepared(
    database,
    `SELECT f.extracted_text, a.analysis, t.text, t.language, t.segments, t.provider_deleted
     FROM media f LEFT JOIN media_analysis a ON a.media_id = f.id LEFT JOIN transcripts t ON t.media_id = f.id
     WHERE f.id = ?`,
  ).get(query.mediaId)!;
  return {
    ...media,
    analysis: stored.analysis === null ? null : Option.getOrNull(decodeAnalysis(stored.analysis)),
    transcript:
      stored.text === null
        ? null
        : {
            text: stored.text as string,
            language: stored.language as string | null,
            segments: Option.getOrElse(decodeSegments(stored.segments), () => []),
            providerDeleted: stored.provider_deleted === 1,
          },
    extractedText: stored.extracted_text as string | null,
    sources: readRows(database, snapshotId, messages.slice(0, MAX_MEDIA_SOURCES)).map(
      toArchiveSource,
    ),
  };
};

const readIssues = (
  database: NodeSqlite.DatabaseSync,
  query: Extract<ArchiveQuery, { view: "issues" }>,
): Page<ArchiveIssue> => {
  const snapshot = resolveSnapshot(database, query.snapshotId);
  if (snapshot === null) return EMPTY_PAGE;
  const offset = query.offset ?? 0;
  return {
    total: prepared(database, "SELECT count(*) AS total FROM issues WHERE snapshot_id = ?").get(
      snapshot.id,
    )!.total as number,
    offset,
    items: prepared(
      database,
      `SELECT id, kind, raw, state, note, sent_at FROM issues WHERE snapshot_id = ?
       ORDER BY id LIMIT ? OFFSET ?`,
    )
      .all(snapshot.id, query.limit ?? PAGE_DEFAULT, offset)
      .map((row) => ({
        issueId: row.id as number,
        kind: row.kind as ArchiveIssue["kind"],
        raw: row.raw as string,
        state: row.state as ArchiveIssue["state"],
        note: row.note as string | null,
        sentAt: row.sent_at as string | null,
      })),
  };
};

interface RankedDoc {
  readonly doc: number;
  readonly source: SearchSource;
  readonly ref: string;
  readonly messageId: number | null;
}

type RankedSearch = Parameters<ArchiveReads["Service"]["search"]>[1];

/** Sections keep their id across snapshots, so only those analysed from exactly this snapshot's text count. */
const sectionsOf = (
  database: NodeSqlite.DatabaseSync,
  input: RankedSearch,
): ReadonlySet<string> => {
  // A section covers everyone in the chat, so a search for one person leaves it out.
  if (input.person !== undefined) return new Set();
  const planned = new Map(
    readPlan(database, input.snapshotId)?.sections.map((section) => [section.id, section.hash]),
  );
  return new Set(
    prepared(database, "SELECT id, input_hash FROM sections WHERE to_at >= ? AND from_at <= ?")
      .all(input.from ?? "", untilInclusive(input.to ?? ""))
      .filter((row) => planned.get(row.id as string) === row.input_hash)
      .map((row) => row.id as string),
  );
};

const reportsOf = (database: NodeSqlite.DatabaseSync, input: RankedSearch): ReadonlySet<string> =>
  new Set(
    prepared(
      database,
      `SELECT id FROM reports WHERE snapshot_id = ?1 AND (?2 IS NULL OR person_key = ?2)
         AND (?3 IS NULL OR to_at >= ?3) AND (?4 IS NULL OR from_at <= ?4)`,
    )
      .all(
        input.snapshotId,
        input.person ?? null,
        input.from ?? null,
        input.to === undefined ? null : untilInclusive(input.to),
      )
      .map((row) => row.id as string),
  );

const rankedMessages = (
  database: NodeSqlite.DatabaseSync,
  input: RankedSearch,
  expression: string,
): ReadonlyArray<RankedDoc> => {
  const filters = messageFilters(input);
  return prepared(
    database,
    `SELECT f.rowid AS id FROM search f
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ? AND s.message_id = f.rowid
     CROSS JOIN messages m ON m.id = f.rowid
     WHERE search MATCH ? AND f.rowid > 0${filters.sql} ORDER BY f.rank LIMIT ?`,
  )
    .all(input.snapshotId, expression, ...filters.values, input.limit)
    .map((row) => {
      const id = row.id as number;
      return { doc: id, source: "message", ref: String(id), messageId: id };
    });
};

/** Transcripts, media descriptions, sections and reports. */
const rankedOthers = (
  database: NodeSqlite.DatabaseSync,
  input: RankedSearch,
  expression: string,
  sources: ReadonlySet<SearchSource>,
): ReadonlyArray<RankedDoc> => {
  const filters = messageFilters(input);
  const docs: Array<RankedDoc> = [];

  const scoped = {
    section: sources.has("section") ? sectionsOf(database, input) : new Set<string>(),
    report: sources.has("report") ? reportsOf(database, input) : new Set<string>(),
  };
  const firstUse = prepared(
    database,
    `SELECT m.id FROM messages m
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ? AND s.message_id = m.id
     WHERE m.media_id = ?${filters.sql} ORDER BY s.position LIMIT 1`,
  );
  for (const row of prepared(
    database,
    `SELECT f.rowid AS id, d.source, d.ref FROM search f
     CROSS JOIN search_docs d ON d.id = f.rowid
     WHERE search MATCH ? AND f.rowid < 0 ORDER BY f.rank`,
  ).all(expression)) {
    const source = row.source as Exclude<SearchSource, "message">;
    const ref = row.ref as string;
    if (!sources.has(source)) continue;
    let messageId: number | null = null;
    if (source === "section" || source === "report") {
      if (!scoped[source].has(ref)) continue;
    } else {
      const use = firstUse.get(input.snapshotId, ref, ...filters.values);
      if (use === undefined) continue;
      messageId = use.id as number;
    }
    docs.push({ doc: row.id as number, source, ref, messageId });
    if (docs.length === input.limit) break;
  }
  return docs;
};

/** The ranking favours short texts, so messages take turns with the rest instead of crowding it out. */
const rankedDocs = (
  database: NodeSqlite.DatabaseSync,
  input: RankedSearch,
  expression: string,
): ReadonlyArray<RankedDoc> => {
  const sources = new Set(input.sources ?? ALL_SOURCES);
  const messages = sources.delete("message") ? rankedMessages(database, input, expression) : [];
  const others = sources.size === 0 ? [] : rankedOthers(database, input, expression, sources);
  return Array.from({ length: Math.max(messages.length, others.length) })
    .flatMap((_, place) => [...messages.slice(place, place + 1), ...others.slice(place, place + 1)])
    .slice(0, input.limit);
};

/** Any of the words, the rarest first, until they lead to too many entries to rank quickly. */
const looseExpression = (
  database: NodeSqlite.DatabaseSync,
  terms: ReadonlyArray<string>,
): string | undefined => {
  let budget = LOOSE_MAX_ENTRIES;
  const chosen: Array<string> = [];
  const counted = terms
    .map((term) => ({
      term,
      entries: prepared(
        database,
        "SELECT count(*) AS entries FROM (SELECT 1 FROM search WHERE search MATCH ? LIMIT ?)",
      ).get(term, LOOSE_MAX_ENTRIES)!.entries as number,
    }))
    .toSorted((one, other) => one.entries - other.entries);
  for (const { term, entries } of counted) {
    if (entries === 0) continue;
    budget -= entries;
    if (budget < 0) break;
    chosen.push(term);
  }
  return chosen.length === 0 ? undefined : chosen.join(" OR ");
};

const searchSymbols = (
  database: NodeSqlite.DatabaseSync,
  input: RankedSearch,
  symbols: string,
): ReadonlyArray<ArchiveSearchHit> => {
  if (input.sources !== undefined && !input.sources.includes("message")) return [];
  const filters = messageFilters(input);
  const ids = prepared(
    database,
    `SELECT m.id FROM snapshot_messages s CROSS JOIN messages m ON m.id = s.message_id
     WHERE s.snapshot_id = ?${filters.sql} AND instr(m.text, ?) > 0 ORDER BY s.position DESC LIMIT ?`,
  )
    .all(input.snapshotId, ...filters.values, symbols, input.limit)
    .map((row) => row.id as number);
  return readRows(database, input.snapshotId, ids).map((row) => ({
    source: "message",
    ref: String(row.message_id),
    excerpt: symbolExcerpt(row.text as string, symbols),
    message: toArchiveSource(row),
  }));
};

const searchRanked = (
  database: NodeSqlite.DatabaseSync,
  request: RankedSearch,
): ReadonlyArray<ArchiveSearchHit> => {
  const input = { ...request, limit: Math.min(request.limit, RANKED_MAX) };
  const search = parseSearch(input.text);
  if (search === undefined || input.limit < 1) return [];
  if (search.kind === "symbols") return searchSymbols(database, input, search.text);

  const excerpts = new Map<number, string>();
  const find = (expression: string) => {
    const docs = rankedDocs(database, input, expression).filter((hit) => !excerpts.has(hit.doc));
    for (const part of [docs.filter((hit) => hit.doc > 0), docs.filter((hit) => hit.doc < 0)]) {
      const ids = part.map((hit) => hit.doc);
      for (const [doc, excerpt] of readExcerpts(database, expression, ids, RANKED_EXCERPT_WORDS)) {
        excerpts.set(doc, excerpt);
      }
    }
    return docs;
  };
  const strict = find(search.all);
  // Questions rarely hold exactly the words of a message, so single words fill up what is missing.
  const loose =
    search.terms.length > 1 && strict.length < input.limit
      ? looseExpression(database, search.terms)
      : undefined;
  const hits = [...strict, ...(loose === undefined ? [] : find(loose))].slice(0, input.limit);
  const messages = new Map(
    readRows(database, input.snapshotId, [
      ...new Set(hits.flatMap((hit) => hit.messageId ?? [])),
    ]).map((row) => [row.message_id as number, toArchiveSource(row)]),
  );
  return hits.map((hit) => ({
    source: hit.source,
    ref: hit.ref,
    excerpt: excerpts.get(hit.doc) ?? "",
    message: hit.messageId === null ? null : (messages.get(hit.messageId) ?? null),
  }));
};

export const makeArchiveReads = Effect.gen(function* () {
  const archive = yield* ArchiveDatabase.ArchiveDatabase;

  const read = Effect.fnUntraced(function* <A>(
    appId: string,
    empty: A,
    run: (database: NodeSqlite.DatabaseSync) => A,
  ) {
    return (yield* archive.exists(appId)) ? yield* archive.use(appId, run) : empty;
  });

  return ArchiveReads.of({
    messages: Effect.fn("ArchiveReads.messages")((appId, query) =>
      read(appId, EMPTY_PAGE, (database) => readMessages(database, query)),
    ),
    media: Effect.fn("ArchiveReads.media")((appId, query) =>
      read(appId, EMPTY_PAGE, (database) => readMedia(database, query)),
    ),
    mediaItem: Effect.fn("ArchiveReads.mediaItem")(function* (appId, query) {
      if (!(yield* archive.exists(appId))) return yield* mediaNotFound();
      return yield* archive.use(appId, (database) => readMediaItem(database, query));
    }),
    issues: Effect.fn("ArchiveReads.issues")((appId, query) =>
      read(appId, EMPTY_PAGE, (database) => readIssues(database, query)),
    ),
    search: Effect.fn("ArchiveReads.search")((appId, input) =>
      read(appId, [], (database) => searchRanked(database, input)),
    ),
    sources: Effect.fn("ArchiveReads.sources")((appId, input) =>
      read(appId, [], (database) =>
        readRows(database, input.snapshotId, input.messageIds).map(toArchiveSource),
      ),
    ),
  });
});

export const layer = Layer.effect(ArchiveReads, makeArchiveReads);
