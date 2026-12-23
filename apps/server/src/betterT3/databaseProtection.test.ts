// @effect-diagnostics nodeBuiltinImport:off - Fixtures compare whole database files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import packageJson from "../../package.json" with { type: "json" };
import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import * as ServerConfig from "../config.ts";
import {
  forkMigrationHead,
  forkMigrationManifest,
  forkMigrationTable,
  legacyMigrationTable,
  upgradesTable,
  upstreamMigrationTable,
} from "../persistence/forkMigrationHistory.ts";
import { runBetterT3Migrations } from "../persistence/forkMigrations.ts";
import { migrationManifest } from "../persistence/Migrations.ts";
import {
  migrationManifest as legacyForkManifest,
  runMigrations as runLegacyForkMigrations,
} from "../persistence/Migrations/LegacyForkMigrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const upstreamHead = Math.max(...migrationManifest.map(([id]) => id));

const withDatabase = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig.ServerConfig;
    return yield* effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
  });

const startServer = Effect.gen(function* () {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  yield* Effect.void.pipe(Effect.provide(SqlitePersistence.layerFromPath(dbPath)));
});

// A database from before the split, upgraded to the given upstream migration by a build that left no
// copy and no version behind.
const seedDatabase = (upstreamThrough: number) =>
  withDatabase(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA journal_mode = WAL`;
      yield* runLegacyForkMigrations();
      yield* sql`
        INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES ('project', 'Kept project', '/workspace/project', '[]', '2026-09-01', '2026-09-01')
      `;
      yield* runBetterT3Migrations({ toMigrationInclusive: upstreamThrough });
      yield* sql`DROP TABLE ${sql(upgradesTable)}`;
    }),
  );

const readLedger = Effect.fn("readLedger")(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM ${sql(table)} ORDER BY migration_id
  `;
  return rows.map(({ migration_id, name }) => [migration_id, name] as const);
});

const listCopies = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  return NodeFS.readdirSync(stateDir).filter((file) => file.startsWith("statev2-"));
});

const expectRefusal = Effect.fn("expectRefusal")(function* (kind: Migrator.MigrationError["kind"]) {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  const before = NodeFS.readFileSync(dbPath);
  const result = yield* Effect.result(startServer);
  assert.isTrue(Result.isFailure(result));
  if (Result.isSuccess(result)) return "";
  assert.instanceOf(result.failure, Migrator.MigrationError);
  assert.propertyVal(result.failure, "kind", kind);
  assert.isTrue(before.equals(NodeFS.readFileSync(dbPath)), "the database file changed");
  return result.failure.message;
});

const home = () => ServerConfig.layerTest(process.cwd(), { prefix: "t3-database-protection-" });

