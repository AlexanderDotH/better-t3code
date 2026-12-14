import {
  AgentArchiveError,
  type ArchiveChat,
  type ArchiveChatMessage,
  type ArchiveJobKind,
  type ArchiveJobState,
  ArchiveMediaKind,
  type ArchiveOverview,
  type ArchiveReport,
  type ArchiveSettings,
  ArchiveSource,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { chatJobKey, makeChatJobHandler } from "./ArchiveChatAgent.ts";
import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import { indexSearch, prepared, readSettings, resolveSnapshot } from "./ArchiveDatabase.ts";
import {
  CALL_DATA_CHARS,
  type ClaimAnswer,
  claimLine,
  composeReport,
  CONDENSED_CHARS,
  CondensedAnswer,
  condensePrompt,
  type Facet,
  groundClaim,
  groundSection,
  periodPrompt,
  ReportAnswer,
  reportPrompt,
  reportPurpose,
  SectionAnswer,
  type SectionDetail,
  sectionPrompt,
  statisticsLines,
  wordsFor,
} from "./archiveInsightPrompts.ts";
import * as ArchiveJobs from "./ArchiveJobs.ts";
import {
  ArchiveJobFailure,
  type ArchiveJobContext,
  type ArchiveJobHandler,
  type ArchiveJobRequest,
} from "./ArchiveJobs.ts";
import * as ArchiveModel from "./ArchiveModel.ts";
import * as ArchiveReads from "./ArchiveReads.ts";
import {
  analysedSections,
  archiveJobFailure,
  currentSections,
  isOutdated,
  type Note,
  readReportRows,
  readSectionResults,
  readyParts,
  type ReportRow,
} from "./archiveResults.ts";
import {
  currentSectionHash,
  hashSettings,
  type InsightUnit,
  insightUnits,
  type PlanMessage,
  type PlannedSection,
  planSections,
  readPlan,
  readPlanMessages,
  readPlans,
  readTranscript,
  type ReportKind,
  transcriptLines,
  writePlan,
} from "./archiveSections.ts";
import { type ArchiveStatistics, readStatistics } from "./archiveStatistics.ts";

export class ArchiveInsights extends Context.Service<
  ArchiveInsights,
  {
    readonly overview: (
      appId: string,
      snapshotId?: string,
    ) => Effect.Effect<ArchiveOverview, AgentArchiveError>;
    readonly reports: (
      appId: string,
      snapshotId?: string,
    ) => Effect.Effect<ReadonlyArray<ArchiveReport>, AgentArchiveError>;
    readonly chats: (appId: string) => Effect.Effect<ReadonlyArray<ArchiveChat>, AgentArchiveError>;
    readonly chat: (
      appId: string,
      chatId: string,
    ) => Effect.Effect<
      {
        readonly chat: ArchiveChat;
        readonly messages: ReadonlyArray<ArchiveChatMessage>;
        readonly pending: boolean;
      },
      AgentArchiveError
    >;
    readonly ask: (
      appId: string,
      input: {
        readonly chatId?: string;
        readonly snapshotId?: string;
        readonly question: string;
      },
    ) => Effect.Effect<{ readonly chatId: string }, AgentArchiveError>;
    readonly stopAnswer: (appId: string, chatId: string) => Effect.Effect<void, AgentArchiveError>;
    readonly renameChat: (
      appId: string,
      input: { readonly chatId: string; readonly title: string },
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly deleteChat: (appId: string, chatId: string) => Effect.Effect<void, AgentArchiveError>;
  }
>()("t3/agentArchive/ArchiveInsights") {}

type Sqlite = Parameters<typeof prepared>[0];

const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

const PLAN_PAGE = 2_000;

/** What each report reads of the sections. `changes` reads the periods instead. */
const REPORT_FACETS: Readonly<Record<Exclude<ReportKind, "profile">, ReadonlyArray<Facet>>> = {
  topics: ["topics", "events"],
  changes: ["mood"],
  affection: ["affection", "humour", "mood"],
  conflict: ["conflict", "reconciliation"],
  needs: ["needs", "behaviour"],
};

/** What changes a period or report besides the messages. The model is left out: it stays the user's choice per run. */
const settingsHash = (settings: ArchiveSettings) =>
  hashSettings([
    settings.language,
    settings.instructions,
    settings.people.map(({ key, name }) => [key, name]),
  ]);

const unitsOf = (
  snapshotId: string,
  sections: ReadonlyArray<PlannedSection>,
  settings: ArchiveSettings,
) =>
  insightUnits(
    snapshotId,
    sections,
    settings.people.map(({ key }) => key),
  );

const reportsByKey = (database: Sqlite, snapshotId: string) =>
  new Map(readReportRows(database, snapshotId).map((row) => [row.id, row]));

const unitJob = (
  snapshotId: string,
  unit: InsightUnit,
  settings: ArchiveSettings,
): ArchiveJobRequest => ({
  kind: unit.kind,
  key: unit.key,
  ref: unit.ref,
  snapshotId,
  inputHash: `${unit.contentHash}:${settingsHash(settings)}`,
});

/**
 * Jobs for results that are missing or old. A job that ended with the same input is forced, but never
 * a running one: that would throw its answer away and pay for it twice. Work the user cancelled stays
 * cancelled unless its input changed.
 */
const requeue = (
  database: Sqlite,
  requests: ReadonlyArray<ArchiveJobRequest>,
): ReadonlyArray<ArchiveJobRequest> =>
  requests.flatMap((request) => {
    const known = prepared(database, "SELECT state, input_hash FROM jobs WHERE key = ?").get(
      request.key,
    );
    return known?.state === "cancelled" && known.input_hash === request.inputHash
      ? []
      : [{ ...request, force: known?.state === "done" }];
  });

const storeReport = (
  database: Sqlite,
  snapshotId: string,
  unit: InsightUnit,
  row: Omit<ReportRow, "id">,
) => {
  const ready = prepared(database, "SELECT 1 FROM snapshots WHERE id = ? AND status = 'ready'").get(
    snapshotId,
  );
  if (ready === undefined) return false;
  prepared(
    database,
    "INSERT OR REPLACE INTO reports (id, snapshot_id, kind, person_key, title, input_hash, body, detail, from_at, to_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    unit.key,
    snapshotId,
    unit.reportKind,
    unit.person,
    row.title,
    row.inputHash,
    row.body,
    JSON.stringify(row.detail),
    row.fromAt,
    row.toAt,
    row.updatedAt,
  );
  indexSearch(database, "report", unit.key, `${row.title}\n${row.body}`);
  return true;
};

/** Another snapshot's report over exactly the same messages and rules. */
const reuseReport = (database: Sqlite, snapshotId: string, unit: InsightUnit, hash: string) => {
  const twin = prepared(
    database,
    "SELECT id, snapshot_id FROM reports WHERE kind = ? AND person_key IS ? AND input_hash = ? AND snapshot_id <> ? LIMIT 1",
  ).get(unit.reportKind, unit.person, hash, snapshotId);
  if (twin === undefined) return false;
  const row = reportsByKey(database, twin.snapshot_id as string).get(twin.id as string);
  if (row === undefined || row.detail.missing.length > 0) return false;
  return storeReport(database, snapshotId, unit, row);
};

/** Splits notes into parts that fit one call, repeating the heading a part starts under. */
const packNotes = (notes: ReadonlyArray<Note>): ReadonlyArray<ReadonlyArray<Note>> => {
  const parts: Array<Array<Note>> = [[]];
  let size = 0;
  let heading: Note | undefined;
  for (const note of notes) {
    if (note.text.startsWith("## ")) heading = note;
    if (size + note.text.length > CALL_DATA_CHARS && size > 0) {
      parts.push(heading === undefined || heading === note ? [] : [heading]);
      size = heading?.text.length ?? 0;
    }
    parts.at(-1)!.push(note);
    size += note.text.length;
  }
  return parts;
};

const notesSize = (notes: ReadonlyArray<Note>) =>
  notes.reduce((sum, { text }) => sum + text.length, 0);

const CondenseCheckpoint = Schema.Struct({
  parts: Schema.Record(
    Schema.String,
    Schema.Array(Schema.Struct({ text: Schema.String, ids: Schema.Array(Schema.Number) })),
  ),
});
const decodeCondenseCheckpoint = Schema.decodeUnknownOption(CondenseCheckpoint);

/** Handlers for `plan`, `section`, `period`, `report` and `chat`. */
export const makeInsightJobHandlers = Effect.gen(function* () {
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const model = yield* ArchiveModel.ArchiveModel;
  const chat = yield* makeChatJobHandler;

  const use = <A>(appId: string, run: (sqlite: Sqlite) => A) =>
    database.use(appId, run).pipe(Effect.mapError(archiveJobFailure));
  const transaction = <A>(appId: string, run: (sqlite: Sqlite) => A) =>
    database.transaction(appId, run).pipe(Effect.mapError(archiveJobFailure));

  const plan: ArchiveJobHandler = Effect.fn("ArchiveInsights.plan")(function* (context) {
    const { appId, settings } = context;
    const snapshotId = context.job.ref;
    const plannedAt = yield* nowIso;
    const messages: Array<PlanMessage> = [];
    for (let after = -1; ;) {
      const page = yield* use(appId, (sqlite) =>
        readPlanMessages(sqlite, snapshotId, after, PLAN_PAGE),
      );
      for (const message of page) messages.push(message);
      if (page.length < PLAN_PAGE) break;
      after = page.at(-1)!.position;
      yield* Effect.yieldNow;
    }
    if (messages.length === 0) return;
    const sections = planSections(messages);
    yield* Effect.yieldNow;

    const requests = yield* transaction(appId, (sqlite): ReadonlyArray<ArchiveJobRequest> => {
      if (resolveSnapshot(sqlite, snapshotId)?.id !== snapshotId) return [];
      const confirmed = readPlan(sqlite, snapshotId) === null;
      writePlan(sqlite, snapshotId, { plannedAt, sections });

      const planned = new Set(
        readPlans(sqlite).flatMap((other) => other.plan.sections.map((section) => section.id)),
      );
      for (const row of prepared(sqlite, "SELECT id FROM sections").all()) {
        if (planned.has(row.id as string)) continue;
        prepared(sqlite, "DELETE FROM sections WHERE id = ?").run(row.id as string);
        indexSearch(sqlite, "section", row.id as string, "");
      }

      const units = unitsOf(snapshotId, sections, settings);
      const keys = new Set(units.map((unit) => unit.key));
      const rows = reportsByKey(sqlite, snapshotId);
      for (const id of rows.keys()) {
        if (keys.has(id)) continue;
        prepared(sqlite, "DELETE FROM reports WHERE id = ?").run(id);
        indexSearch(sqlite, "report", id, "");
      }

      const analysed = analysedSections(sqlite, sections);
      const hash = settingsHash(settings);
      const requests = [
        ...sections
          .filter((section) => !analysed.has(section.id))
          .map((section): ArchiveJobRequest => ({
            kind: "section",
            key: `section:${section.id}`,
            ref: section.id,
            snapshotId,
            inputHash: section.hash,
          })),
        ...units
          .filter((unit) => {
            const inputHash = `${unit.contentHash}:${hash}`;
            const row = rows.get(unit.key);
            return row?.inputHash === inputHash && row.detail.missing.length === 0
              ? false
              : !reuseReport(sqlite, snapshotId, unit, inputHash);
          })
          .map((unit) => unitJob(snapshotId, unit, settings)),
      ];
      // The first plan follows the user's confirmation, which also asks for what was cancelled before.
      return confirmed
        ? requests.map((request) => ({ ...request, force: true }))
        : requeue(sqlite, requests);
    });
    yield* context.enqueue(requests);
  });

  /**
   * Queues reports again that were written before the part that just got its result: after a retry of
   * something that had failed. Answers whether the running job has to write its own report again.
   */
  const enqueueOutdated = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    snapshotId: string,
  ) {
    const { appId, settings } = context;
    const sections = yield* currentSections(database, appId, snapshotId).pipe(
      Effect.mapError(archiveJobFailure),
    );
    if (sections === null) return false;
    const outdated = yield* use(appId, (sqlite) => {
      const units = unitsOf(snapshotId, sections, settings);
      const rows = reportsByKey(sqlite, snapshotId);
      const ready = readyParts(units, rows, analysedSections(sqlite, sections));
      return requeue(
        sqlite,
        units
          .filter((unit) => {
            const row = rows.get(unit.key);
            return row !== undefined && isOutdated(unit, row, ready);
          })
          .map((unit) => unitJob(snapshotId, unit, settings)),
      );
    });
    const others = outdated.filter(({ key }) => key !== context.job.key);
    if (others.length > 0) yield* context.enqueue(others);
    return others.length < outdated.length;
  });

  /**
   * The same section of two snapshots shares one job and one result. The newest snapshot that has the
   * section decides, so a job an older one queued, or a run it started, ends with the newest messages.
   */
  const readTarget = (sqlite: Sqlite, id: string) => {
    for (const { snapshotId, plan: stored } of readPlans(sqlite)) {
      const section = stored.sections.find((candidate) => candidate.id === id);
      if (section === undefined) continue;
      const hash = currentSectionHash(sqlite, snapshotId, section);
      const known = prepared(
        sqlite,
        "SELECT 1 FROM sections WHERE id = ? AND input_hash = ? AND detail IS NOT NULL",
      ).get(id, hash);
      return known === undefined ? { snapshotId, section, hash } : null;
    }
    return null;
  };

  const section: ArchiveJobHandler = Effect.fn("ArchiveInsights.section")(function* (context) {
    const { appId, settings } = context;
    for (;;) {
      const target = yield* use(appId, (sqlite) => {
        const found = readTarget(sqlite, context.job.ref);
        return found === null
          ? null
          : { ...found, messages: readTranscript(sqlite, found.snapshotId, found.section) };
      });
      if (target === null) return;
      const { messages } = target;
      const shown = new Set(messages.map(({ id }) => id));
      const summaries: Array<string> = [];
      const claims: Array<SectionDetail["claims"][number]> = [];
      const quotes: Array<SectionDetail["quotes"][number]> = [];
      const parts = packNotes(transcriptLines(messages).map((text) => ({ text, ids: [] })));
      for (const part of parts) {
        const answer = yield* model.json({
          appId,
          settings,
          prompt: sectionPrompt(
            settings,
            target.section,
            part.map(({ text }) => text),
          ),
          schema: SectionAnswer,
        });
        const detail = groundSection(answer, shown, settings.people);
        summaries.push(answer.summary.trim());
        claims.push(...detail.claims);
        quotes.push(...detail.quotes);
      }
      const summary = summaries.join("\n\n");
      const updatedAt = yield* nowIso;
      yield* transaction(appId, (sqlite) => {
        prepared(
          sqlite,
          "INSERT OR REPLACE INTO sections (id, input_hash, from_at, to_at, summary, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).run(
          target.section.id,
          target.hash,
          target.section.fromAt,
          target.section.toAt,
          summary,
          JSON.stringify({ claims, quotes } satisfies SectionDetail),
          updatedAt,
        );
        indexSearch(
          sqlite,
          "section",
          target.section.id,
          [summary, ...claims.map(({ claim }) => claim)].join("\n"),
        );
      });
      yield* enqueueOutdated(context, target.snapshotId);
    }
  });

  /** Notes short enough for one call. Larger ones are condensed part by part, as often as it takes. */
  const condense = Effect.fnUntraced(function* (
    context: ArchiveJobContext,
    purpose: string,
    all: ReadonlyArray<Note>,
  ) {
    const { appId, settings } = context;
    const names = new Map(settings.people.map(({ key, name }) => [key, name]));
    const done = {
      ...Option.getOrElse(decodeCondenseCheckpoint(context.job.checkpoint), () => ({ parts: {} }))
        .parts,
    } as Record<string, ReadonlyArray<Note>>;
    let notes = all;
    while (notesSize(notes) > CALL_DATA_CHARS) {
      const condensed: Array<Note> = [];
      for (const [index, part] of packNotes(notes).entries()) {
        const lines = part.map(({ text }) => text);
        const key = hashSettings([purpose, lines]);
        let result = done[key];
        if (result === undefined) {
          const answer = yield* model.json({
            appId,
            settings,
            prompt: condensePrompt(settings, purpose, lines),
            schema: CondensedAnswer,
          });
          const shown = new Set(part.flatMap(({ ids }) => ids));
          let room = CONDENSED_CHARS;
          result = answer.claims.flatMap((claim: ClaimAnswer & { readonly facet: string }) => {
            const grounded = groundClaim(claim, shown, settings.people);
            if (grounded.basis === "uncertain" || grounded.claim === "") return [];
            const text = claimLine(grounded, names);
            room -= text.length;
            return room < 0 ? [] : [{ text, ids: grounded.messages }];
          });
          done[key] = result;
          yield* context.saveCheckpoint({ parts: done });
        }
        condensed.push({ text: `## Part ${index + 1}`, ids: [] }, ...result);
      }
      notes = condensed;
    }
    return notes;
  });

  const gather = (
    sqlite: Sqlite,
    unit: InsightUnit,
    settings: ArchiveSettings,
    rows: ReadonlyMap<string, ReportRow>,
  ) => {
    const names = new Map(settings.people.map(({ key, name }) => [key, name]));
    const results = readSectionResults(sqlite, unit.sections, names);
    const before = readSectionResults(sqlite, unit.before, names).flatMap(
      ({ heading, summary }): ReadonlyArray<Note> => [
        { text: heading, ids: [] },
        { text: summary, ids: [] },
      ],
    );
    const notes = results.flatMap((result): ReadonlyArray<Note> => {
      const own =
        unit.reportKind === "period"
          ? [
              { text: result.summary, ids: [] },
              ...result.claims.map(({ note }) => note),
              ...result.quotes.map(({ note }) => note),
            ]
          : unit.reportKind === "profile"
            ? [
                ...result.claims
                  .filter(({ claim }) => claim.person === unit.person)
                  .map(({ note }) => note),
                ...result.quotes
                  .filter(({ person }) => person === unit.person)
                  .map(({ note }) => note),
              ]
            : unit.reportKind === "changes"
              ? []
              : result.claims
                  .filter(({ claim }) =>
                    (
                      REPORT_FACETS[
                        unit.reportKind as keyof typeof REPORT_FACETS
                      ] as ReadonlyArray<string>
                    ).includes(claim.facet),
                  )
                  .map(({ note }) => note);
      return own.length === 0 ? [] : [{ text: result.heading, ids: [] }, ...own];
    });
    const periods = unit.periods.flatMap((key): ReadonlyArray<Note> => {
      const row = rows.get(key);
      if (row === undefined) return [];
      return [
        { text: `## ${row.title}`, ids: [] },
        { text: row.body, ids: [] },
        ...[...row.detail.evidence, ...row.detail.counterEvidence].map(({ claim, messages }) => ({
          text: `${claim} (${messages.map((id) => `#${id}`).join(", ")})`,
          ids: messages,
        })),
      ];
    });
    return { notes: [...notes, ...periods], before, analysed: results.length };
  };

  /** False when there is nothing left to write for: the snapshot or the person is gone. */
  const writeReport = Effect.fnUntraced(function* (context: ArchiveJobContext, snapshotId: string) {
    const { appId, job, settings } = context;
    const sections = yield* currentSections(database, appId, snapshotId).pipe(
      Effect.mapError(archiveJobFailure),
    );
    const units = sections === null ? [] : unitsOf(snapshotId, sections, settings);
    const unit = units.find(({ key }) => key === job.key);
    if (unit === undefined) return false;

    const input = yield* use(appId, (sqlite) => {
      const rows = reportsByKey(sqlite, snapshotId);
      const ready = readyParts(units, rows, analysedSections(sqlite, sections ?? []));
      return {
        ...gather(sqlite, unit, settings, rows),
        missing: [
          ...[...unit.sections, ...unit.before].map(({ id }) => id),
          ...unit.periods,
        ].filter((id) => !ready.has(id)),
      };
    });
    if (input.analysed === 0) {
      return yield* new ArchiveJobFailure({
        outcome: "failed",
        reason:
          "No part of the chat this report reads could be analysed. Retry the failed sections first, then the reports.",
      });
    }

    const personName = settings.people.find(({ key }) => key === unit.person)?.name ?? null;
    const own = new Set(unit.sections.map(({ id }) => id));
    const missing = input.missing.filter((id) => own.has(id)).length;
    let answer: ReportAnswer;
    let notes: ReadonlyArray<Note>;
    let title: string;
    if (unit.reportKind === "period") {
      notes = yield* condense(context, `A summary of ${unit.ref} of this chat.`, input.notes);
      answer = yield* model.json({
        appId,
        settings,
        prompt: periodPrompt(settings, {
          period: unit.ref,
          notes: notes.map(({ text }) => text),
          before: input.before.map(({ text }) => text),
          missing,
        }),
        schema: ReportAnswer,
      });
      title = [periodTitle(unit.ref), answer.title.trim()].filter((part) => part !== "").join(": ");
    } else {
      const { reportKind } = unit;
      notes = yield* condense(context, reportPurpose(reportKind, personName), input.notes);
      const statistics = yield* readStatistics(database, appId, snapshotId).pipe(
        Effect.mapError(archiveJobFailure),
      );
      answer = yield* model.json({
        appId,
        settings,
        prompt: reportPrompt(settings, {
          kind: reportKind,
          personName,
          notes: notes.map(({ text }) => text),
          statistics: statisticsLines(statistics),
          missing,
        }),
        schema: ReportAnswer,
      });
      title =
        reportKind === "profile"
          ? (personName ?? unit.ref)
          : answer.title.trim() || wordsFor(settings.language).titles[reportKind];
    }

    const shown = new Set(notes.flatMap(({ ids }) => ids));
    const { body, ...detail } = composeReport(answer, shown, settings.language);
    const updatedAt = yield* nowIso;
    return yield* transaction(appId, (sqlite) =>
      storeReport(sqlite, snapshotId, unit, {
        title: title.slice(0, 160),
        inputHash: `${unit.contentHash}:${settingsHash(settings)}`,
        body,
        detail: { ...detail, missing: input.missing },
        fromAt: unit.sections[0]!.fromAt,
        toAt: unit.sections.at(-1)!.toAt,
        updatedAt,
      }),
    );
  });

  const report: ArchiveJobHandler = Effect.fn("ArchiveInsights.report")(function* (context) {
    const { snapshotId } = context.job;
    if (snapshotId === null) return;
    while (yield* writeReport(context, snapshotId)) {
      if (!(yield* enqueueOutdated(context, snapshotId))) return;
    }
  });

  return { plan, section, period: report, report, chat } satisfies Partial<
    Record<ArchiveJobKind, ArchiveJobHandler>
  >;
});

