// @effect-diagnostics nodeBuiltinImport:off - read synchronously by the preflight subprocess and at startup.
import * as NodeFS from "node:fs";
import * as NodeSqlite from "node:sqlite";

import {
  forkMigrationTable,
  legacyMigrationTable,
  migrationManifest,
  type MigrationLedgers,
  upstreamMigrationTable,
} from "./Migrations.ts";

export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));

/** A missing database has no ledgers; an unreadable one has unknown history. */
export function recordedMigrationLedgers(databasePath: string): MigrationLedgers | null {
  let db: NodeSqlite.DatabaseSync;
  try {
    db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
  } catch {
    return NodeFS.existsSync(databasePath) ? null : {};
  }
  try {
    db.exec("BEGIN");
    const tableExists = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    );
    const ledgers: MigrationLedgers = {};
    for (const table of [
      upstreamMigrationTable,
      forkMigrationTable,
      legacyMigrationTable,
    ] as const) {
      if (tableExists.get(table) === undefined) continue;
      ledgers[table] = db
        .prepare(`SELECT migration_id, name FROM ${table} ORDER BY migration_id`)
        .all()
        .map((row) => ({ id: Number(row.migration_id), name: String(row.name) }));
    }
    return ledgers;
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      // A read-only handle has nothing to flush; the result above still stands.
    }
  }
}

/** Highest upstream migration the database holds once this build's migrations have run. */
export function databaseMigrationHead(databasePath: string): number | undefined {
  const ledgers = recordedMigrationLedgers(databasePath);
  if (ledgers === null) return undefined;
  const recorded = ledgers[upstreamMigrationTable] ?? ledgers[legacyMigrationTable] ?? [];
  return Math.max(BUILD_MIGRATION_HEAD, ...recorded.map(({ id }) => id));
}
