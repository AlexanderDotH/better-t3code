import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
} from "@t3tools/shared/databaseMigrationLog";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import packageJson from "../../package.json" with { type: "json" };
import { copyDatabaseBeforeUpgrade } from "../betterT3/databaseCopy.ts";
import {
  type DatabaseUpgrade,
  forkMigrationEntries,
  forkMigrationHead,
  forkMigrationTable,
  inspectMigrationLedgers,
  latestId,
  type LegacyConvergence,
  newerDatabaseError,
  readMigrationState,
  upgradesTable,
  upstreamBaseline,
  upstreamMigrationTable,
} from "./forkMigrationHistory.ts";
import {
  makeMigrationLoader,
  migrationManifest,
  runMigrations,
  type RunMigrationsOptions,
} from "./Migrations.ts";
import Migration0005 from "./Migrations/005_Projections.ts";
import Migration0008 from "./Migrations/008_ProjectionThreadActivitySequence.ts";
import Migration0013 from "./Migrations/013_ProjectionThreadProposedPlans.ts";
import Migration0014 from "./Migrations/014_ProjectionThreadProposedPlanImplementation.ts";
import Migration0015 from "./Migrations/015_ProjectionTurnsSourceProposedPlan.ts";
import { ensureFrozenMessageEditLookupIndex } from "./Migrations/068_LegacyV1RecoveryArchive.ts";

const upstreamHead = Math.max(...migrationManifest.map(([id]) => id));

const run = Migrator.make({});

const forkLoader = Migrator.fromRecord(
  Object.fromEntries(
    forkMigrationEntries.map(([id, name, migration]) => [`${id}_${name}`, migration]),
  ),
);

const hasFrozenMessageEditLookupIndex = Effect.fn("hasFrozenMessageEditLookupIndex")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const index = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_orch_receipts_frozen_message_edits'
  `;
  return index.length > 0;
});

// Fails for a database this build must not touch, before anything is written.
const planUpgrade = Effect.fn("planUpgrade")(function* () {
  const state = yield* readMigrationState();
  const newer = newerDatabaseError(state, migrationManifest);
  if (newer !== undefined) return yield* newer;
  const history = inspectMigrationLedgers(state.ledgers, migrationManifest);
  if (history.kind === "incompatible") {
    return yield* new Migrator.MigrationError({ kind: "BadState", message: history.reason });
  }
  const prepareFork = history.kind === "legacy" || latestId(history.fork) < forkMigrationHead;
  const repairIndex = !(yield* hasFrozenMessageEditLookupIndex());
  return {
    state,
    history,
    prepareFork,
    repairIndex,
    isPending: prepareFork || repairIndex || latestId(history.upstream) < upstreamHead,
  };
});

/** Refuses a database that a newer build upgraded or whose history this build cannot continue. */
export const checkBetterT3Migrations = () => planUpgrade().pipe(Effect.asVoid);

export const hasPendingBetterT3Migrations = () =>
  planUpgrade().pipe(Effect.map(({ isPending }) => isPending));

const convergeLegacyDatabase = Effect.fn("convergeLegacyDatabase")(function* (
  history: LegacyConvergence,
) {
  const sql = yield* SqlClient.SqlClient;
  const latestLegacyId = latestId(history.legacy);
  const missing = makeMigrationLoader(upstreamBaseline).pipe(
    Effect.map((migrations) =>
      migrations.filter(([id, name]) => {
        if (id <= 32 && id <= latestLegacyId) return false;
        // Fork project creation can carry an explicit default. Keep it through upstream's cleanup.
        if (history.hasForkHistory && id === 44) return false;
        return !history.normalized.some((row) => row.id === id && row.name === name);
      }),
    ),
  );
  // Keep the original ledger immutable and publish both new ledgers in one transaction.
  const executed = yield* run({ table: upstreamMigrationTable, loader: missing });
  const executedIds = new Set(executed.map(([id]) => id));
  const recorded = history.upstream
    .filter(({ id }) => !executedIds.has(id))
    .map(({ id, name }) => ({ migration_id: id, name }));
  if (Arr.isArrayNonEmpty(recorded)) {
    yield* sql`INSERT INTO ${sql(upstreamMigrationTable)} ${sql.insert(recorded)}`;
  }
  // Upstream 63 may already have removed the V1 tables used by the fork bootstrap.
  const planTables =
    yield* sql`SELECT name FROM sqlite_master WHERE name = 'projection_thread_proposed_plans'`;
  if (planTables.length === 0) {
    yield* Migration0005;
    yield* Migration0013;
    yield* Migration0014;
    yield* Migration0015;
    yield* Migration0008;
  }
  return executed;
});

const thisUpgrade: DatabaseUpgrade = {
  version: packageJson.version,
  upstreamHead,
  forkHead: forkMigrationHead,
};

const isThisUpgrade = (upgrade: DatabaseUpgrade | undefined) =>
  upgrade?.version === thisUpgrade.version &&
  upgrade.upstreamHead === thisUpgrade.upstreamHead &&
  upgrade.forkHead === thisUpgrade.forkHead;

// An older build that refuses this database names the version recorded here.
const recordUpgrade = Effect.fn("recordUpgrade")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS ${sql(upgradesTable)} (
      app_version TEXT NOT NULL,
      upstream_head INTEGER NOT NULL,
      fork_head INTEGER NOT NULL,
      upgraded_at TEXT NOT NULL DEFAULT current_timestamp
    )
  `;
  yield* sql`
    INSERT INTO ${sql(upgradesTable)} (app_version, upstream_head, fork_head)
    VALUES (${thisUpgrade.version}, ${thisUpgrade.upstreamHead}, ${thisUpgrade.forkHead})
  `;
});