/** `2026-Q1` as a person writes it. */
const periodTitle = (period: string) => `${period.slice(5)} ${period.slice(0, 4)}`;

const STATISTICS_CACHE_MAX = 20;
const TITLE_CHARS = 60;

const decodeSources = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ArchiveSource)),
);
const decodeMediaCounts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({ kind: ArchiveMediaKind, count: Schema.Number, bytes: Schema.Number }),
  ),
);

const chatNotFound = () =>
  new AgentArchiveError({ code: "not-found", reason: "This chat no longer exists." });

const nothingImported = () =>
  new AgentArchiveError({
    code: "invalid",
    reason: "Import a chat export first. Then you can ask about it.",
  });

const titleOf = (question: string) => {
  const line = question.replace(/\s+/g, " ").trim();
  if (line.length <= TITLE_CHARS) return line;
  const cut = line.slice(0, TITLE_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${space > TITLE_CHARS / 2 ? cut.slice(0, space) : cut}…`;
};

const CHAT_COLUMNS = `
  c.id AS chatId, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt,
  s.id AS snapshotId, s.number AS snapshotNumber,
  (SELECT count(*) FROM chat_messages m WHERE m.chat_id = c.id) AS messageCount
  FROM chats c LEFT JOIN snapshots s ON s.id = c.snapshot_id AND s.status = 'ready'`;

const readChat = (database: Sqlite, chatId: string) =>
  prepared(database, `SELECT ${CHAT_COLUMNS} WHERE c.id = ?`).get(chatId) as unknown as
    | ArchiveChat
    | undefined;

/**
 * A waiting answer shows what became of its job: the queue decides when to give up, and after `retry`
 * the same answer waits again.
 */
const readChatMessages = (database: Sqlite, chatId: string): ReadonlyArray<ArchiveChatMessage> =>
  prepared(
    database,
    `SELECT c.id, c.role, c.text, c.state, c.progress, c.error, c.sources, c.created_at,
       j.state AS job_state, j.error AS job_error
     FROM chat_messages c LEFT JOIN jobs j ON j.key = 'chat:' || c.id
     WHERE c.chat_id = ? ORDER BY c.rowid`,
  )
    .all(chatId)
    .map((row) => {
      let state = row.state as ArchiveChatMessage["state"];
      let error = row.error as string | null;
      if (state === "pending" && row.job_state !== "queued" && row.job_state !== "running") {
        state = row.job_state === "cancelled" ? "cancelled" : "failed";
        if (state === "failed") {
          error =
            (row.job_error as string | null) ??
            "The answer was interrupted. Ask the question again.";
        }
      }
      return {
        chatMessageId: row.id as string,
        role: row.role as ArchiveChatMessage["role"],
        text: row.text as string,
        state,
        progress: state === "pending" ? (row.progress as string | null) : null,
        error,
        sources: Option.getOrElse(decodeSources(row.sources), () => []),
        createdAt: row.created_at as string,
      };
    });

const make = Effect.gen(function* () {
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const jobs = yield* ArchiveJobs.ArchiveJobs;
  const reads = yield* ArchiveReads.ArchiveReads;
  const random = yield* SecureRandom.SecureRandom;

  /** A snapshot never changes once it is ready, but a later import can rename people. */
  const statisticsCache = new Map<
    string,
    ArchiveStatistics & Pick<ArchiveOverview, "media" | "systemEntries">
  >();

  const overview: ArchiveInsights["Service"]["overview"] = Effect.fn("ArchiveInsights.overview")(
    function* (appId, snapshotId) {
      const found = (yield* database.exists(appId))
        ? yield* database.use(appId, (sqlite) => {
            const resolved = resolveSnapshot(sqlite, snapshotId);
            if (resolved === null) return null;
            const snapshot = prepared(
              sqlite,
              `SELECT id AS snapshotId, number, file_name AS fileName, created_at AS createdAt, platform,
                 first_at AS firstAt, last_at AS lastAt, entries, media_count AS mediaCount,
                 added, unchanged, missing FROM snapshots WHERE id = ?`,
            ).get(resolved.id) as unknown as NonNullable<ArchiveOverview["snapshot"]>;
            const { count } = prepared(
              sqlite,
              "SELECT count(*) AS count FROM snapshots WHERE status = 'ready'",
            ).get() as { count: number };
            const people = prepared(sqlite, "SELECT key, name FROM people ORDER BY key").all();
            return {
              snapshot: { ...snapshot },
              snapshotCount: count,
              cacheKey: JSON.stringify([appId, resolved.id, people]),
            };
          })
        : null;
      if (found === null) {
        return {
          snapshot: null,
          snapshotCount: 0,
          messages: 0,
          systemEntries: 0,
          activeDays: 0,
          people: [],
          media: [],
          months: [],
          hours: [],
          queue: yield* jobs.progress(appId),
        };
      }
      const { cacheKey, ...head } = found;
      let counts = statisticsCache.get(cacheKey);
      if (counts === undefined) {
        const statistics = yield* readStatistics(database, appId, head.snapshot.snapshotId);
        const rest = yield* database.use(appId, (sqlite) => ({
          entries: prepared(
            sqlite,
            "SELECT count(*) AS count FROM snapshot_messages WHERE snapshot_id = ?",
          ).get(head.snapshot.snapshotId)!.count as number,
          media: decodeMediaCounts(
            prepared(
              sqlite,
              `SELECT f.kind, count(*) AS count, sum(f.size_bytes) AS bytes FROM media f
               WHERE EXISTS (SELECT 1 FROM messages m CROSS JOIN snapshot_messages s
                 ON s.snapshot_id = ? AND s.message_id = m.id WHERE m.media_id = f.id)
               GROUP BY f.kind ORDER BY count(*) DESC`,
            ).all(head.snapshot.snapshotId),
          ),
        }));
        counts = {
          ...statistics,
          media: rest.media,
          systemEntries: rest.entries - statistics.messages,
        };
        if (statisticsCache.size >= STATISTICS_CACHE_MAX) {
          statisticsCache.delete(statisticsCache.keys().next().value!);
        }
        statisticsCache.set(cacheKey, counts);
      }
      return { ...head, ...counts, queue: yield* jobs.progress(appId) };
    },
  );

  const reports: ArchiveInsights["Service"]["reports"] = Effect.fn("ArchiveInsights.reports")(
    function* (appId, wanted) {
      if (!(yield* database.exists(appId))) return [];
      const target = yield* database.use(appId, (sqlite) => ({
        snapshotId: resolveSnapshot(sqlite, wanted)?.id,
        settings: readSettings(sqlite),
      }));
      const { snapshotId, settings } = target;
      if (snapshotId === undefined || settings === null) return [];
      const sections = yield* currentSections(database, appId, snapshotId);
      if (sections === null) return [];
      const units = unitsOf(snapshotId, sections, settings);
      const stored = yield* database.use(appId, (sqlite) => {
        const rows = reportsByKey(sqlite, snapshotId);
        return {
          rows,
          ready: readyParts(units, rows, analysedSections(sqlite, sections)),
          states: new Map(
            prepared(
              sqlite,
              "SELECT key, state, updated_at FROM jobs WHERE snapshot_id = ? AND kind IN ('period', 'report')",
            )
              .all(snapshotId)
              .map((row) => [
                row.key as string,
                { state: row.state as ArchiveJobState, updatedAt: row.updated_at as string },
              ]),
          ),
        };
      });
      const claims = [...stored.rows.values()].flatMap(({ detail }) => [
        ...detail.evidence,
        ...detail.counterEvidence,
      ]);
      const sources = new Map(
        (yield* reads.sources(appId, {
          snapshotId,
          messageIds: [...new Set(claims.flatMap(({ messages }) => messages))],
        })).map((source) => [source.messageId, source]),
      );
      const withSources = (entries: ReportRow["detail"]["evidence"]) =>
        entries.flatMap(({ claim, messages }) => {
          const found = messages.flatMap((id) => sources.get(id) ?? []);
          return found.length === 0 ? [] : [{ claim, sources: found }];
        });
      return units.map((unit): ArchiveReport => {
        const row = stored.rows.get(unit.key);
        const job = stored.states.get(unit.key);
        return {
          reportId: unit.key,
          kind: unit.reportKind,
          title: row?.title ?? defaultTitle(unit, settings),
          person: unit.person,
          state:
            row !== undefined && (job === undefined || job.state === "done")
              ? "done"
              : job === undefined || job.state === "done"
                ? "none"
                : job.state,
          body: row?.body ?? "",
          evidence: withSources(row?.detail.evidence ?? []),
          counterEvidence: withSources(row?.detail.counterEvidence ?? []),
          uncertainties: row?.detail.uncertainties ?? [],
          from: row?.fromAt ?? unit.sections[0]!.fromAt,
          to: row?.toAt ?? unit.sections.at(-1)!.toAt,
          outdated: row !== undefined && isOutdated(unit, row, stored.ready),
          updatedAt: row?.updatedAt ?? job?.updatedAt ?? "",
        };
      });
    },
  );

  const chats: ArchiveInsights["Service"]["chats"] = Effect.fn("ArchiveInsights.chats")(
    function* (appId) {
      if (!(yield* database.exists(appId))) return [];
      return yield* database.use(appId, (sqlite) =>
        (
          prepared(
            sqlite,
            `SELECT ${CHAT_COLUMNS} ORDER BY c.updated_at DESC, c.rowid DESC`,
          ).all() as unknown as ReadonlyArray<ArchiveChat>
        ).map((chat) => ({ ...chat })),
      );
    },
  );

  const chat: ArchiveInsights["Service"]["chat"] = Effect.fn("ArchiveInsights.chat")(
    function* (appId, chatId) {
      if (!(yield* database.exists(appId))) return yield* chatNotFound();
      const found = yield* database.use(appId, (sqlite) => {
        const row = readChat(sqlite, chatId);
        return row === undefined
          ? null
          : { chat: { ...row }, messages: readChatMessages(sqlite, chatId) };
      });
      if (found === null) return yield* chatNotFound();
      return { ...found, pending: found.messages.some(({ state }) => state === "pending") };
    },
  );

  const ask: ArchiveInsights["Service"]["ask"] = Effect.fn("ArchiveInsights.ask")(
    function* (appId, input) {
      if (!(yield* database.exists(appId))) return yield* nothingImported();
      const now = yield* nowIso;
      const uuid = random.uuidV4().pipe(Effect.orDie);
      const chatId = input.chatId ?? (yield* uuid);
      const questionId = yield* uuid;
      const answerId = yield* uuid;
      const question = input.question.trim();

      const outcome = yield* database.transaction(appId, (sqlite) => {
        const newest = resolveSnapshot(sqlite, input.snapshotId);
        if (newest === null || readSettings(sqlite) === null) return "nothing-imported" as const;
        const known = readChat(sqlite, chatId);
        if (known === undefined && input.chatId !== undefined) return "not-found" as const;
        // A chat keeps its snapshot, so its sources stay reachable. Only a deleted one is replaced.
        const snapshotId = known?.snapshotId ?? newest.id;
        if (known === undefined) {
          prepared(
            sqlite,
            "INSERT INTO chats (id, title, snapshot_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          ).run(chatId, titleOf(question), snapshotId, now, now);
        } else {
          const messages = readChatMessages(sqlite, chatId);
          if (messages.some(({ state }) => state === "pending")) return "busy" as const;
          for (const { chatMessageId, role, state, error } of messages) {
            // From here on a late `retry` of the queue must not answer an old question again.
            if (role === "assistant" && state !== "done") {
              prepared(
                sqlite,
                "UPDATE chat_messages SET state = ?, error = ?, progress = NULL WHERE id = ?",
              ).run(state, error, chatMessageId);
            }
          }
          const [asked, answered] = messages.slice(-2);
          if (answered !== undefined && answered.state !== "done" && asked?.text === question) {
            prepared(sqlite, "DELETE FROM chat_messages WHERE id IN (?, ?)").run(
              asked.chatMessageId,
              answered.chatMessageId,
            );
          }
          prepared(sqlite, "UPDATE chats SET snapshot_id = ?, updated_at = ? WHERE id = ?").run(
            snapshotId,
            now,
            chatId,
          );
        }
        const insert = prepared(
          sqlite,
          "INSERT INTO chat_messages (id, chat_id, role, text, state, snapshot_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        insert.run(questionId, chatId, "user", question, "done", snapshotId, now);
        insert.run(answerId, chatId, "assistant", "", "pending", snapshotId, now);
        return { snapshotId };
      });
      if (outcome === "nothing-imported") return yield* nothingImported();
      if (outcome === "not-found") return yield* chatNotFound();
      if (outcome === "busy") {
        return yield* new AgentArchiveError({
          code: "busy",
          reason: "This chat is still answering. Wait for the answer or stop it, then ask again.",
        });
      }
      yield* jobs.enqueue(appId, [
        { kind: "chat", key: chatJobKey(answerId), ref: answerId, snapshotId: outcome.snapshotId },
      ]);
      return { chatId };
    },
  );

  /** Marks first and interrupts then, so an answer that arrives in between is not stored. */
  const stopPending = Effect.fnUntraced(function* (appId: string, chatId: string) {
    const pending = yield* database.transaction(appId, (sqlite) => {
      if (readChat(sqlite, chatId) === undefined) return null;
      const rows = prepared(
        sqlite,
        "SELECT id FROM chat_messages WHERE chat_id = ? AND state = 'pending'",
      ).all(chatId);
      prepared(
        sqlite,
        "UPDATE chat_messages SET state = 'cancelled', progress = NULL WHERE chat_id = ? AND state = 'pending'",
      ).run(chatId);
      return rows.map((row) => row.id as string);
    });
    if (pending === null) return yield* chatNotFound();
    for (const id of pending) yield* jobs.cancelJob(appId, chatJobKey(id));
  });

  const stopAnswer: ArchiveInsights["Service"]["stopAnswer"] = Effect.fn(
    "ArchiveInsights.stopAnswer",
  )(function* (appId, chatId) {
    if (!(yield* database.exists(appId))) return yield* chatNotFound();
    yield* stopPending(appId, chatId);
  });

  const renameChat: ArchiveInsights["Service"]["renameChat"] = Effect.fn(
    "ArchiveInsights.renameChat",
  )(function* (appId, { chatId, title }) {
    const renamed =
      (yield* database.exists(appId)) &&
      (yield* database.use(
        appId,
        (sqlite) =>
          prepared(sqlite, "UPDATE chats SET title = ? WHERE id = ?").run(title.trim(), chatId)
            .changes > 0,
      ));
    if (!renamed) return yield* chatNotFound();
  });

  const deleteChat: ArchiveInsights["Service"]["deleteChat"] = Effect.fn(
    "ArchiveInsights.deleteChat",
  )(function* (appId, chatId) {
    if (!(yield* database.exists(appId))) return yield* chatNotFound();
    yield* stopPending(appId, chatId);
    yield* database.transaction(appId, (sqlite) => {
      prepared(
        sqlite,
        "DELETE FROM jobs WHERE key IN (SELECT 'chat:' || id FROM chat_messages WHERE chat_id = ?)",
      ).run(chatId);
      prepared(sqlite, "DELETE FROM chat_messages WHERE chat_id = ?").run(chatId);
      prepared(sqlite, "DELETE FROM chats WHERE id = ?").run(chatId);
    });
  });

  return ArchiveInsights.of({
    overview,
    reports,
    chats,
    chat,
    ask,
    stopAnswer,
    renameChat,
    deleteChat,
  });
});

const defaultTitle = (unit: InsightUnit, settings: ArchiveSettings): string => {
  if (unit.reportKind === "period") return periodTitle(unit.ref);
  if (unit.reportKind === "profile") {
    return settings.people.find(({ key }) => key === unit.person)?.name ?? unit.ref;
  }
  return wordsFor(settings.language).titles[unit.reportKind];
};

export const layer = Layer.effect(ArchiveInsights, make);
