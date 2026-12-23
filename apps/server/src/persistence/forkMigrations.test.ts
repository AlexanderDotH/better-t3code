import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import type { DatabaseMigrationProgress as Progress } from "@t3tools/contracts";
import {
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
  databaseMigrationProgress,
} from "@t3tools/shared/databaseMigrationLog";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import { runServicePreflight } from "../cloud/servicePreflight.ts";
import { SERVICE_LAUNCHER_PROTOCOL } from "../cloud/serviceProtocol.ts";
import { BUILD_MIGRATION_HEAD, databaseMigrationHead } from "./databaseMigrationHead.ts";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  forkMigrationHead,
  forkMigrationManifest,
  forkMigrationTable,
  legacyMigrationTable,
  upstreamMigrationTable,
} from "./forkMigrationHistory.ts";
import { hasPendingBetterT3Migrations, runBetterT3Migrations } from "./forkMigrations.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";
import PullRequestFilesViewed from "./Migrations/053_PullRequestFilesViewed.ts";
import OrchestrationV2 from "./Migrations/055_OrchestrationV2.ts";
import RemoveRedundantProjectionIndexes from "./Migrations/056_RemoveRedundantProjectionIndexes.ts";
import { migrationManifest as legacyForkManifest } from "./Migrations/LegacyForkMigrations.ts";

const v2Migrations = migrationManifest.filter(([id]) => id >= 55);
const memory = NodeSqliteClient.layer({ filename: ":memory:" });