const upgradeDatabase = Effect.fn("runBetterT3Migrations")(function* <E, R>(
  keepCopy: (resumes: boolean) => Effect.Effect<void, E, R>,
  options?: RunMigrationsOptions,
) {
  const { state, history, prepareFork, repairIndex, isPending } = yield* planUpgrade();
  if (!isPending) {
    yield* Effect.logDebug("Database schema is current");
    return [];
  }
  yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  // A start after a failed step resumes the upgrade, and the database may hold new chats since then.
  const resumes = isThisUpgrade(state.lastUpgrade);
  if (!state.isEmpty) yield* keepCopy(resumes);

  const sql = yield* SqlClient.SqlClient;
  const prepared = yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!resumes) yield* recordUpgrade();
      if (!prepareFork) return [];
      const converged = history.kind === "legacy" ? yield* convergeLegacyDatabase(history) : [];
      // Fork migrations need V1 plans, turns and activities that upstream 63 removes.
      const upstream = yield* run({
        table: upstreamMigrationTable,
        loader: makeMigrationLoader(upstreamBaseline),
      });
      const fork = yield* run({ table: forkMigrationTable, loader: forkLoader });
      return [...converged, ...upstream, ...fork];
    }),
  );
  const upstream = yield* runMigrations(options);
  if (repairIndex) {
    yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
    // Upstream 55 adds the receipt column after the first fork archive phase.
    yield* ensureFrozenMessageEditLookupIndex;
  }

  const executed = [...prepared, ...upstream];
  yield* Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(
    Effect.annotateLogs({ migrations: executed.map(([id, name]) => `${id}_${name}`) }),
  );
  return executed;
});

/** Runs the pending migrations of upstream and the fork without keeping a copy. */
export const runBetterT3Migrations = (options?: RunMigrationsOptions) =>
  upgradeDatabase(() => Effect.void, options);

/** The same for the server's database file, which is copied before the first change. */
export const migrateBetterT3Database = (databasePath: string) =>
  upgradeDatabase((resumes) =>
    copyDatabaseBeforeUpgrade(databasePath, packageJson.version, resumes),
  );
