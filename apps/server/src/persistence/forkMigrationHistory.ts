import type * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import packageJson from "../../package.json" with { type: "json" };
import ForkMigration0061 from "./Migrations/061_IndependentMigrationLedgers.ts";
import ForkMigration0062 from "./Migrations/062_MessageEditContextIndex.ts";
import ForkMigration0063 from "./Migrations/063_KnowledgeGraphSemanticLookupIndexes.ts";
import ForkMigration0065 from "./Migrations/065_ProjectionMessageReplyTopics.ts";
import ForkMigration0066 from "./Migrations/066_ProjectionThreadDeepPlan.ts";
import ForkMigration0067 from "./Migrations/067_DeepPlanSources.ts";
import ForkMigration0068 from "./Migrations/068_LegacyV1RecoveryArchive.ts";
import ForkMigration0069 from "./Migrations/069_DropDeepPlanSources.ts";
import ForkMigration0070 from "./Migrations/070_SupersedeStaleProposedPlans.ts";
import { migrationManifest as legacyForkManifest } from "./Migrations/LegacyForkMigrations.ts";

export const upstreamMigrationTable = "effect_sql_upstream_migrations";
export const forkMigrationTable = "effect_sql_fork_migrations";
export const legacyMigrationTable = "effect_sql_migrations";
export const upgradesTable = "better_t3_upgrades";

export const forkMigrationEntries = [
  [61, "IndependentMigrationLedgers", ForkMigration0061],
  [62, "MessageEditContextIndex", ForkMigration0062],
  [63, "KnowledgeGraphSemanticLookupIndexes", ForkMigration0063],
  // 64 was retired after shipping; keep later IDs stable for installed databases.
  [65, "ProjectionMessageReplyTopics", ForkMigration0065],
  [66, "ProjectionThreadDeepPlan", ForkMigration0066],
  [67, "DeepPlanSources", ForkMigration0067],
  [68, "LegacyV1RecoveryArchive", ForkMigration0068],
  [69, "DropDeepPlanSources", ForkMigration0069],
  [70, "SupersedeStaleProposedPlans", ForkMigration0070],
] as const;
export const forkMigrationManifest = forkMigrationEntries.map(([id, name]) => [id, name] as const);
export const forkMigrationHead = Math.max(...forkMigrationManifest.map(([id]) => id));

const ledgerTables = [legacyMigrationTable, upstreamMigrationTable, forkMigrationTable] as const;
type LedgerTable = (typeof ledgerTables)[number];
type MigrationManifest = ReadonlyArray<readonly [id: number, name: string]>;

export interface MigrationLedgerEntry {
  readonly id: number;
  readonly name: string;
}

export type MigrationLedgers = Partial<Record<LedgerTable, ReadonlyArray<MigrationLedgerEntry>>>;

export interface MigrationState {
  readonly ledgers: MigrationLedgers;
  readonly isEmpty: boolean;
  /** The build that last upgraded this database, if it was new enough to say so. */
  readonly lastUpgrade: DatabaseUpgrade | undefined;
}

export interface DatabaseUpgrade {
  readonly version: string;
  readonly upstreamHead: number;
  readonly forkHead: number;
}

const firstV2MigrationId = 55;
export const upstreamBaseline = 54;
const legacyForkRows = new Set(
  [...legacyForkManifest, [33, "ProjectSpeechProfiles"], [34, "ProjectionThreadSubagents"]].map(
    ([id, name]) => `${id}_${name}`,
  ),
);

export const latestId = (entries: ReadonlyArray<MigrationLedgerEntry> = []) =>
  Math.max(0, ...entries.map(({ id }) => id));

type Query = <Row extends object>(
  statement: string,
) => Effect.Effect<ReadonlyArray<Row>, SqlError.SqlError>;

// Every reader of the recorded history goes through here, on the server's connection or on a file.
const readState = Effect.fnUntraced(function* (query: Query) {
  const tables = new Set(
    (yield* query<{ readonly name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )).map(({ name }) => name),
  );
  const ledgers: MigrationLedgers = {};
  for (const table of ledgerTables) {
    if (!tables.has(table)) continue;
    ledgers[table] = yield* query<MigrationLedgerEntry>(
      `SELECT migration_id AS id, name FROM ${table} ORDER BY migration_id`,
    );
  }
  const [lastUpgrade] = tables.has(upgradesTable)
    ? yield* query<DatabaseUpgrade>(
        `SELECT app_version AS version, upstream_head AS upstreamHead, fork_head AS forkHead
         FROM ${upgradesTable} ORDER BY rowid DESC LIMIT 1`,
      )
    : [];
  const state: MigrationState = { ledgers, isEmpty: tables.size === 0, lastUpgrade };
  return state;
});