const history = Effect.fn("readTestMigrationHistory")(function* (
  table: typeof legacyMigrationTable | typeof upstreamMigrationTable,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM ${sql(table)} ORDER BY migration_id
  `;
  return rows.map((row) => [row.migration_id, row.name] as const);
});

describe("runBetterT3Migrations", () => {
  it.effect("upgrades a database at exactly 54, then rechecks it without a write lock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      const legacy = yield* history(legacyMigrationTable);
      assert.isTrue(yield* hasPendingBetterT3Migrations());
      const current = yield* Ref.make<Progress | null>(null);
      const steps: Array<Progress | null> = [];
      const loggedSteps: Array<Progress | null> = [];
      let output = "";
      const pretty = Logger.consolePretty({ mode: "tty", colors: false });
      const logger = Logger.make((options) => {
        pretty.log(options);
        if (String(options.message).startsWith(DATABASE_MIGRATION_PROGRESS_MESSAGE)) {
          steps.push(Ref.getUnsafe(current));
          loggedSteps.push(databaseMigrationProgress(output.slice(-4_000)));
        }
      });
      assert.deepStrictEqual(
        yield* runBetterT3Migrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
          Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
          Effect.provideService(Console.Console, {
            ...globalThis.console,
            log: (...args) => {
              output += `${NodeUtil.format(...args)}\n`;
            },
          }),
        ),
        [...forkMigrationManifest, ...v2Migrations],
      );
      assert.deepStrictEqual(
        steps,
        v2Migrations.map((_, index) => ({ current: index + 1, total: v2Migrations.length })),
      );
      assert.deepStrictEqual(loggedSteps, steps);
      // The desktop goes back to its startup limit once the migrations are over.
      assert.isNull(databaseMigrationProgress(output.slice(-4_000), steps.at(-1)));
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* runBetterT3Migrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
        [],
      );
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(yield* history(upstreamMigrationTable), migrationManifest);
      assert.deepStrictEqual(yield* history(legacyMigrationTable), legacy);
      const v2Tables = yield* sql`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'orchestration_v2_%'
      `;
      assert.isAbove(v2Tables.length, 0);

      // query_only rejects BEGIN IMMEDIATE, which CLI startup would otherwise take on the live database.
      yield* sql`PRAGMA query_only = ON`;
      assert.isFalse(yield* hasPendingBetterT3Migrations());
      assert.deepStrictEqual(yield* runBetterT3Migrations(), []);
      assert.deepStrictEqual(yield* history(upstreamMigrationTable), migrationManifest);
    }).pipe(Effect.provide(memory)),
  );

  it.effect("keeps the migrations that finished before a later one failed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 81 });
      yield* sql`CREATE TABLE orchestration_v2_projection_turn_item_counts (thread_id TEXT)`;

      const current = yield* Ref.make<Progress | null>(null);
      const exit = yield* Effect.exit(
        runBetterT3Migrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* history(upstreamMigrationTable),
        migrationManifest.filter(([id]) => id <= 84),
      );
      assert.isTrue(yield* hasPendingBetterT3Migrations());
      yield* sql`DROP TABLE orchestration_v2_projection_turn_item_counts`;
      assert.deepStrictEqual(
        yield* runBetterT3Migrations(),
        migrationManifest.filter(([id]) => id > 84),
      );
      assert.isFalse(yield* hasPendingBetterT3Migrations());
    }).pipe(Effect.provide(memory)),
  );
});

describe("V2 preview upgrade", () => {
  it.effect("upgrades a published preview without replaying V2 or losing import progress", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 52 });
      yield* Migrator.make({})({
        loader: Migrator.fromRecord({ "53_OrchestrationV2": OrchestrationV2 }),
      });
      yield* sql`
        INSERT INTO orchestration_v2_legacy_imports
          (thread_id, source_updated_at, shell_imported_at, transcript_imported_at, imported_message_count)
        VALUES ('preview-thread', '2026-09-15', '2026-09-15', '2026-09-16', 42)
      `;
      yield* sql`
        UPDATE effect_sql_migrations SET created_at = '2026-09-15 00:00:00' WHERE migration_id = 53
      `;
      const imports = yield* sql`SELECT * FROM orchestration_v2_legacy_imports`;
      const original = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
      assert.deepStrictEqual(yield* runBetterT3Migrations(), [
        [53, "PullRequestFilesViewed"],
        [54, "ProjectionThreadsAutoSettleDisabledAt"],
        ...forkMigrationManifest,
        ...migrationManifest.filter(([id]) => id > 55),
      ]);
      assert.deepStrictEqual(yield* runBetterT3Migrations(), []);
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`,
        original,
      );
      assert.deepStrictEqual(yield* sql`SELECT * FROM orchestration_v2_legacy_imports`, imports);
      assert.deepStrictEqual(yield* history(upstreamMigrationTable), migrationManifest);
      assert.deepStrictEqual(
        yield* sql`SELECT created_at FROM effect_sql_migrations WHERE migration_id = 53`,
        [{ created_at: "2026-09-15 00:00:00" }],
      );
      yield* sql`
        INSERT INTO pull_request_files_viewed
          (provider, host, repository, number, viewer, path, revision, viewed_at)
        VALUES ('github', 'github.com', 'owner/repo', 1, 'viewer', 'file.ts', 'revision', '2026-09-17')
      `;
      assert.strictEqual((yield* sql`SELECT * FROM pull_request_files_viewed`).length, 1);
    }).pipe(Effect.provide(memory)),
  );

  it.effect.each([true])("upgrades preview migration 54 with index cleanup %s", (withIndexes) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 52 });
      yield* Migrator.make({})({
        loader: Migrator.fromRecord({
          "53_PullRequestFilesViewed": PullRequestFilesViewed,
          "54_OrchestrationV2": OrchestrationV2,
          ...(withIndexes
            ? { "55_RemoveRedundantProjectionIndexes": RemoveRedundantProjectionIndexes }
            : {}),
        }),
      });
      const original = yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
      yield* runBetterT3Migrations();
      assert.deepStrictEqual(yield* runBetterT3Migrations(), []);
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`,
        original,
      );
      assert.deepStrictEqual(yield* history(upstreamMigrationTable), migrationManifest);
      const columns = yield* sql<{
        readonly name: string;
      }>`PRAGMA table_info(projection_threads)`;
      assert.ok(columns.some((column) => column.name === "auto_settle_disabled_at"));
    }).pipe(Effect.provide(memory)),
  );
});

it.layer(NodeServices.layer)("fork migration history", (it) => {
  it.effect("registers every migration file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const files = (yield* fs.readDirectory(path.join(import.meta.dirname, "Migrations"))).flatMap(
        (name) => {
          const match = /^(\d+_\w+)\.ts$/.exec(name);
          return match ? [match[1]] : [];
        },
      );
      const registered = [...migrationManifest, ...forkMigrationManifest].map(
        ([id, name]) => `${id}_${name}`,
      );
      const known = new Set([
        ...registered,
        ...legacyForkManifest.map(([id, name]) => `${id}_${name}`),
      ]);
      const found = files.map((file) => file!.replace(/^0+/, ""));
      assert.deepStrictEqual(
        found.filter((file) => !known.has(file)),
        [],
      );
      assert.deepStrictEqual(
        registered.filter((file) => !found.includes(file)),
        [],
      );
    }),
  );

  it.effect("accepts known fork histories and blocks an incompatible split ledger", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-fork-preflight-" });
      const launcherProtocol = SERVICE_LAUNCHER_PROTOCOL;
      const writeLedger = (
        db: NodeSqlite.DatabaseSync,
        table: string,
        entries: ReadonlyArray<readonly [number, string]>,
      ) => {
        db.exec(`CREATE TABLE ${table} (migration_id INTEGER PRIMARY KEY, name TEXT)`);
        const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?)`);
        for (const [id, name] of entries) insert.run(id, name);
      };

      const legacy = path.join(directory, "legacy.sqlite");
      const legacyDb = new NodeSqlite.DatabaseSync(legacy);
      try {
        writeLedger(legacyDb, "effect_sql_migrations", legacyForkManifest);
      } finally {
        legacyDb.close();
      }
      expect(runServicePreflight({ databasePath: legacy, launcherProtocol }).status).toBe("ready");

      const databasePath = path.join(directory, "split.sqlite");
      const splitDb = new NodeSqlite.DatabaseSync(databasePath);
      try {
        writeLedger(
          splitDb,
          upstreamMigrationTable,
          migrationManifest.filter(([id]) => id <= 77),
        );
        const preflight = () => runServicePreflight({ databasePath, launcherProtocol });
        expect(preflight()).toMatchObject({
          status: "blocked",
          reason: expect.stringContaining("Only one independent migration ledger"),
        });

        writeLedger(splitDb, forkMigrationTable, forkMigrationManifest);
        expect(preflight().status).toBe("ready");
        expect(databaseMigrationHead(databasePath)).toBe(BUILD_MIGRATION_HEAD);

        const newer = forkMigrationHead + 1;
        splitDb.prepare(`INSERT INTO ${forkMigrationTable} VALUES (?, ?)`).run(newer, "NewerFork");
        expect(preflight()).toMatchObject({
          status: "blocked",
          reason: expect.stringContaining(`${newer}_NewerFork`),
        });

        splitDb.prepare(`DELETE FROM ${forkMigrationTable} WHERE migration_id = ?`).run(newer);
        splitDb.exec(`DELETE FROM ${upstreamMigrationTable} WHERE migration_id = 70`);
        expect(preflight()).toMatchObject({
          status: "blocked",
          reason: expect.stringContaining("70_PeerLinks (recorded: nothing)"),
        });

        // Clients compare the reported head with the one a release supports.
        const newerUpstream = BUILD_MIGRATION_HEAD + 1;
        splitDb
          .prepare(`INSERT INTO ${upstreamMigrationTable} VALUES (?, ?)`)
          .run(newerUpstream, "FromNightly");
        expect(databaseMigrationHead(databasePath)).toBe(newerUpstream);
        expect(preflight()).toMatchObject({
          status: "blocked",
          reason: expect.stringContaining(`${newerUpstream}_FromNightly`),
        });
      } finally {
        splitDb.close();
      }
    }),
  );
});
