// @effect-diagnostics nodeBuiltinImport:off -- Private SQLite cache and atomic project-wide budget reservations live on the owning server.
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import type { ProjectIndexSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const decodeVector = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(Schema.Number.check(Schema.isFinite())).check(Schema.isMaxLength(8192)),
  ),
);

export interface SemanticRate {
  /** USD per million tokens, equal to microdollars per token. */
  readonly input: number;
  readonly output: number;
  readonly metered: boolean;
}

export interface SemanticUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface SemanticEntry {
  readonly id: string;
  readonly hash: string;
  readonly summary: string;
  readonly vector: readonly number[];
}

function charge(rate: SemanticRate, usage: SemanticUsage) {
  return {
    tokens: usage.inputTokens + usage.outputTokens,
    micros: Math.ceil(usage.inputTokens * rate.input + usage.outputTokens * rate.output),
  };
}

export class ProjectSemanticStore {
  private readonly db: NodeSqlite.DatabaseSync;
  constructor(directory: string) {
    this.db = new NodeSqlite.DatabaseSync(NodePath.join(directory, "intelligence.sqlite"));
    this.db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS usage (
        project TEXT NOT NULL, month TEXT NOT NULL,
        tokens INTEGER NOT NULL, micros INTEGER NOT NULL,
        PRIMARY KEY(project, month)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS knowledge (
        scope TEXT NOT NULL, model TEXT NOT NULL, node TEXT NOT NULL,
        revision INTEGER NOT NULL, hash TEXT NOT NULL, summary TEXT NOT NULL, vector TEXT NOT NULL,
        PRIMARY KEY(scope, model, node)
      ) STRICT;
    `);
  }
  close() {
    this.db.close();
  }

  /** An interrupted or unreported call retains its full reservation, including after a restart. */
  reserve(
    project: string,
    month: string,
    settings: ProjectIndexSettings,
    rate: SemanticRate,
    estimated: SemanticUsage,
  ) {
    const { tokens, micros } = charge(rate, estimated);
    const tokenCap = settings.monthlyTokens ?? 0;
    const costCap = Math.floor((settings.monthlyUsd ?? 0) * 1_000_000);
    if (
      !Number.isSafeInteger(tokenCap) ||
      tokenCap <= 0 ||
      !Number.isSafeInteger(tokens) ||
      tokens <= 0 ||
      !Number.isSafeInteger(micros) ||
      micros < 0 ||
      (rate.metered && (!Number.isSafeInteger(costCap) || costCap <= 0))
    )
      return null;

    // Reserve in a single statement. All worktrees of one project share the same row.
    const result = this.db
      .prepare(`
      INSERT INTO usage (project, month, tokens, micros)
      SELECT ?, ?, ?, ? WHERE ? <= ? AND ? <= ?
      ON CONFLICT(project, month) DO UPDATE SET
        tokens = tokens + excluded.tokens, micros = micros + excluded.micros
      WHERE tokens + excluded.tokens <= ? AND (? = 0 OR micros + excluded.micros <= ?)
    `)
      .run(
        project,
        month,
        tokens,
        micros,
        tokens,
        tokenCap,
        micros,
        costCap,
        tokenCap,
        Number(rate.metered),
        costCap,
      );
    if (result.changes !== 1) return null;
    let settled = false;
    return (actual: SemanticUsage) => {
      if (
        settled ||
        !Number.isSafeInteger(actual.inputTokens) ||
        !Number.isSafeInteger(actual.outputTokens) ||
        actual.inputTokens <= 0 ||
        actual.outputTokens < 0
      )
        return;
      const used = charge(rate, actual);
      if (!Number.isSafeInteger(used.tokens) || !Number.isSafeInteger(used.micros)) return;
      this.db
        .prepare(`UPDATE usage SET tokens=tokens+?, micros=micros+? WHERE project=? AND month=?`)
        .run(used.tokens - tokens, used.micros - micros, project, month);
      settled = true;
    };
  }

  diagnostics(project: string, month: string, scope: string) {
    const history = this.db
      .prepare(`SELECT month,tokens,micros FROM usage
       WHERE project=? ORDER BY month DESC LIMIT 12`)
      .all(project)
      .map((row) => ({
        month: String(row.month),
        tokens: Number(row.tokens),
        usd: Number(row.micros) / 1_000_000,
      }));
    const current = history.find((item) => item.month === month);
    const bytes = this.db
      .prepare(`SELECT SUM(length(CAST(summary AS BLOB)) + length(vector)) AS bytes
        FROM knowledge WHERE scope=?`)
      .get(scope);
    return {
      history,
      usedTokens: current?.tokens ?? 0,
      usedUsd: current?.usd ?? 0,
      storageBytes: Number(bytes?.bytes ?? 0),
    };
  }

  read(
    scope: string,
    model: string,
    ids: readonly string[],
    revision?: number,
    includeVectors = true,
  ) {
    const results = new Map<string, SemanticEntry>();
    if (!ids.length) return results;
    const rows = this.db
      .prepare(`SELECT node,hash,summary,CASE WHEN ?=1 THEN vector ELSE '[]' END AS vector FROM knowledge
      WHERE scope=? AND model=? AND node IN (SELECT value FROM json_each(?))
        AND (? IS NULL OR revision=?)`)
      .iterate(
        Number(includeVectors),
        scope,
        model,
        JSON.stringify(ids),
        revision ?? null,
        revision ?? null,
      );
    for (const row of rows) {
      const vector = decodeVector(row.vector);
      if (vector._tag === "None") continue;
      const id = String(row.node);
      results.set(id, {
        id,
        hash: String(row.hash),
        summary: String(row.summary),
        vector: vector.value,
      });
    }
    return results;
  }

  write(scope: string, model: string, revision: number, entry: SemanticEntry) {
    this.db
      .prepare(`INSERT INTO knowledge (scope,model,node,revision,hash,summary,vector)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(scope,model,node) DO UPDATE SET
      revision=excluded.revision, hash=excluded.hash, summary=excluded.summary, vector=excluded.vector`)
      .run(
        scope,
        model,
        entry.id,
        revision,
        entry.hash,
        entry.summary,
        JSON.stringify(entry.vector),
      );
  }

  prune(scope: string, revision: number, model: string) {
    this.db
      .prepare("DELETE FROM knowledge WHERE scope=? AND (revision<>? OR model<>?)")
      .run(scope, revision, model);
  }

  clear(scope: string) {
    this.db.prepare("DELETE FROM knowledge WHERE scope=?").run(scope);
  }
}
