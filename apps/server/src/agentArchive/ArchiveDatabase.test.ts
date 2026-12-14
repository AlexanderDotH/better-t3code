// @effect-diagnostics nodeBuiltinImport:off -- checks files and modes on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { makeArchiveDatabase } from "./ArchiveDatabase.ts";

const APP = "app";

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-archive-database-" });
  return { directory, archive: yield* makeArchiveDatabase({ directory }) };
});

const mode = (path: string) => NodeFS.statSync(path).mode & 0o777;

it.layer(NodeServices.layer)("ArchiveDatabase", (it) => {
  it.effect("keeps the archive readable for its owner only", () =>
    Effect.gen(function* () {
      const { archive } = yield* setup;
      yield* archive.transaction(APP, (sqlite) =>
        sqlite.prepare("INSERT INTO people VALUES ('a', 'Anna')").run(),
      );
      const { database, root, media } = archive.paths(APP);
      expect([root, media].map(mode)).toEqual([0o700, 0o700]);
      expect([database, `${database}-wal`].map(mode)).toEqual([0o600, 0o600]);
    }),
  );

  it.effect("leaves an archive of a newer version alone and says what to do", () =>
    Effect.gen(function* () {
      const { archive, directory } = yield* setup;
      const { database, root } = archive.paths(APP);
      NodeFS.mkdirSync(root, { recursive: true });
      const newer = new NodeSqlite.DatabaseSync(database);
      newer.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      newer.exec("INSERT INTO meta VALUES ('schema_version', '99')");
      newer.close();
      const error = yield* archive.use(APP, () => undefined).pipe(Effect.flip);
      expect(error.reason).toContain("Update T3 Code");

      const untouched = new NodeSqlite.DatabaseSync(database, { readOnly: true });
      expect(
        untouched.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE type = 'table'").get(),
      ).toMatchObject({ count: 1 });
      untouched.close();
      expect(NodeFS.existsSync(NodePath.join(directory, APP))).toBe(true);
    }),
  );

  it.effect("rolls a failed transaction back and quotes none of its text", () =>
    Effect.gen(function* () {
      const { archive } = yield* setup;
      const error = yield* archive
        .transaction(APP, (sqlite) => {
          sqlite.prepare("INSERT INTO people VALUES ('a', 'Anna')").run();
          throw new Error("text of a message");
        })
        .pipe(Effect.flip);
      expect(error.reason).not.toContain("text of a message");
      expect(
        yield* archive.use(APP, (sqlite) => sqlite.prepare("SELECT * FROM people").all()),
      ).toEqual([]);
    }),
  );

  it.effect("starts empty after a removal, and never leaves the app's directory", () =>
    Effect.gen(function* () {
      const { archive, directory } = yield* setup;
      const people = archive.use(APP, (sqlite) => sqlite.prepare("SELECT * FROM people").all());
      yield* archive.use(APP, (sqlite) =>
        sqlite.prepare("INSERT INTO people VALUES ('a', 'Anna')").run(),
      );
      const other = NodePath.join(directory, "archive");
      NodeFS.mkdirSync(other);
      yield* archive.remove("..");
      yield* archive.remove(".");
      expect(NodeFS.existsSync(other)).toBe(true);
      expect(yield* archive.apps).toEqual([APP]);

      yield* Effect.all([archive.remove(APP), archive.close(APP)], { concurrency: "unbounded" });
      expect(yield* archive.exists(APP)).toBe(false);
      expect(yield* people).toEqual([]);
    }),
  );
});
