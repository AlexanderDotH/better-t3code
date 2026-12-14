import type { ArchiveOverview } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { type ArchiveDatabase, prepared } from "./ArchiveDatabase.ts";
import { localMinutes } from "./archiveSections.ts";
import { searchableText } from "./chatExportParser.ts";

/** A silence this long ends a conversation. */
const CONVERSATION_GAP_MINUTES = 6 * 60;
/** Charts of a large group stay small; the list of people still names everyone. */
const CHART_PEOPLE = 12;

export interface StatisticsMessage {
  readonly sentAt: string;
  readonly person: string | null;
  readonly name: string;
  readonly text: string;
  readonly mediaKind: string | null;
}

export type ArchiveStatistics = Pick<
  ArchiveOverview,
  "messages" | "activeDays" | "people" | "months" | "hours"
>;

interface PersonCounts {
  readonly person: string | null;
  readonly name: string;
  messages: number;
  words: number;
  media: number;
  audio: number;
  started: number;
  readonly replies: Array<number>;
  readonly months: Map<string, number>;
  readonly hours: Array<number>;
}

const countWords = (text: string): number => {
  let words = 0;
  for (const token of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) words++;
  return words;
};

const median = (values: Array<number>): number | null => {
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  const value =
    values.length % 2 === 1 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
  return Math.round(value * 10) / 10;
};

const monthsBetween = (first: string, last: string): Array<string> => {
  const months: Array<string> = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  for (;;) {
    const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
    if (key > last) return months;
    months.push(key);
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
};

/** Takes the messages of a snapshot in order, without system entries, so a reader can feed it in pages. */
export const makeStatistics = () => {
  const people = new Map<string, PersonCounts>();
  const days = new Set<string>();
  let messages = 0;
  let firstMonth: string | undefined;
  let lastMonth: string | undefined;
  let previous: { readonly who: string; readonly at: number } | undefined;

  const add = (message: StatisticsMessage): void => {
    const who = message.person === null ? `sender:${message.name}` : `person:${message.person}`;
    let counts = people.get(who);
    if (counts === undefined) {
      counts = {
        person: message.person,
        name: message.name,
        messages: 0,
        words: 0,
        media: 0,
        audio: 0,
        started: 0,
        replies: [],
        months: new Map(),
        hours: Array.from({ length: 24 }, () => 0),
      };
      people.set(who, counts);
    }
    const month = message.sentAt.slice(0, 7);
    messages++;
    days.add(message.sentAt.slice(0, 10));
    if (firstMonth === undefined || month < firstMonth) firstMonth = month;
    if (lastMonth === undefined || month > lastMonth) lastMonth = month;
    counts.messages++;
    counts.words += countWords(searchableText(message.text));
    if (message.mediaKind !== null) counts.media++;
    if (message.mediaKind === "audio") counts.audio++;
    counts.months.set(month, (counts.months.get(month) ?? 0) + 1);
    const hour = Number(message.sentAt.slice(11, 13));
    counts.hours[hour] = (counts.hours[hour] ?? 0) + 1;

    const at = localMinutes(message.sentAt);
    if (previous !== undefined) {
      const silence = at - previous.at;
      // A reply is the first message after someone else's last one. After a conversation gap nobody
      // replies, they open a new conversation, so nights and quiet days do not count as slow replies.
      if (silence >= CONVERSATION_GAP_MINUTES) counts.started++;
      else if (previous.who !== who) counts.replies.push(Math.max(0, silence));
    }
    previous = { who, at };
  };

  const result = (): ArchiveStatistics => {
    const sorted = [...people.values()].sort((a, b) => b.messages - a.messages);
    const charted = sorted.slice(0, CHART_PEOPLE);
    const months =
      firstMonth === undefined || lastMonth === undefined
        ? []
        : monthsBetween(firstMonth, lastMonth);
    return {
      messages,
      activeDays: days.size,
      people: sorted.map((counts) => ({
        person: counts.person,
        name: counts.name,
        messages: counts.messages,
        words: counts.words,
        media: counts.media,
        audio: counts.audio,
        started: counts.started,
        medianReplyMinutes: median(counts.replies),
      })),
      months: months.flatMap((month) =>
        charted.map(({ name, months: byMonth }) => ({
          month,
          name,
          messages: byMonth.get(month) ?? 0,
        })),
      ),
      hours: charted.flatMap(({ name, hours }) =>
        hours.map((count, hour) => ({ hour, name, messages: count })),
      ),
    };
  };

  return { add, result };
};

const READ_PAGE = 4_000;

/** Reads a whole snapshot in pages, so 35,000 messages never hold up the server for long. */
export const readStatistics = Effect.fn("archiveStatistics.read")(function* (
  database: ArchiveDatabase["Service"],
  appId: string,
  snapshotId: string,
) {
  const statistics = makeStatistics();
  let after = -1;
  for (;;) {
    const last = yield* database.use(appId, (sqlite) => {
      const rows = prepared(
        sqlite,
        `SELECT s.position, m.kind, m.sent_at AS sentAt, m.person_key AS person,
           COALESCE(p.name, m.sender, '') AS name, m.text, m.media_kind AS mediaKind
         FROM snapshot_messages s JOIN messages m ON m.id = s.message_id
         LEFT JOIN people p ON p.key = m.person_key
         WHERE s.snapshot_id = ? AND s.position > ? ORDER BY s.position LIMIT ?`,
      ).all(snapshotId, after, READ_PAGE) as unknown as ReadonlyArray<
        StatisticsMessage & { readonly position: number; readonly kind: string }
      >;
      for (const row of rows) if (row.kind === "message") statistics.add(row);
      return rows.length < READ_PAGE ? null : rows.at(-1)!.position;
    });
    if (last === null) return statistics.result();
    after = last;
    yield* Effect.yieldNow;
  }
});