it.layer(NodeServices.layer)("database protection", (it) => {
  it.effect("starts with the three ledgers of a long-used database", () =>
    Effect.gen(function* () {
      yield* seedDatabase(133);
      yield* startServer;
      yield* startServer;

      yield* withDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(yield* readLedger(legacyMigrationTable), [...legacyForkManifest]);
          assert.deepStrictEqual(yield* readLedger(upstreamMigrationTable), migrationManifest);
          assert.deepStrictEqual(yield* readLedger(forkMigrationTable), forkMigrationManifest);
          assert.deepStrictEqual(yield* sql`SELECT title FROM projection_projects`, [
            { title: "Kept project" },
          ]);
        }),
      );
    }).pipe(Effect.provide(home())),
  );

  it.effect("creates a new database without a copy", () =>
    Effect.gen(function* () {
      yield* startServer;
      assert.deepStrictEqual(yield* listCopies, []);
      assert.deepStrictEqual(
        yield* withDatabase(readLedger(forkMigrationTable)),
        forkMigrationManifest,
      );
    }).pipe(Effect.provide(home())),
  );

  it.effect.each([
    { ledger: upstreamMigrationTable, newer: upstreamHead + 1 },
    { ledger: forkMigrationTable, newer: forkMigrationHead + 1 },
    { ledger: legacyMigrationTable, newer: upstreamHead + 1 },
  ])("refuses a database with a newer migration in $ledger", ({ ledger, newer }) =>
    Effect.gen(function* () {
      yield* seedDatabase(upstreamHead);
      const recordNewer = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO ${sql(ledger)} (migration_id, name) VALUES (${newer}, 'FromNewerBuild')`;
      });
      yield* withDatabase(recordNewer);
      const unnamed = yield* expectRefusal("BadState");
      assert.include(unnamed, `${newer}_FromNewerBuild`);
      assert.include(unnamed, `this build (version ${packageJson.version}) cannot open it`);
      assert.include(unnamed, "Update Better T3 Code, or quit it and restore a copy");

      yield* withDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE ${sql(upgradesTable)} (app_version TEXT, upstream_head INTEGER, fork_head INTEGER)`;
          yield* sql`INSERT INTO ${sql(upgradesTable)} VALUES ('98.7.6', ${newer}, ${newer})`;
        }),
      );
      assert.include(yield* expectRefusal("BadState"), "Better T3 Code (version 98.7.6)");
      assert.deepStrictEqual(yield* listCopies, []);
    }).pipe(Effect.provide(home())),
  );

  it.effect("copies the database with its WAL before pending migrations run", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-22T21:13:05.123Z"));
      const { dbPath, stateDir } = yield* ServerConfig.ServerConfig;
      yield* seedDatabase(upstreamHead - 1);
      for (const file of [
        "statev2-2026-10-01T08-00-00-000Z-before-0.1.0.sqlite",
        "statev2-2026-10-01T08-00-00-000Z-before-0.1.0.sqlite-wal",
        "statev2-2026-11-01T08-00-00-000Z-before-0.1.1.sqlite",
        "statev2-2026-12-01T08-00-00-000Z-before-0.1.2.sqlite.partial",
        "statev2-notes.txt",
      ]) {
        NodeFS.writeFileSync(NodePath.join(stateDir, file), "earlier");
      }

      // An open connection keeps this row in the WAL.
      const other = new NodeSqlite.DatabaseSync(dbPath);
      yield* Effect.addFinalizer(() => Effect.sync(() => other.close()));
      other.exec("PRAGMA wal_autocheckpoint = 0; UPDATE projection_projects SET title = 'In WAL'");
      yield* startServer;

      const name = `statev2-2026-12-22T21-13-05-123Z-before-${packageJson.version}.sqlite`;
      assert.sameMembers(yield* listCopies, [
        "statev2-2026-11-01T08-00-00-000Z-before-0.1.1.sqlite",
        name,
        `${name}-wal`,
        "statev2-notes.txt",
      ]);
      const copy = NodePath.join(stateDir, name);
      // The copy holds every chat, so clients must not be able to download it.
      const isServerInternalPath = yield* makeIsServerInternalPath;
      assert.isTrue(yield* isServerInternalPath(copy));
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual(yield* sql`PRAGMA integrity_check`, [{ integrity_check: "ok" }]);
        assert.deepStrictEqual(yield* sql`SELECT title FROM projection_projects`, [
          { title: "In WAL" },
        ]);
        assert.deepStrictEqual(
          yield* readLedger(upstreamMigrationTable),
          migrationManifest.slice(0, -1),
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: copy })));
      assert.deepStrictEqual(
        yield* withDatabase(readLedger(upstreamMigrationTable)),
        migrationManifest,
      );
    }).pipe(Effect.scoped, Effect.provide(home())),
  );

  it.effect("does not migrate when the copy fails", () =>
    Effect.gen(function* () {
      yield* seedDatabase(upstreamHead - 1);
      const fullDisk = ChildProcessSpawner.make(() =>
        Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
            exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(1) }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.encodeText(Stream.make("cp: No space left on device\n")),
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        ),
      );

      const message = yield* expectRefusal("Failed").pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fullDisk),
      );

      assert.include(message, "Could not copy the database");
      assert.include(message, "cp: No space left on device");
      assert.include(message, "The database was not upgraded or changed");
      assert.deepStrictEqual(yield* listCopies, []);
    }).pipe(Effect.provide(home())),
  );

  it.effect("keeps the copy from before an upgrade that needs several starts", () =>
    Effect.gen(function* () {
      yield* seedDatabase(129);
      yield* withDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`CREATE TABLE workflow_run_result_previews (blocks_migration_131 TEXT)`;
        }),
      );
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const readCopies = Effect.gen(function* () {
        const copies = (yield* listCopies).filter((file) => file.endsWith(".sqlite")).toSorted();
        return yield* Effect.forEach(copies, (copy) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [project] = yield* sql<{ title: string }>`SELECT title FROM projection_projects`;
            const latest = (yield* readLedger(upstreamMigrationTable)).at(-1)?.[0];
            return [copy, latest, project?.title];
          }).pipe(
            Effect.provide(NodeSqliteClient.layer({ filename: NodePath.join(stateDir, copy) })),
          ),
        );
      });
      // Another build may write to the database between two starts.
      const startAt = Effect.fn("startAt")(function* (minute: number) {
        yield* TestClock.setTime(minute * 60_000);
        yield* withDatabase(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`UPDATE projection_projects SET title = ${`Start ${minute}`}`;
          }),
        );
        return yield* Effect.result(startServer);
      });
      for (const minute of [1, 2, 3]) {
        assert.isTrue(Result.isFailure(yield* startAt(minute)));
      }
      assert.deepStrictEqual(yield* readCopies, [
        [`statev2-1970-01-01T00-01-00-000Z-before-${packageJson.version}.sqlite`, 129, "Start 1"],
        [`statev2-1970-01-01T00-03-00-000Z-during-${packageJson.version}.sqlite`, 130, "Start 3"],
      ]);

      for (const copy of yield* listCopies) NodeFS.rmSync(NodePath.join(stateDir, copy));
      yield* withDatabase(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`DROP TABLE workflow_run_result_previews`;
        }),
      );
      assert.isTrue(Result.isSuccess(yield* startAt(4)));
      assert.deepStrictEqual(yield* readCopies, [
        [`statev2-1970-01-01T00-04-00-000Z-during-${packageJson.version}.sqlite`, 130, "Start 4"],
      ]);
      assert.deepStrictEqual(
        yield* withDatabase(readLedger(upstreamMigrationTable)),
        migrationManifest,
      );
    }).pipe(Effect.provide(home())),
  );
});
