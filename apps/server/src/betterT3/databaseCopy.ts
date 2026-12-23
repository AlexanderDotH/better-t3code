import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProcessRunner from "../processRunner.ts";

const KEPT_COPIES = 2;

// The clone flags fall back to a full copy, which can take minutes on a slow disk.
const COPY_TIMEOUT = "1 hour";

const copyFile = Effect.fn("databaseCopy.copyFile")(function* (
  source: string,
  destination: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  if (platform === "win32") {
    yield* fs.copyFile(source, destination);
  } else {
    const runner = yield* ProcessRunner.make();
    // Opening the database here and closing it again would drop SQLite's POSIX locks.
    const cp = (...flags: ReadonlyArray<string>) =>
      runner
        .run({ command: "cp", args: [...flags, source, destination], timeout: COPY_TIMEOUT })
        .pipe(
          Effect.filterOrFail(
            ({ code }) => code === 0,
            ({ stderr }) =>
              new Migrator.MigrationError({
                kind: "Failed",
                message: stderr.trim() || "cp failed",
              }),
          ),
        );
    yield* cp(platform === "darwin" ? "-c" : "--reflink=auto").pipe(Effect.catch(() => cp()));
  }
  yield* fs.open(destination, { flag: "r+" }).pipe(
    Effect.flatMap((file) => file.sync),
    Effect.scoped,
  );
});

/**
 * Copies the database next to itself before `version` changes it, and keeps the newest copies.
 * `resumes`: the upgrade stopped halfway earlier, so this copy must not replace the one from before it.
 * A copy is a complete database: rename it and its -wal file to restore it.
 */
export const copyDatabaseBeforeUpgrade = Effect.fn("copyDatabaseBeforeUpgrade")(
  function* (databasePath: string, version: string, resumes: boolean) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    // SQLite keeps the WAL beside the resolved file, not beside a symlink to it.
    const source = yield* fs.realPath(databasePath);
    const directory = path.dirname(source);
    const { name, ext } = path.parse(source);
    const time = DateTime.formatIso(yield* DateTime.now).replace(/[:.]/g, "-");
    const moment = resumes ? "during" : "before";
    const copy = path.join(directory, `${name}-${time}-${moment}-${version}${ext}`);
    const partial = `${copy}.partial`;

    const removeOldCopies = Effect.gen(function* () {
      const files = (yield* fs.readDirectory(directory)).flatMap((file) => {
        const copied = file.startsWith(`${name}-`)
          ? /^\d{4}-\d\d-\d\dT[\dZ-]+-(before|during)-/.exec(file.slice(name.length + 1))
          : null;
        const main = file.replace(/(-wal|-shm|\.partial)$/, "");
        return copied === null || !main.endsWith(ext) ? [] : [{ file, main, moment: copied[1] }];
      });
      const earlier = files
        .filter(
          (copied) =>
            copied.moment === "before" &&
            copied.file === copied.main &&
            copied.main !== path.basename(copy),
        )
        .map(({ main }) => main)
        .toSorted();
      const kept = new Set([path.basename(copy), ...earlier.slice(1 - KEPT_COPIES)]);
      // Sorted, a database goes before its WAL, so what a crash leaves is never a stale copy.
      for (const { file, main } of files.toSorted((a, b) => (a.file < b.file ? -1 : 1))) {
        if (!kept.has(main)) yield* fs.remove(path.join(directory, file), { force: true });
      }
    });

    // The write lock keeps other processes from committing or restarting the WAL during the copy.
    // Pages checkpointed meanwhile are in both files, so the database goes first.
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* copyFile(source, partial);
        if (yield* fs.exists(`${source}-wal`)) yield* copyFile(`${source}-wal`, `${copy}-wal`);
        yield* fs.rename(partial, copy);
        yield* Effect.log("Copied the database before upgrading it").pipe(
          Effect.annotateLogs({ copy }),
        );
        yield* removeOldCopies.pipe(Effect.ignore({ log: "Warn" }));
      }).pipe(
        Effect.onError(() =>
          Effect.forEach([partial, `${copy}-wal`], (file) => fs.remove(file, { force: true }), {
            discard: true,
          }).pipe(Effect.ignore),
        ),
      ),
    );
  },
  (effect, databasePath) =>
    effect.pipe(
      Effect.mapError(
        (cause) =>
          new Migrator.MigrationError({
            kind: "Failed",
            cause,
            message: `Could not copy the database at ${databasePath} before upgrading it (${cause.message}). The database was not upgraded or changed. Free up disk space or check who may write to that folder, then start again.`,
          }),
      ),
    ),
);
