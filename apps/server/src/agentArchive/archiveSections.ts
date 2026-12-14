// @effect-diagnostics nodeBuiltinImport:off -- section hashes are computed inside synchronous node:sqlite reads.
import * as NodeCrypto from "node:crypto";
import type * as NodeSqlite from "node:sqlite";

import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { prepared } from "./ArchiveDatabase.ts";
import type { ArchiveJobRequest } from "./ArchiveJobs.ts";

/**
 * About 14,000 tokens of chat. A week of 300 messages with media fits one call, and the whole prompt
 * stays far below what a model can read with care.
 */
const SECTION_CHARS = 48_000;
/** Some sixty short messages. Adjacent weeks below this share a section. */
const QUIET_WEEK_CHARS = 4_000;
/** Quiet weeks are only joined inside fixed blocks of four, so an earlier or later start moves no border. */
const QUIET_BLOCK_WEEKS = 4;
const LINE_CHARS = 25;
const MESSAGE_MAX_CHARS = 6_000;
const TRANSCRIPT_MAX_CHARS = 12_000;
const NOTE_CHARS = { summary: 400, description: 500, visibleText: 300 } as const;
const NOTE_WEIGHT = 800;
/** Opus voice messages take about 2.4 kB a second and carry about 15 characters of speech in it. */
const AUDIO_BYTES_PER_CHAR = 160;

const MINUTES_PER_DAY = 1_440;

const sha256 = (value: string) => NodeCrypto.createHash("sha256").update(value).digest("hex");

/** Export times have no zone. Read as UTC they keep their order and their distances. */
export const localMinutes = (sentAt: string): number =>
  Date.UTC(
    Number(sentAt.slice(0, 4)),
    Number(sentAt.slice(5, 7)) - 1,
    Number(sentAt.slice(8, 10)),
    Number(sentAt.slice(11, 13)),
    Number(sentAt.slice(14, 16)),
    Number(sentAt.slice(17, 19)),
  ) / 60_000;

const dayText = (day: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(day * MINUTES_PER_DAY * 60_000)).slice(0, 10);

/** Days since 1970 of the Monday that starts the message's ISO week. 1970-01-01 was a Thursday. */
const weekStart = (sentAt: string) => {
  const day = Math.floor(localMinutes(sentAt) / MINUTES_PER_DAY);
  return day - ((((day + 3) % 7) + 7) % 7);
};

/** An ISO week belongs to the year, and here also to the quarter, that holds its Thursday. */
const describeWeek = (monday: number) => {
  const thursday = dayText(monday + 3);
  const year = thursday.slice(0, 4);
  const firstDay = Math.floor(localMinutes(`${year}-01-01`) / MINUTES_PER_DAY);
  const number = Math.floor((monday + 3 - firstDay) / 7) + 1;
  const quarter = Math.floor((Number(thursday.slice(5, 7)) - 1) / 3) + 1;
  return { id: `${year}-W${String(number).padStart(2, "0")}`, period: `${year}-Q${quarter}` };
};

