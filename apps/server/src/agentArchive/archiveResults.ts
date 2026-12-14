import type { AgentArchiveError } from "@t3tools/contracts";
import type * as NodeSqlite from "node:sqlite";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { type ArchiveDatabase, prepared } from "./ArchiveDatabase.ts";
import {
  claimLine,
  ReportDetail,
  SectionDetail,
  type StoredClaim,
} from "./archiveInsightPrompts.ts";
import { ArchiveJobFailure } from "./ArchiveJobs.ts";
import {
  clip,
  currentSectionHash,
  type InsightUnit,
  type PlannedSection,
  readPlan,
  sectionsWithNewMedia,
} from "./archiveSections.ts";

const decodeSectionDetail = Schema.decodeUnknownOption(Schema.fromJsonString(SectionDetail));
const decodeReportDetail = Schema.decodeUnknownOption(Schema.fromJsonString(ReportDetail));

/** What a job does with an archive it cannot read. The reason is already written for the user. */
export const archiveJobFailure = (error: AgentArchiveError): ArchiveJobFailure =>
  new ArchiveJobFailure({
    outcome:
      error.code === "permission" ? "blocked" : error.code === "invalid" ? "failed" : "retry",
    reason: error.reason,
  });

/** A line for a later model call with the messages behind it. */
export interface Note {
  readonly text: string;
  readonly ids: ReadonlyArray<number>;
}

export interface SectionResult {
  readonly id: string;
  readonly heading: string;
  readonly summary: string;
  /** Only claims with evidence. */
  readonly claims: ReadonlyArray<{ readonly claim: StoredClaim; readonly note: Note }>;
  readonly quotes: ReadonlyArray<{ readonly person: string | null; readonly note: Note }>;
}

/** The stored analyses of these sections, leaving out those made from other messages. */
export const readSectionResults = (
  database: NodeSqlite.DatabaseSync,
  sections: ReadonlyArray<PlannedSection>,
  names: ReadonlyMap<string, string>,
): ReadonlyArray<SectionResult> =>
  sections.flatMap((section) => {
    const row = prepared(
      database,
      "SELECT summary, detail FROM sections WHERE id = ? AND input_hash = ?",
    ).get(section.id, section.hash);
    const detail = Option.getOrNull(decodeSectionDetail(row?.detail));
    if (row === undefined || detail === null) return [];
    return [
      {
        id: section.id,
        heading: `## ${section.fromAt.slice(0, 10)} to ${section.toAt.slice(0, 10)}`,
        summary: (row.summary as string | null) ?? "",
        claims: detail.claims
          .filter(({ basis }) => basis !== "uncertain")
          .map((claim) => ({
            claim,
            note: { text: claimLine(claim, names), ids: claim.messages },
          })),
        quotes: detail.quotes.flatMap(({ message, why }) => {
          const quoted = prepared(
            database,
            "SELECT m.text, m.person_key AS person, COALESCE(p.name, m.sender, '') AS name FROM messages m LEFT JOIN people p ON p.key = m.person_key WHERE m.id = ?",
          ).get(message);
          const text = (quoted?.text as string | undefined)?.trim() ?? "";
          if (quoted === undefined || text === "") return [];
          return [
            {
              person: quoted.person as string | null,
              note: {
                text: `[quote] ${quoted.name as string}: "${clip(text, 300)}" – ${clip(why, 200)} (#${message})`,
                ids: [message],
              },
            },
          ];
        }),
      },
    ];
  });

export interface ReportRow {
  /** Also the key of the job that writes it. */
  readonly id: string;
  readonly title: string;
  readonly inputHash: string;
  readonly body: string;
  readonly detail: ReportDetail;
  readonly fromAt: string | null;
  readonly toAt: string | null;
  readonly updatedAt: string;
}

export const readReportRows = (
  database: NodeSqlite.DatabaseSync,
  snapshotId: string,
): ReadonlyArray<ReportRow> =>
  prepared(
    database,
    "SELECT id, title, input_hash, body, detail, from_at, to_at, updated_at FROM reports WHERE snapshot_id = ? ORDER BY id",
  )
    .all(snapshotId)
    .flatMap((row) => {
      const detail = Option.getOrNull(decodeReportDetail(row.detail));
      return detail === null
        ? []
        : [
            {
              id: row.id as string,
              title: row.title as string,
              inputHash: row.input_hash as string,
              body: row.body as string,
              detail,
              fromAt: row.from_at as string | null,
              toAt: row.to_at as string | null,
              updatedAt: row.updated_at as string,
            },
          ];
    });

/** The planned sections with the hashes they have now, or null before the snapshot was planned. */
export const currentSections = Effect.fn("archiveResults.currentSections")(function* (
  database: ArchiveDatabase["Service"],
  appId: string,
  snapshotId: string,
) {
  const planned = yield* database.use(appId, (sqlite) => {
    const plan = readPlan(sqlite, snapshotId);
    return plan === null
      ? null
      : { sections: plan.sections, changed: sectionsWithNewMedia(sqlite, snapshotId, plan) };
  });
  if (planned === null) return null;
  const hashes = new Map<string, string>();
  for (const section of planned.changed) {
    hashes.set(
      section.id,
      yield* database.use(appId, (sqlite) => currentSectionHash(sqlite, snapshotId, section)),
    );
    yield* Effect.yieldNow;
  }
  return planned.sections.map((section) => ({
    ...section,
    hash: hashes.get(section.id) ?? section.hash,
  }));
});

/** The ids of sections whose stored analysis fits their messages now. */
export const analysedSections = (
  database: NodeSqlite.DatabaseSync,
  sections: ReadonlyArray<PlannedSection>,
): ReadonlySet<string> => {
  const stored = new Map(
    prepared(database, "SELECT id, input_hash FROM sections WHERE detail IS NOT NULL")
      .all()
      .map((row) => [row.id as string, row.input_hash as string]),
  );
  return new Set(
    sections.filter(({ id, hash }) => stored.get(id) === hash).map((section) => section.id),
  );
};

/** The content half of `reports.input_hash`, which is `<content>:<settings>`. */
const contentOf = (inputHash: string) => inputHash.split(":", 1)[0];

/**
 * Whether a stored report no longer fits: its messages or their media changed, or a part that was
 * missing when it was written has a result now.
 */
export const isOutdated = (
  unit: InsightUnit,
  row: ReportRow,
  ready: ReadonlySet<string>,
): boolean =>
  contentOf(row.inputHash) !== unit.contentHash || row.detail.missing.some((id) => ready.has(id));

/** Everything a unit can read: analysed sections and periods that fit their sections. */
export const readyParts = (
  units: ReadonlyArray<InsightUnit>,
  rows: ReadonlyMap<string, ReportRow>,
  analysed: ReadonlySet<string>,
): ReadonlySet<string> =>
  new Set([
    ...analysed,
    ...units.flatMap((unit) => {
      const row = unit.kind === "period" ? rows.get(unit.key) : undefined;
      return row !== undefined && contentOf(row.inputHash) === unit.contentHash ? [unit.key] : [];
    }),
  ]);