export const readMigrationState = Effect.fn("readMigrationState")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* readState(<Row extends object>(statement: string) => sql.unsafe<Row>(statement));
});

/** Once the ledgers are split, the shared one is historical, not the current schema. */
export const hasSplitMigrationLedgers = Effect.fn("hasSplitMigrationLedgers")(function* () {
  const { ledgers } = yield* readMigrationState();
  return ledgers[upstreamMigrationTable] !== undefined || ledgers[forkMigrationTable] !== undefined;
});

function skippedMigrations(
  recorded: ReadonlyArray<MigrationLedgerEntry>,
  manifest: MigrationManifest,
  fromId: number,
): string[] {
  const maxRecorded = latestId(recorded);
  const names = new Map(recorded.map(({ id, name }) => [id, name]));
  return manifest.flatMap(([id, name]) => {
    if (id < fromId || id > maxRecorded || names.get(id) === name) return [];
    return [`${id}_${name} (recorded: ${names.get(id) ?? "nothing"})`];
  });
}

function skippedMigrationReason(skipped: ReadonlyArray<string>) {
  return `This database's migration history would skip required schema migrations: ${skipped.join(", ")}. Start the build that wrote it, or report this history so an upgrade path can be added.`;
}

export type LegacyConvergence = {
  readonly kind: "legacy";
  readonly legacy: ReadonlyArray<MigrationLedgerEntry>;
  readonly normalized: ReadonlyArray<MigrationLedgerEntry>;
  readonly upstream: ReadonlyArray<MigrationLedgerEntry>;
  readonly hasForkHistory: boolean;
};

export function inspectMigrationLedgers(
  ledgers: MigrationLedgers,
  manifest: MigrationManifest,
):
  | LegacyConvergence
  | {
      readonly kind: "split";
      readonly upstream: ReadonlyArray<MigrationLedgerEntry>;
      readonly fork: ReadonlyArray<MigrationLedgerEntry>;
    }
  | { readonly kind: "incompatible"; readonly reason: string } {
  const upstream = ledgers[upstreamMigrationTable];
  const fork = ledgers[forkMigrationTable];
  if (upstream !== undefined && fork !== undefined) {
    const skipped = [
      ...skippedMigrations(upstream, manifest, firstV2MigrationId),
      ...skippedMigrations(fork, forkMigrationManifest, 61),
    ];
    return skipped.length === 0
      ? { kind: "split", upstream, fork }
      : { kind: "incompatible", reason: skippedMigrationReason(skipped) };
  }
  if (upstream !== undefined || fork !== undefined) {
    return {
      kind: "incompatible",
      reason: "Only one independent migration ledger exists; restore a consistent database backup.",
    };
  }

  const upstreamNames = new Map<number, string>(manifest);
  const legacy = ledgers[legacyMigrationTable] ?? [];
  const preview = legacy.find(
    ({ id, name }) => name === "OrchestrationV2" && (id === 53 || id === 54),
  );
  const normalized = legacy.map((row) => {
    if (row === preview) return { ...row, id: 55 };
    if (preview?.id === 54 && row.id === 55 && row.name === "RemoveRedundantProjectionIndexes") {
      return { ...row, id: 56 };
    }
    return row;
  });
  const unknown = normalized.filter(
    ({ id, name }) =>
      (id >= firstV2MigrationId || (preview !== undefined && id >= 53)) &&
      upstreamNames.get(id) !== name &&
      !legacyForkRows.has(`${id}_${name}`),
  );
  if (unknown.length > 0) {
    return {
      kind: "incompatible",
      reason: `The legacy migration ledger contains unknown migrations: ${unknown.map(({ id, name }) => `${id}_${name}`).join(", ")}. Use a compatible build.`,
    };
  }

  const hasForkHistory = normalized.some(({ id, name }) => upstreamNames.get(id) !== name);
  const seeded = manifest.flatMap(([id, name]) =>
    id <= upstreamBaseline || normalized.some((row) => row.id === id && row.name === name)
      ? [{ id, name }]
      : [],
  );
  const skipped = skippedMigrations(seeded, manifest, firstV2MigrationId);
  return skipped.length === 0
    ? { kind: "legacy", legacy, normalized, upstream: seeded, hasForkHistory }
    : { kind: "incompatible", reason: skippedMigrationReason(skipped) };
}