export const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max)} … [${text.length - max} more characters]`;

export interface PlanMessage {
  readonly id: number;
  readonly position: number;
  readonly sentAt: string;
  /** Expected characters in the prompt. Known at import, so a late transcript never moves a border. */
  readonly weight: number;
  /** Changes with the message and with what is known about its medium. */
  readonly digest: string;
}

const PlannedSection = Schema.Struct({
  id: Schema.String,
  hash: Schema.String,
  period: Schema.String,
  messages: Schema.Number,
  /** Positions in the snapshot, both included. Clocks jump, so `since` and `until` narrow them down. */
  first: Schema.Number,
  last: Schema.Number,
  since: Schema.String,
  until: Schema.String,
  fromAt: Schema.String,
  toAt: Schema.String,
});
export type PlannedSection = typeof PlannedSection.Type;

const hashSection = (digests: Iterable<string>) => sha256([...digests].join("\n"));

/**
 * Cuts one week as a reader moving forward would: a border depends only on messages before the point
 * where the section got too long, so messages added at the end never move it.
 */
const cutWeek = (week: ReadonlyArray<PlanMessage>): ReadonlyArray<ReadonlyArray<PlanMessage>> => {
  const parts: Array<ReadonlyArray<PlanMessage>> = [];
  let start = 0;
  let size = 0;
  for (let index = 0; index < week.length; index++) {
    size += week[index]!.weight;
    if (size <= SECTION_CHARS || index === start) continue;
    let border = index;
    let widest = -1;
    let before = size;
    for (let candidate = index; candidate > start; candidate--) {
      before -= week[candidate]!.weight;
      if (before < SECTION_CHARS / 2) break;
      const gap = localMinutes(week[candidate]!.sentAt) - localMinutes(week[candidate - 1]!.sentAt);
      if (gap > widest) {
        widest = gap;
        border = candidate;
      }
    }
    parts.push(week.slice(start, border));
    start = border;
    size = 0;
    for (let rest = start; rest <= index; rest++) size += week[rest]!.weight;
  }
  parts.push(week.slice(start));
  return parts;
};

/** The sections of a snapshot, oldest first. The same messages always give the same ids and hashes. */
export const planSections = (
  messages: ReadonlyArray<PlanMessage>,
): ReadonlyArray<PlannedSection> => {
  const weeks = new Map<number, Array<PlanMessage>>();
  for (const message of messages) {
    const monday = weekStart(message.sentAt);
    const week = weeks.get(monday);
    if (week === undefined) weeks.set(monday, [message]);
    else week.push(message);
  }

  const sections: Array<PlannedSection> = [];
  const add = (
    id: string,
    period: string,
    part: ReadonlyArray<PlanMessage>,
    since: number,
    until: number,
  ) => {
    let fromAt = part[0]!.sentAt;
    let toAt = fromAt;
    for (const { sentAt } of part) {
      if (sentAt < fromAt) fromAt = sentAt;
      if (sentAt > toAt) toAt = sentAt;
    }
    sections.push({
      id,
      hash: hashSection(part.map((message) => message.digest)),
      period,
      messages: part.length,
      first: part[0]!.position,
      last: part.at(-1)!.position,
      since: dayText(since),
      until: dayText(until),
      fromAt,
      toAt,
    });
  };

  let quiet: {
    readonly monday: number;
    last: number;
    readonly messages: Array<PlanMessage>;
  } | null = null;
  const blockOf = (monday: number) =>
    `${describeWeek(monday).period}:${Math.floor((monday + 3) / 7 / QUIET_BLOCK_WEEKS)}`;
  const flush = () => {
    if (quiet === null) return;
    const { id, period } = describeWeek(quiet.monday);
    add(`w:${id}:0`, period, quiet.messages, quiet.monday, quiet.last + 7);
    quiet = null;
  };
  for (const [monday, week] of [...weeks].sort(([a], [b]) => a - b)) {
    const weight = week.reduce((sum, message) => sum + message.weight, 0);
    if (weight < QUIET_WEEK_CHARS) {
      if (quiet !== null && blockOf(quiet.monday) !== blockOf(monday)) flush();
      quiet ??= { monday, last: monday, messages: [] };
      quiet.last = monday;
      quiet.messages.push(...week);
      continue;
    }
    flush();
    const { id, period } = describeWeek(monday);
    for (const [index, part] of cutWeek(week).entries()) {
      add(`w:${id}:${index}`, period, part, monday, monday + 7);
    }
  }
  flush();
  return sections;
};

const MediaNotes = Schema.Struct({
  summary: Schema.String,
  description: Schema.String,
  visibleText: Schema.String,
});
const decodeMediaNotes = Schema.decodeUnknownOption(Schema.fromJsonString(MediaNotes));

/** What a prompt says about a described medium. */
const mediaNote = (analysis: unknown): string => {
  const notes = Option.getOrNull(decodeMediaNotes(analysis));
  if (notes === null) return "";
  const summary = clip(notes.summary.trim(), NOTE_CHARS.summary);
  const description = clip(notes.description.trim(), NOTE_CHARS.description);
  const visible = clip(notes.visibleText.trim(), NOTE_CHARS.visibleText);
  return [
    summary,
    ...(description === "" || description === summary ? [] : [description]),
    ...(visible === "" ? [] : [`Text in it: "${visible}"`]),
  ].join(" ");
};

const PLAN_PAGE_SQL = `
  SELECT s.position, m.id, m.identity, m.sent_at AS sentAt, length(m.text) AS chars,
    m.media_id AS mediaId, m.media_kind AS mediaKind, f.size_bytes AS sizeBytes,
    a.analysis, t.text AS transcript
  FROM snapshot_messages s
  JOIN messages m ON m.id = s.message_id
  LEFT JOIN media f ON f.id = m.media_id
  LEFT JOIN media_analysis a ON a.media_id = m.media_id
  LEFT JOIN transcripts t ON t.media_id = m.media_id
  WHERE s.snapshot_id = ? AND s.position BETWEEN ? AND ? AND m.sent_at >= ? AND m.sent_at < ?
  ORDER BY s.position LIMIT ?`;

const planMessage = (row: Record<string, unknown>): PlanMessage => {
  const id = row.id as number;
  const chars = Math.min(row.chars as number, MESSAGE_MAX_CHARS) + LINE_CHARS;
  const base = {
    id,
    position: row.position as number,
    sentAt: row.sentAt as string,
  };
  // The id is part of the digest because stored claims name it: a message that was deleted and
  // imported again must be analysed again.
  const identity = `${id}:${row.identity as string}`;
  if (row.mediaId === null) return { ...base, weight: chars, digest: identity };
  const note = mediaNote(row.analysis);
  const transcript = (row.transcript as string | null) ?? "";
  return {
    ...base,
    weight:
      chars +
      (row.mediaKind === "audio"
        ? Math.min(
            TRANSCRIPT_MAX_CHARS,
            Math.round(((row.sizeBytes as number | null) ?? 0) / AUDIO_BYTES_PER_CHAR),
          )
        : NOTE_WEIGHT),
    digest: `${identity}:${sha256(JSON.stringify([note, transcript]))}`,
  };
};

/** One page of a snapshot for `planSections`, starting behind `after`. */
export const readPlanMessages = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  after: number,
  limit: number,
): ReadonlyArray<PlanMessage> =>
  prepared(database, PLAN_PAGE_SQL)
    .all(snapshotId, after + 1, Number.MAX_SAFE_INTEGER, "", "~", limit)
    .map(planMessage);

/** The hash a planned section has with what is known about its media now. */
export const currentSectionHash = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  section: PlannedSection,
): string =>
  hashSection(
    prepared(database, PLAN_PAGE_SQL)
      .all(snapshotId, section.first, section.last, section.since, section.until, -1)
      .map((row) => planMessage(row).digest),
  );

export interface TranscriptMessage {
  readonly position: number;
  readonly id: number;
  readonly sentAt: string;
  readonly name: string;
  readonly kind: string;
  readonly text: string;
  /** One id for all pictures that look the same. */
  readonly mediaId: string | null;
  readonly mediaKind: string | null;
  readonly mediaState: string | null;
  readonly analysis: string | null;
  readonly transcript: string | null;
}

const TRANSCRIPT_SQL = `
  SELECT s.position, m.id, m.sent_at AS sentAt, COALESCE(p.name, m.sender, '') AS name, m.kind, m.text,
    COALESCE(l.look, m.media_id) AS mediaId, m.media_kind AS mediaKind, m.media_state AS mediaState,
    a.analysis, t.text AS transcript
  FROM snapshot_messages s
  JOIN messages m ON m.id = s.message_id
  LEFT JOIN people p ON p.key = m.person_key
  LEFT JOIN media_analysis a ON a.media_id = m.media_id
  LEFT JOIN transcripts t ON t.media_id = m.media_id
  LEFT JOIN pictures l ON l.media_id = m.media_id
  WHERE s.snapshot_id = ? AND s.position BETWEEN ? AND ? AND m.sent_at >= ? AND m.sent_at < ?
  ORDER BY s.position LIMIT ? OFFSET ?`;

/** Messages with everything known about their media. `until` is excluded. */
export const readTranscript = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  range: {
    readonly first?: number;
    readonly last?: number;
    readonly since?: string;
    readonly until?: string;
    readonly limit?: number;
    readonly offset?: number;
  },
): ReadonlyArray<TranscriptMessage> =>
  prepared(database, TRANSCRIPT_SQL).all(
    snapshotId,
    range.first ?? 0,
    range.last ?? Number.MAX_SAFE_INTEGER,
    range.since ?? "",
    range.until ?? "~",
    range.limit ?? -1,
    range.offset ?? 0,
  ) as unknown as ReadonlyArray<TranscriptMessage>;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const describeMedium = (message: TranscriptMessage, seenIn: number | undefined): string => {
  const kind = message.mediaKind ?? "file";
  if (message.mediaState !== "present") return ` [${kind}: not in the export]`;
  if (seenIn !== undefined) return ` [${kind}: the same file as in #${seenIn}]`;
  const transcript = message.transcript?.trim() ?? "";
  const parts = [
    ...(message.analysis === null ? [] : [mediaNote(message.analysis)]),
    ...(transcript === "" ? [] : [`Transcript: "${clip(transcript, TRANSCRIPT_MAX_CHARS)}"`]),
  ].filter((part) => part !== "");
  return ` [${kind}: ${parts.length === 0 ? "content not analysed" : parts.join(" ")}]`;
};

