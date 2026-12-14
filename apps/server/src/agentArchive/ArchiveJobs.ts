import type * as NodeSqlite from "node:sqlite";

import type {
  AgentAppPermission,
  AgentArchiveError,
  ArchiveJobKind,
  ArchiveQueue,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";

import * as ArchiveAccess from "./ArchiveAccess.ts";
import * as ArchiveDatabase from "./ArchiveDatabase.ts";
import { prepared } from "./ArchiveDatabase.ts";
import { isForgetJob } from "./providerCopies.ts";

export type ArchiveJobLane = "interactive" | "model" | "transcription";

/** A job starts only when no queued or running job of its app has a lower stage; stage 0 ignores and never holds up others. */
const ARCHIVE_JOB_PLAN = {
  chat: { lane: "interactive", stage: 0 },
  audio: { lane: "transcription", stage: 1 },
  image: { lane: "model", stage: 1 },
  video: { lane: "model", stage: 1 },
  document: { lane: "model", stage: 1 },
  other: { lane: "model", stage: 1 },
  issue: { lane: "model", stage: 1 },
  plan: { lane: "model", stage: 2 },
  section: { lane: "model", stage: 3 },
  period: { lane: "model", stage: 4 },
  report: { lane: "model", stage: 5 },
} as const satisfies Record<ArchiveJobKind, { lane: ArchiveJobLane; stage: number }>;

export interface ArchiveJob {
  readonly id: number;
  readonly key: string;
  readonly kind: ArchiveJobKind;
  readonly ref: string;
  readonly snapshotId: string | null;
  readonly inputHash: string;
  readonly attempts: number;
  readonly checkpoint: unknown;
}

/** Same key and same inputHash as a done job: nothing happens. A changed hash or `force` queues it again (checkpoint cleared). A queued/running one is left alone. */
export interface ArchiveJobRequest {
  readonly kind: ArchiveJobKind;
  readonly key: string;
  readonly ref: string;
  readonly snapshotId?: string;
  readonly inputHash?: string;
  readonly force?: boolean;
}

/** retry: backoff, at most 3 attempts · rate-limited: the whole lane waits, no attempt counted · defer: this job waits, no attempt counted · blocked: needs the user (credential, permission, project) · failed: final */
export class ArchiveJobFailure extends Schema.TaggedError<
  ArchiveJobFailure,
  { readonly brand: unique symbol }
>()("ArchiveJobFailure", {
  outcome: Schema.Literals(["retry", "rate-limited", "defer", "blocked", "failed"]),
  /** Shown to the user: plain, no secrets, no message content. */
  reason: Schema.String,
  retryAfterMs: Schema.optionalKey(Schema.Number),
}) {
  override get message(): string {
    return this.reason;
  }
}

export interface ArchiveJobContext {
  readonly appId: string;
  readonly job: ArchiveJob;
  readonly settings: ArchiveAccess.ArchiveAgentSettings;
  /** Persists partial results so an interrupted job goes on where it stopped. */
  readonly saveCheckpoint: (value: unknown) => Effect.Effect<void, ArchiveJobFailure>;
  readonly enqueue: (
    jobs: ReadonlyArray<ArchiveJobRequest>,
  ) => Effect.Effect<void, ArchiveJobFailure>;
}

export type ArchiveJobHandler = (
  context: ArchiveJobContext,
) => Effect.Effect<void, ArchiveJobFailure>;

/** Each handler stores its own result and must be safe to run twice. */
export class ArchiveJobHandlers extends Context.Service<
  ArchiveJobHandlers,
  Partial<Record<ArchiveJobKind, ArchiveJobHandler>>
>()("t3/agentArchive/ArchiveJobs/ArchiveJobHandlers") {}

export class ArchiveJobs extends Context.Service<
  ArchiveJobs,
  {
    readonly enqueue: (
      appId: string,
      jobs: ReadonlyArray<ArchiveJobRequest>,
    ) => Effect.Effect<void, AgentArchiveError>;
    readonly progress: (appId: string) => Effect.Effect<ArchiveQueue, AgentArchiveError>;
    readonly control: (
      appId: string,
      input: {
        readonly control: "pause" | "resume" | "cancel" | "retry";
        readonly kind?: ArchiveJobKind | undefined;
      },
    ) => Effect.Effect<void, AgentArchiveError>;
    /** After the user chose another agent: it takes over now, also what the last one had to leave. */
    readonly agentChanged: (appId: string) => Effect.Effect<void, AgentArchiveError>;
    /** Interrupts one job by key, for "stop answering". */
    readonly cancelJob: (appId: string, key: string) => Effect.Effect<void, AgentArchiveError>;
    /** Startup: running → queued, then starts the workers of every app with work left. */
    readonly recover: Effect.Effect<void>;
    /** Test hook: resolves when the app has nothing left that could start now. */
    readonly drain: (appId: string) => Effect.Effect<void>;
  }
>()("t3/agentArchive/ArchiveJobs") {}

export const MODEL_CALLS_PER_APP = 8;
const PER_APP: Readonly<Record<ArchiveJobLane, number>> = {
  interactive: 2,
  model: MODEL_CALLS_PER_APP,
  transcription: 8,
};
/** Shared by every app's archive, so a second large import does not double the load. */
const PER_SERVER: Readonly<Record<ArchiveJobLane, number>> = {
  interactive: 4,
  model: 10,
  transcription: 12,
};
/** The handler asks the model about this many pictures at once, so each takes a share of a place. */
export const PICTURES_PER_CALL = 4;
const placesOf = (kind: ArchiveJobKind) => (kind === "image" ? 1 / PICTURES_PER_CALL : 1);
const LANES = [
  "interactive",
  "transcription",
  "model",
] as const satisfies ReadonlyArray<ArchiveJobLane>;

const AGENT_LANES: ReadonlyArray<ArchiveJobLane> = ["interactive", "model"];
const AGENT_LANES_JSON = JSON.stringify(AGENT_LANES);

const MAX_ATTEMPTS = 3;
const FIRST_RETRY_MS = 30_000;
const DEFAULT_LANE_WAIT_MS = 5 * 60_000;
const DEFAULT_DEFER_MS = 60_000;
const LONGEST_WAIT_MS = 8 * 24 * 60 * 60_000;
/** A longer timer would fire late by the time the computer slept. */
const LONGEST_SLEEP_MS = 5 * 60_000;
const DATABASE_RETRY_MS = 60_000;
const MAX_PROBLEMS = 20;

const PERMISSIONS: Partial<Record<ArchiveJobKind, AgentAppPermission>> = {
  image: "media",
  video: "media",
  document: "media",
  other: "media",
  issue: "media",
  audio: "transcription",
};

interface RunningJob {
  readonly job: ArchiveJob;
  readonly lane: ArchiveJobLane;
  readonly settled: Deferred.Deferred<void>;
  fiber: Fiber.Fiber<void> | undefined;
  /** Set when the user stops it: what the row becomes. Any other interruption queues it again. */
  stopAs: "queued" | "cancelled" | undefined;
  /** Its input changed while it ran, so this run's result is already out of date. */
  outdated: boolean;
}

interface AppQueue {
  readonly appId: string;
  readonly running: Map<number, RunningJob>;
  timer: Fiber.Fiber<void> | undefined;
  /** Has work that only waits for another app's job to finish. */
  waitsForServer: boolean;
  drained: Array<Deferred.Deferred<void>>;
}

interface LaneWait {
  readonly until: number;
  readonly reason: string;
}

const isoTime = (epochMs: number) => DateTime.formatIso(DateTime.makeUnsafe(epochMs));

const clampWait = (waitMs: number) => Math.min(Math.max(Math.ceil(waitMs), 1_000), LONGEST_WAIT_MS);

const readLaneWait = (
  database: NodeSqlite.DatabaseSync,
  lane: ArchiveJobLane,
  now: number,
): LaneWait | undefined => {
  const row = prepared(database, "SELECT value FROM meta WHERE key = ?").get(`lane_wait:${lane}`);
  if (row === undefined) return undefined;
  const wait = JSON.parse(row.value as string) as LaneWait;
  return wait.until > now ? wait : undefined;
};

const hasOpenJobs = (database: NodeSqlite.DatabaseSync, lane: ArchiveJobLane) =>
  prepared(
    database,
    "SELECT 1 FROM jobs WHERE state IN ('queued', 'running') AND lane = ? LIMIT 1",
  ).get(lane) !== undefined;

const isPaused = (database: NodeSqlite.DatabaseSync) =>
  prepared(database, "SELECT 1 FROM meta WHERE key = 'paused'").get() !== undefined;

const toJob = (row: Record<string, NodeSqlite.SQLOutputValue>): ArchiveJob => ({
  id: row.id as number,
  key: row.key as string,
  kind: row.kind as ArchiveJobKind,
  ref: row.ref as string,
  snapshotId: row.snapshot_id as string | null,
  inputHash: row.input_hash as string,
  attempts: row.attempts as number,
  checkpoint: row.checkpoint === null ? null : (JSON.parse(row.checkpoint as string) as unknown),
});

/** Chat questions are not part of the analysis: only a control that names them touches them. */
const kindFilter = (kind: ArchiveJobKind | undefined) =>
  kind === undefined
    ? { sql: "kind <> 'chat'", values: [], matches: (other: ArchiveJobKind) => other !== "chat" }
    : { sql: "kind = ?", values: [kind], matches: (other: ArchiveJobKind) => other === kind };

const EMPTY_COUNTS = {
  total: 0,
  done: 0,
  queued: 0,
  running: 0,
  failed: 0,
  blocked: 0,
  cancelled: 0,
};

const readProgress = (database: NodeSqlite.DatabaseSync, now: number): ArchiveQueue => {
  const totals = { ...EMPTY_COUNTS };
  const byKind = new Map<ArchiveJobKind, typeof EMPTY_COUNTS>();
  for (const row of prepared(
    database,
    "SELECT kind, state, count(*) AS count FROM jobs WHERE kind <> 'chat' GROUP BY kind, state",
  ).all()) {
    const kind = row.kind as ArchiveJobKind;
    const state = row.state as Exclude<keyof typeof EMPTY_COUNTS, "total">;
    const count = row.count as number;
    const counts = byKind.get(kind) ?? { ...EMPTY_COUNTS };
    byKind.set(kind, counts);
    for (const target of [counts, totals]) {
      target[state] += count;
      target.total += count;
    }
  }
  const wait = LANES.filter((lane) => hasOpenJobs(database, lane))
    .flatMap((lane) => readLaneWait(database, lane, now) ?? [])
    .toSorted((left, right) => right.until - left.until)[0];
  return {
    paused: isPaused(database),
    ...totals,
    // Rounded down, so 100 means that nothing is left.
    percent: totals.total === 0 ? 0 : Math.floor((totals.done / totals.total) * 1_000) / 10,
    waitingUntil: wait?.until ?? null,
    waitingReason: wait?.reason ?? null,
    kinds: (Object.keys(ARCHIVE_JOB_PLAN) as ArchiveJobKind[]).flatMap((kind) => {
      const counts = byKind.get(kind);
      return counts === undefined ? [] : [{ kind, ...counts }];
    }),
    problems: prepared(
      database,
      `SELECT kind, state, coalesce(error, '') AS reason, count(*) AS count FROM jobs
       WHERE state IN ('failed', 'blocked') AND kind <> 'chat'
       GROUP BY kind, state, error ORDER BY max(updated_at) DESC, max(id) DESC LIMIT ${MAX_PROBLEMS}`,
    )
      .all()
      .map((row) => ({
        kind: row.kind as ArchiveJobKind,
        state: row.state as "failed" | "blocked",
        reason: row.reason as string,
        count: row.count as number,
      })),
  };
};

const NO_ARCHIVE: ArchiveQueue = {
  paused: false,
  ...EMPTY_COUNTS,
  percent: 0,
  waitingUntil: null,
  waitingReason: null,
  kinds: [],
  problems: [],
};

/** The worker outlives whatever woke it, so each job starts its own trace. */
const detachedFromSpan = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.updateContext(
      (context: Context.Context<never>) =>
        Context.omit(Tracer.ParentSpan)(context) as Context.Context<never>,
    ),
  );