const headOf = (manifest: MigrationManifest) => Math.max(...manifest.map(([id]) => id));

// The desktop app reads this kind as "this build cannot open the database".
const historyError = (message: string) =>
  new Migrator.MigrationError({ kind: "BadState", message });

export function newerDatabaseError(
  { ledgers, lastUpgrade }: MigrationState,
  manifest: MigrationManifest,
) {
  const newest = (owner: string, head: number, ...tables: ReadonlyArray<LedgerTable>) => {
    const row = tables
      .flatMap((table) => ledgers[table] ?? [])
      .findLast(({ id }, _, rows) => id > head && id === latestId(rows));
    return row === undefined
      ? []
      : [
          `It has ${owner} migration ${row.id}_${row.name}, and this build knows none above ${head}.`,
        ];
  };
  const unknown = [
    ...newest("T3 Code", headOf(manifest), legacyMigrationTable, upstreamMigrationTable),
    ...newest("Better T3 Code", forkMigrationHead, forkMigrationTable),
  ];
  if (unknown.length === 0) return undefined;
  const writer =
    lastUpgrade === undefined
      ? "A newer build"
      : `A newer build of Better T3 Code (version ${lastUpgrade.version})`;
  return historyError(
    [
      `${writer} upgraded this database, and this build (version ${packageJson.version}) cannot open it.`,
      ...unknown,
      "Update Better T3 Code, or quit it and restore a copy from before that upgrade. Better T3 Code keeps such copies next to the database.",
      "The database was not changed.",
    ].join(" "),
  );
}

const forkRow = (ledgers: MigrationLedgers, manifest: MigrationManifest) => {
  const upstreamNames = new Map<number, string>(manifest);
  return ledgers[legacyMigrationTable]?.find(
    ({ id, name }) => upstreamNames.get(id) !== name && legacyForkRows.has(`${id}_${name}`),
  );
};

// Databases without fork history stay with upstream's checks and their messages.
function upstreamHistory(state: MigrationState, manifest: MigrationManifest) {
  const { ledgers } = state;
  if (
    ledgers[upstreamMigrationTable] === undefined &&
    ledgers[forkMigrationTable] === undefined &&
    forkRow(ledgers, manifest) === undefined
  ) {
    return ledgers[legacyMigrationTable] ?? [];
  }
  const newer = newerDatabaseError(state, manifest);
  if (newer !== undefined) return newer;
  const history = inspectMigrationLedgers(ledgers, manifest);
  return history.kind === "incompatible" ? historyError(history.reason) : history.upstream;
}

/** The upstream part of the recorded history, for upstream's own checks. */
export const readBetterT3UpstreamHistory = Effect.fn("readBetterT3UpstreamHistory")(function* (
  manifest: MigrationManifest,
) {
  const history = upstreamHistory(yield* readMigrationState(), manifest);
  return "message" in history ? yield* history : history;
});

/** The same for a database file that a server may be migrating right now. */
export function readBetterT3UpstreamHistorySync(
  db: NodeSqlite.DatabaseSync,
  manifest: MigrationManifest,
): ReadonlyArray<MigrationLedgerEntry> | Migrator.MigrationError {
  // One read transaction, so no ledger changes between two reads.
  db.exec("BEGIN");
  const state = Effect.runSync(
    readState((statement) =>
      Effect.sync(() => db.prepare(statement).all() as unknown as ReadonlyArray<never>),
    ),
  );
  const recorded = state.ledgers[upstreamMigrationTable] ?? [];
  // Clients compare this id with the one a release supports, so report a newer one.
  return latestId(recorded) > headOf(manifest) ? recorded : upstreamHistory(state, manifest);
}

/** The ledger upstream's migrator owns. It skips every id below the highest one in its ledger. */
export const betterT3UpstreamLedger = Effect.fn("betterT3UpstreamLedger")(function* (
  manifest: MigrationManifest,
) {
  const { ledgers } = yield* readMigrationState();
  if (ledgers[upstreamMigrationTable] !== undefined) return upstreamMigrationTable;
  const fork = forkRow(ledgers, manifest);
  if (fork === undefined) return legacyMigrationTable;
  return yield* historyError(
    `Upstream migrations cannot run while the shared ledger records Better T3 Code migration ${fork.id}_${fork.name}. Split the ledgers first.`,
  );
});