/** One line per message, `#<message id> <time> <name>: <text>`, with a line before each new day. */
export const transcriptLines = (
  messages: ReadonlyArray<TranscriptMessage>,
): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  const media = new Map<string, number>();
  let day = "";
  for (const message of messages) {
    const date = message.sentAt.slice(0, 10);
    if (date !== day) {
      day = date;
      const monday = weekStart(message.sentAt);
      const weekday = Math.floor(localMinutes(date) / MINUTES_PER_DAY) - monday;
      lines.push(`--- ${date} ${WEEKDAYS[weekday]} ---`);
    }
    const seenIn = message.mediaId === null ? undefined : media.get(message.mediaId);
    if (message.mediaId !== null && seenIn === undefined) media.set(message.mediaId, message.id);
    lines.push(
      `#${message.id} ${message.sentAt.slice(11, 16)} ${
        message.kind === "system" ? "(system)" : `${message.name}:`
      } ${clip(message.text, MESSAGE_MAX_CHARS)}${
        message.mediaKind === null ? "" : describeMedium(message, seenIn)
      }`,
    );
  }
  return lines;
};

const SectionPlan = Schema.Struct({
  plannedAt: Schema.String,
  sections: Schema.Array(PlannedSection),
});
export type SectionPlan = typeof SectionPlan.Type;
const sectionPlanJson = Schema.fromJsonString(SectionPlan);
const decodePlan = Schema.decodeUnknownOption(sectionPlanJson);
const encodePlan = Schema.encodeSync(sectionPlanJson);