const retryLater = (error: AgentArchiveError) =>
  new ArchiveJobFailure({ outcome: "retry", reason: error.reason });

export const makeArchiveJobs = Effect.gen(function* () {
  const database = yield* ArchiveDatabase.ArchiveDatabase;
  const access = yield* ArchiveAccess.ArchiveAccess;
  const handlers = yield* ArchiveJobHandlers;

  const queues = new Map<string, AppQueue>();
  const serverRunning: Record<ArchiveJobLane, number> = {
    interactive: 0,
    model: 0,
    transcription: 0,
  };

  const queueOf = (appId: string): AppQueue => {
    let queue = queues.get(appId);
    if (queue === undefined) {
      queue = { appId, running: new Map(), timer: undefined, waitsForServer: false, drained: [] };
      queues.set(appId, queue);
    }
    return queue;
  };

  const release = (queue: AppQueue, entry: RunningJob) => {
    if (!queue.running.delete(entry.job.id)) return;
    serverRunning[entry.lane] -= placesOf(entry.job.kind);
    Deferred.doneUnsafe(entry.settled, Exit.void);
  };

  /** Marks every job that may start now as running, and answers when to look again. */
  const claim = (
    db: NodeSqlite.DatabaseSync,
    queue: AppQueue,
    now: number,
    claimed: Array<RunningJob>,
  ): number | undefined => {
    // A running row without a fiber was cut off by a stop, so it goes back in line with its checkpoint.
    prepared(
      db,
      `UPDATE jobs SET state = 'queued'
       WHERE state = 'running' AND id NOT IN (SELECT value FROM json_each(?))`,
    ).run(JSON.stringify([...queue.running.keys()]));

    const paused = isPaused(db);
    const stage = prepared(
      db,
      "SELECT min(stage) AS stage FROM jobs WHERE state IN ('queued', 'running') AND stage > 0",
    ).get()!.stage as number | null;
    const wakeAt: Array<number> = [];

    for (const lane of LANES) {
      if (paused && lane !== "interactive") continue;
      const wait = readLaneWait(db, lane, now);
      if (wait !== undefined) {
        if (hasOpenJobs(db, lane)) wakeAt.push(wait.until);
        continue;
      }
      if (lane === "model" && hasOpenJobs(db, "interactive")) continue;
      let open = PER_APP[lane];
      for (const entry of queue.running.values()) {
        if (entry.lane === lane) open -= placesOf(entry.job.kind);
      }
      if (open <= 0) continue;
      const rows = prepared(
        db,
        `SELECT * FROM jobs WHERE state = 'queued' AND lane = ? AND stage = ? AND not_before <= ?
         ORDER BY id LIMIT ?`,
      ).all(
        lane,
        lane === "interactive" ? 0 : (stage ?? 0),
        now,
        Math.ceil(open * PICTURES_PER_CALL),
      );
      for (const row of rows) {
        const places = placesOf(row.kind as ArchiveJobKind);
        // Skipping it would let the pictures behind it take every place that becomes free.
        if (places > open) break;
        if (places > PER_SERVER[lane] - serverRunning[lane]) {
          queue.waitsForServer = true;
          break;
        }
        open -= places;
        prepared(db, "UPDATE jobs SET state = 'running', updated_at = ? WHERE id = ?").run(
          isoTime(now),
          row.id as number,
        );
        const entry: RunningJob = {
          job: toJob(row),
          lane,
          settled: Deferred.makeUnsafe(),
          fiber: undefined,
          stopAs: undefined,
          outdated: false,
        };
        claimed.push(entry);
        queue.running.set(entry.job.id, entry);
        serverRunning[lane] += places;
      }
    }

    const later = prepared(
      db,
      "SELECT min(not_before) AS at FROM jobs WHERE state = 'queued' AND not_before > ?",
    ).get(now)!.at as number | null;
    if (later !== null) wakeAt.push(later);
    return wakeAt.length === 0 ? undefined : Math.min(...wakeAt);
  };

  // Runs after every change to a queue, inside the spans of whatever changed it.
  const pump = Effect.fnUntraced(function* (appId: string): Effect.fn.Return<void> {
    const queue = queueOf(appId);
    const scope = yield* database.scope(appId);
    const now = yield* Clock.currentTimeMillis;
    const claimed: Array<RunningJob> = [];
    queue.waitsForServer = false;
    // Opening would create the archive again that was just removed.
    if (scope.state._tag !== "Closed" && (yield* database.exists(appId))) {
      const wakeAt = yield* database
        .transaction(appId, (db) => claim(db, queue, now, claimed))
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("The queue of an agent app archive could not go on", {
              appId,
              code: error.code,
            }).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  for (const entry of claimed.splice(0)) release(queue, entry);
                  return now + DATABASE_RETRY_MS;
                }),
              ),
            ),
          ),
        );
      for (const entry of claimed) {
        const fiber = yield* runJob(queue, entry).pipe(
          detachedFromSpan,
          // An interrupt that comes before the first step must still settle the row.
          Effect.forkIn(scope, { uninterruptible: true }),
        );
        entry.fiber = fiber;
        // A scope that closed meanwhile never starts the fiber.
        if (fiber.pollUnsafe() !== undefined) release(queue, entry);
      }
      yield* setTimer(queue, scope, wakeAt === undefined ? undefined : wakeAt - now);
    }
    if (queue.running.size === 0 && !queue.waitsForServer) {
      for (const drained of queue.drained.splice(0)) Deferred.doneUnsafe(drained, Exit.void);
    }
  }, Effect.uninterruptible);

  const setTimer = Effect.fnUntraced(function* (
    queue: AppQueue,
    scope: Scope.Scope,
    delayMs: number | undefined,
  ) {
    const previous = queue.timer;
    queue.timer = undefined;
    if (previous !== undefined) yield* Fiber.interrupt(previous);
    if (delayMs === undefined) return;
    queue.timer = yield* Effect.sleep(Math.min(delayMs, LONGEST_SLEEP_MS)).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          queue.timer = undefined;
          return pump(queue.appId);
        }),
      ),
      detachedFromSpan,
      Effect.forkIn(scope),
    );
  });

  const requirePermissions = Effect.fnUntraced(function* (appId: string, job: ArchiveJob) {
    const needed = PERMISSIONS[job.kind];
    // Deleting what was sent before is never refused.
    const permissions: ReadonlyArray<AgentAppPermission> = isForgetJob(job)
      ? ["archive"]
      : ["archive", "background", ...(needed ? [needed] : [])];
    for (const permission of permissions) {
      yield* access.require(appId, permission).pipe(
        Effect.mapError(
          (error) =>
            new ArchiveJobFailure({
              outcome: error.code === "busy" || error.code === "failed" ? "retry" : "blocked",
              reason: error.reason,
            }),
        ),
      );
    }
  });

  const perform = Effect.fn("ArchiveJobs.perform")(function* (queue: AppQueue, entry: RunningJob) {
    const { appId } = queue;
    const { job } = entry;
    yield* Effect.annotateCurrentSpan({ "archive.app": appId, "archive.job.kind": job.kind });
    yield* requirePermissions(appId, job);
    const stored = yield* database
      .use(appId, ArchiveDatabase.readSettings)
      .pipe(Effect.mapError(retryLater));
    if (stored === null) {
      return yield* new ArchiveJobFailure({
        outcome: "blocked",
        reason: "The analysis has no settings yet. Confirm an import, then retry.",
      });
    }
    const settings = yield* access.withAgent(appId, stored).pipe(Effect.mapError(retryLater));
    const handler = handlers[job.kind];
    if (handler === undefined) {
      return yield* new ArchiveJobFailure({
        outcome: "failed",
        reason: "This version of T3 Code cannot do this step of the analysis.",
      });
    }
    yield* handler({
      appId,
      job,
      settings,
      saveCheckpoint: Effect.fnUntraced(function* (value: unknown) {
        yield* database
          .use(appId, (db) => {
            // It belongs to the old input, and the next run starts from the new one.
            if (entry.outdated) return;
            prepared(db, "UPDATE jobs SET checkpoint = ? WHERE id = ?").run(
              JSON.stringify(value) ?? null,
              job.id,
            );
          })
          .pipe(Effect.mapError(retryLater));
      }),
      enqueue: (jobs) => enqueue(appId, jobs, job.key).pipe(Effect.mapError(retryLater)),
    });
  });

  const settle = (
    queue: AppQueue,
    entry: RunningJob,
    end: "done" | "queued" | "cancelled" | ArchiveJobFailure,
    now: number,
  ) =>
    database.transaction(queue.appId, (db) => {
      const write = (change: {
        readonly state: "queued" | "done" | "failed" | "blocked" | "cancelled";
        readonly error?: string;
        readonly attempts?: number;
        readonly notBefore?: number;
      }) =>
        prepared(
          db,
          `UPDATE jobs SET state = ?, error = ?, attempts = ?, not_before = ?, updated_at = ?,
             checkpoint = CASE WHEN ? THEN NULL ELSE checkpoint END
           WHERE id = ?`,
        ).run(
          change.state,
          change.error ?? null,
          change.attempts ?? entry.job.attempts,
          change.notBefore ?? 0,
          isoTime(now),
          change.state === "done" || entry.outdated ? 1 : 0,
          entry.job.id,
        );

      if (typeof end !== "string" && end.outcome === "rate-limited") {
        const until = now + clampWait(end.retryAfterMs ?? DEFAULT_LANE_WAIT_MS);
        const known = readLaneWait(db, entry.lane, now);
        if (known === undefined || known.until < until) {
          prepared(db, "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
            `lane_wait:${entry.lane}`,
            JSON.stringify({ until, reason: end.reason } satisfies LaneWait),
          );
        }
      }
      if (entry.outdated && end !== "cancelled") return write({ state: "queued", attempts: 0 });
      if (typeof end === "string") return write({ state: end });
      switch (end.outcome) {
        case "rate-limited":
          return write({ state: "queued" });
        case "defer":
          return write({
            state: "queued",
            notBefore: now + clampWait(end.retryAfterMs ?? DEFAULT_DEFER_MS),
          });
        case "retry": {
          const attempts = entry.job.attempts + 1;
          return attempts >= MAX_ATTEMPTS
            ? write({ state: "failed", error: end.reason, attempts })
            : write({
                state: "queued",
                error: end.reason,
                attempts,
                notBefore:
                  now +
                  clampWait(Math.max(FIRST_RETRY_MS * 4 ** (attempts - 1), end.retryAfterMs ?? 0)),
              });
        }
        case "blocked":
        case "failed":
          return write({ state: end.outcome, error: end.reason });
      }
    });

  /** Forked uninterruptible: only the handler can be interrupted, never the writing of how it ended. */
  const runJob = Effect.fnUntraced(function* (queue: AppQueue, entry: RunningJob) {
    const exit = yield* Effect.suspend(() =>
      entry.stopAs === undefined ? perform(queue, entry) : Effect.interrupt,
    ).pipe(Effect.interruptible, Effect.exit);
    // Tells an interrupt from outside apart from a handler that interrupted itself.
    const interrupted =
      entry.stopAs !== undefined ||
      Exit.isFailure(yield* Effect.void.pipe(Effect.interruptible, Effect.exit));

    let end: Parameters<typeof settle>[2];
    if (Exit.isSuccess(exit)) end = "done";
    else if (interrupted) end = entry.stopAs ?? "queued";
    else {
      const failure = Cause.findErrorOption(exit.cause);
      if (Option.isSome(failure)) end = failure.value;
      else if (Cause.hasInterruptsOnly(exit.cause)) {
        end = new ArchiveJobFailure({ outcome: "retry", reason: "This step was interrupted." });
      } else {
        yield* Effect.logError("A job of an agent app archive stopped with an internal error", {
          appId: queue.appId,
          kind: entry.job.kind,
          ...ArchiveDatabase.archiveFaultForLog(Cause.squash(exit.cause)),
        });
        end = new ArchiveJobFailure({
          outcome: "failed",
          reason: "This step stopped because of an internal error. You can retry it.",
        });
      }
    }

    const now = yield* Clock.currentTimeMillis;
    const stored = yield* settle(queue, entry, end, now).pipe(Effect.exit);
    release(queue, entry);
    for (const other of queues.values()) {
      if (other !== queue && other.waitsForServer) yield* pump(other.appId);
    }
    if (Exit.isSuccess(stored)) return yield* pump(queue.appId);
    // Starting it again at once would spin while the disk is full.
    const scope = yield* database.scope(queue.appId);
    if (scope.state._tag !== "Closed") yield* setTimer(queue, scope, DATABASE_RETRY_MS);
  });

  const enqueue = Effect.fn("ArchiveJobs.enqueue")(function* (
    appId: string,
    jobs: ReadonlyArray<ArchiveJobRequest>,
    from?: string,
  ) {
    if (jobs.length === 0) return;
    const now = isoTime(yield* Clock.currentTimeMillis);
    const queue = queueOf(appId);
    yield* database.transaction(appId, (db) => {
      for (const request of jobs) {
        const { lane, stage } = ARCHIVE_JOB_PLAN[request.kind];
        const snapshotId = request.snapshotId ?? null;
        const inputHash = request.inputHash ?? "";
        const known = prepared(db, "SELECT id, state, input_hash FROM jobs WHERE key = ?").get(
          request.key,
        );
        if (known === undefined) {
          prepared(
            db,
            `INSERT INTO jobs (key, kind, lane, stage, ref, snapshot_id, input_hash, state, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
          ).run(
            request.key,
            request.kind,
            lane,
            stage,
            request.ref,
            snapshotId,
            inputHash,
            now,
            now,
          );
          continue;
        }
        const id = known.id as number;
        const fresh = known.input_hash !== inputHash || request.force === true;
        const running = queue.running.get(id);
        // A running row without a fiber was cut off by a stop and waits like a queued one.
        const waits =
          running === undefined && ["queued", "running"].includes(known.state as string);
        if (known.state === "done" && !fresh) continue;
        if (running !== undefined) {
          // A job that asks for itself would otherwise never end.
          if (!fresh || request.key === from) continue;
          running.outdated = true;
        }
        if (waits && known.input_hash === inputHash) {
          prepared(db, "UPDATE jobs SET ref = ?, snapshot_id = ? WHERE id = ?").run(
            request.ref,
            snapshotId,
            id,
          );
          continue;
        }
        prepared(
          db,
          `UPDATE jobs SET kind = ?, lane = ?, stage = ?, ref = ?, snapshot_id = ?, input_hash = ?,
             state = CASE state WHEN 'running' THEN 'running' ELSE 'queued' END,
             attempts = 0, not_before = 0, error = NULL, updated_at = ?,
             checkpoint = CASE WHEN ? THEN NULL ELSE checkpoint END
           WHERE id = ?`,
        ).run(
          request.kind,
          lane,
          stage,
          request.ref,
          snapshotId,
          inputHash,
          now,
          fresh ? 1 : 0,
          id,
        );
      }
    });
    yield* pump(appId);
  }, Effect.uninterruptible);

  const stop = (entries: ReadonlyArray<RunningJob>, stopAs: "queued" | "cancelled") =>
    Effect.suspend(() => {
      for (const entry of entries) entry.stopAs = stopAs;
      return Effect.forEach(
        entries,
        (entry) =>
          (entry.fiber === undefined ? Effect.void : Fiber.interrupt(entry.fiber)).pipe(
            Effect.andThen(Deferred.await(entry.settled)),
          ),
        { concurrency: "unbounded", discard: true },
      );
    });

  const cancelWhere = Effect.fnUntraced(function* (
    appId: string,
    filter: {
      readonly sql: string;
      readonly values: ReadonlyArray<string>;
      readonly matches: (job: ArchiveJob) => boolean;
    },
  ) {
    const queue = queueOf(appId);
    // Again after each round: a job that was just stopped may have queued more before it ended.
    while (true) {
      const now = isoTime(yield* Clock.currentTimeMillis);
      yield* database.use(appId, (db) =>
        prepared(
          db,
          `UPDATE jobs SET state = 'cancelled', error = NULL, updated_at = ?
           WHERE state = 'queued' AND ${filter.sql}`,
        ).run(now, ...filter.values),
      );
      const running = [...queue.running.values()].filter((entry) => filter.matches(entry.job));
      if (running.length === 0) break;
      yield* stop(running, "cancelled");
    }
    yield* pump(appId);
  });

  const control = Effect.fn("ArchiveJobs.control")(function* (
    appId: string,
    input: Parameters<ArchiveJobs["Service"]["control"]>[1],
  ) {
    if (!(yield* database.exists(appId))) return;
    const { matches, sql, values } = kindFilter(input.kind);
    switch (input.control) {
      case "pause": {
        yield* database.use(appId, (db) =>
          prepared(db, "INSERT OR REPLACE INTO meta (key, value) VALUES ('paused', '1')").run(),
        );
        yield* stop(
          [...queueOf(appId).running.values()].filter((entry) => entry.lane !== "interactive"),
          "queued",
        );
        return;
      }
      case "resume":
        yield* database.use(appId, (db) =>
          prepared(db, "DELETE FROM meta WHERE key = 'paused'").run(),
        );
        return yield* pump(appId);
      case "cancel":
        return yield* cancelWhere(appId, { sql, values, matches: (job) => matches(job.kind) });
      case "retry": {
        const now = isoTime(yield* Clock.currentTimeMillis);
        const lanes = new Set(
          (Object.keys(ARCHIVE_JOB_PLAN) as ArchiveJobKind[])
            .filter(matches)
            .map((kind) => ARCHIVE_JOB_PLAN[kind].lane),
        );
        yield* database.transaction(appId, (db) => {
          prepared(
            db,
            `UPDATE jobs SET state = 'queued', attempts = 0, not_before = 0, error = NULL, updated_at = ?
             WHERE state IN ('failed', 'blocked', 'cancelled') AND ${sql}`,
          ).run(now, ...values);
          // Asking by hand means now, also for what waits for its next attempt or for a limit to end.
          prepared(
            db,
            `UPDATE jobs SET not_before = 0 WHERE state = 'queued' AND not_before > 0 AND ${sql}`,
          ).run(...values);
          for (const lane of lanes) {
            prepared(db, "DELETE FROM meta WHERE key = ?").run(`lane_wait:${lane}`);
          }
        });
        return yield* pump(appId);
      }
    }
  }, Effect.uninterruptible);

  return ArchiveJobs.of({
    enqueue,
    progress: Effect.fn("ArchiveJobs.progress")(function* (appId) {
      if (!(yield* database.exists(appId))) return NO_ARCHIVE;
      const now = yield* Clock.currentTimeMillis;
      return yield* database.use(appId, (db) => readProgress(db, now));
    }),
    control,
    agentChanged: Effect.fn("ArchiveJobs.agentChanged")(function* (appId) {
      if (!(yield* database.exists(appId))) return;
      // First, so that no call to the old agent can still report its limit for the new one.
      yield* stop(
        [...queueOf(appId).running.values()].filter((entry) => AGENT_LANES.includes(entry.lane)),
        "queued",
      );
      const now = isoTime(yield* Clock.currentTimeMillis);
      yield* database.transaction(appId, (db) => {
        prepared(
          db,
          `UPDATE jobs SET state = 'queued', attempts = 0, not_before = 0, error = NULL, updated_at = ?
           WHERE state IN ('queued', 'blocked') AND lane IN (SELECT value FROM json_each(?))`,
        ).run(now, AGENT_LANES_JSON);
        prepared(
          db,
          "DELETE FROM meta WHERE key IN (SELECT 'lane_wait:' || value FROM json_each(?))",
        ).run(AGENT_LANES_JSON);
      });
      yield* pump(appId);
    }, Effect.uninterruptible),
    cancelJob: Effect.fn("ArchiveJobs.cancelJob")(function* (appId, key) {
      if (!(yield* database.exists(appId))) return;
      yield* cancelWhere(appId, {
        sql: "key = ?",
        values: [key],
        matches: (job) => job.key === key,
      });
    }, Effect.uninterruptible),
    recover: database.apps.pipe(
      Effect.flatMap((apps) => Effect.forEach(apps, pump, { discard: true })),
      Effect.withSpan("ArchiveJobs.recover"),
    ),
    drain: Effect.fn("ArchiveJobs.drain")(function* (appId) {
      const drained = yield* Deferred.make<void>();
      queueOf(appId).drained.push(drained);
      yield* pump(appId);
      yield* Deferred.await(drained);
    }),
  });
});

export const layer = Layer.effect(ArchiveJobs, makeArchiveJobs);