const PLAN_PREFIX = "plan:";

export const readPlan = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
): SectionPlan | null => {
  const row = prepared(database, "SELECT value FROM meta WHERE key = ?").get(
    `${PLAN_PREFIX}${snapshotId}`,
  );
  return row === undefined ? null : Option.getOrNull(decodePlan(row.value));
};

/** Plans of every stored snapshot, the newest snapshot first. */
export const readPlans = (
  database: NodeSqlite.DatabaseSync,
): ReadonlyArray<{ readonly snapshotId: string; readonly plan: SectionPlan }> =>
  prepared(
    database,
    "SELECT s.id, m.value FROM snapshots s JOIN meta m ON m.key = 'plan:' || s.id ORDER BY s.number DESC",
  )
    .all()
    .flatMap((row) => {
      const plan = Option.getOrNull(decodePlan(row.value));
      return plan === null ? [] : [{ snapshotId: row.id as string, plan }];
    });

export const writePlan = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  plan: SectionPlan,
): void => {
  prepared(database, "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
    `${PLAN_PREFIX}${snapshotId}`,
    encodePlan(plan),
  );
  prepared(
    database,
    "DELETE FROM meta WHERE key LIKE 'plan:%' AND substr(key, 6) NOT IN (SELECT id FROM snapshots)",
  ).run();
};

/** Sections whose media got a description or transcript after they were planned. */
export const sectionsWithNewMedia = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
  plan: SectionPlan,
): ReadonlyArray<PlannedSection> => {
  // CROSS JOIN keeps SQLite at the few changed media instead of walking the snapshot.
  const changed = prepared(
    database,
    `SELECT s.position, m.sent_at AS sentAt
     FROM (SELECT media_id FROM media_analysis WHERE updated_at >= ?1
           UNION SELECT media_id FROM transcripts WHERE updated_at >= ?1) c
     CROSS JOIN messages m ON m.media_id = c.media_id
     CROSS JOIN snapshot_messages s ON s.snapshot_id = ?2 AND s.message_id = m.id`,
  ).all(plan.plannedAt, snapshotId) as unknown as ReadonlyArray<{
    readonly position: number;
    readonly sentAt: string;
  }>;
  if (changed.length === 0) return [];
  return plan.sections.filter((section) =>
    changed.some(
      ({ position, sentAt }) =>
        position >= section.first &&
        position <= section.last &&
        sentAt >= section.since &&
        sentAt < section.until,
    ),
  );
};

/** The job that cuts a snapshot into sections and queues what changed. Safe to queue at any time. */
export const planJob = (snapshotId: string): ArchiveJobRequest => ({
  kind: "plan",
  key: `plan:${snapshotId}`,
  ref: snapshotId,
  snapshotId,
  force: true,
});

const REPORT_KINDS = ["topics", "changes", "affection", "conflict", "needs"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number] | "profile";

/** A period or report: what it reads, and the hash that tells whether that changed. */
export interface InsightUnit {
  readonly kind: "period" | "report";
  /** `2026-Q1`, `topics` or `profile:<person key>`. */
  readonly ref: string;
  readonly key: string;
  readonly reportKind: ReportKind | "period";
  readonly person: string | null;
  readonly contentHash: string;
  readonly sections: ReadonlyArray<PlannedSection>;
  /** Periods only: the sections of the period before. */
  readonly before: ReadonlyArray<PlannedSection>;
  /** Units this one reads. Their results are stored in `reports` under these keys. */
  readonly periods: ReadonlyArray<string>;
}

/**
 * A period is a calendar quarter. A month holds four or five sections, too few to tell a change from
 * one bad week, while the thirteen weeks of a quarter still fit one model call.
 */
export const insightUnits = (
  snapshotId: string,
  sections: ReadonlyArray<PlannedSection>,
  people: ReadonlyArray<string>,
): ReadonlyArray<InsightUnit> => {
  if (sections.length === 0) return [];
  const hashOf = (parts: ReadonlyArray<PlannedSection>) =>
    parts.map((section) => `${section.id}=${section.hash}`);
  const periods = [...Map.groupBy(sections, (section) => section.period)];
  const periodUnits = periods.map(([period, own], index): InsightUnit => {
    const before = periods[index - 1]?.[1] ?? [];
    return {
      kind: "period",
      ref: period,
      key: `period:${snapshotId}:${period}`,
      reportKind: "period",
      person: null,
      contentHash: sha256(JSON.stringify([hashOf(own), hashOf(before)])),
      sections: own,
      before,
      periods: [],
    };
  });
  const contentHash = sha256(JSON.stringify(hashOf(sections)));
  const report = (reportKind: ReportKind, person: string | null): InsightUnit => {
    const ref = person === null ? reportKind : `${reportKind}:${person}`;
    return {
      kind: "report",
      ref,
      key: `report:${snapshotId}:${ref}`,
      reportKind,
      person,
      contentHash,
      sections,
      before: [],
      periods: reportKind === "changes" ? periodUnits.map((unit) => unit.key) : [],
    };
  };
  return [
    ...REPORT_KINDS.map((kind) => report(kind, null)),
    ...people.map((person) => report("profile", person)),
    ...periodUnits,
  ];
};

export const hashSettings = (parts: ReadonlyArray<unknown>) =>
  sha256(JSON.stringify(parts)).slice(0, 16);
