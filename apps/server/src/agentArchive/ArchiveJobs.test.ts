// @effect-diagnostics nodeBuiltinImport:off -- checks what is left on disk.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AgentArchiveError, type AgentAppPermission } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import { ArchiveAccess } from "./ArchiveAccess.ts";
import { ArchiveDatabase, makeArchiveDatabase } from "./ArchiveDatabase.ts";
import {
  ArchiveJobFailure,
  ArchiveJobHandlers,
  ArchiveJobs,
  makeArchiveJobs,
  type ArchiveJobContext,
  type ArchiveJobRequest,
} from "./ArchiveJobs.ts";

const APP = "app";
const settings = { model: "m", language: "en", people: [], instructions: "" };

/** Every started job lands in `started`; `behave` decides how it goes on. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-archive-jobs-" });
  const started = yield* Queue.unbounded<ArchiveJobContext>();
  const granted = new Set<AgentAppPermission>(["archive", "background", "media", "transcription"]);
  const test = {
    directory,
    started,
    granted,
    behave: (_context: ArchiveJobContext): Effect.Effect<void, ArchiveJobFailure> => Effect.void,
  };
  const run = (context: ArchiveJobContext) =>
    Queue.offer(started, context).pipe(Effect.andThen(Effect.suspend(() => test.behave(context))));

  /** A server process on the same files. Closing its scope is a clean stop; leaving it open is a crash. */
  const startServer = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const context = yield* Layer.buildWithScope(
      Layer.effect(ArchiveJobs, makeArchiveJobs).pipe(
        Layer.provide(
          Layer.succeed(ArchiveJobHandlers, {
            image: run,
            document: run,
            audio: run,
            plan: run,
            section: run,
            chat: run,
          }),
        ),
        Layer.provide(
          Layer.mock(ArchiveAccess)({
            withAgent: (_, settings) => Effect.succeed(settings),
            require: (_, permission) =>
              granted.has(permission)
                ? Effect.void
                : Effect.fail(
                    new AgentArchiveError({
                      code: "permission",
                      permission,
                      reason: `Allow ${permission} first.`,
                    }),
                  ),
          }),
        ),
        Layer.provideMerge(Layer.effect(ArchiveDatabase, makeArchiveDatabase({ directory }))),
      ),
      scope,
    );
    const database = Context.get(context, ArchiveDatabase);
    yield* database.use(APP, (sqlite) =>
      sqlite
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)")
        .run(JSON.stringify(settings)),
    );
    return {
      database,
      jobs: Context.get(context, ArchiveJobs),
      stop: Scope.close(scope, Exit.void),
      states: database.use(APP, (sqlite) =>
        Object.fromEntries(
          sqlite
            .prepare("SELECT key, state FROM jobs ORDER BY id")
            .all()
            .map((row) => [row.key, row.state]),
        ),
      ),
    };
  });
  return Object.assign(test, { startServer });
});

const job = (
  kind: ArchiveJobRequest["kind"],
  name: string,
  rest: Partial<ArchiveJobRequest> = {},
): ArchiveJobRequest => ({ kind, key: `${kind}:${name}`, ref: name, ...rest });

const documents = (count: number) =>
  Array.from({ length: count }, (_, index) => job("document", String(index + 1)));

const startedKeys = (test: { readonly started: Queue.Queue<ArchiveJobContext> }) =>
  Queue.clear(test.started).pipe(Effect.map((contexts) => contexts.map(({ job }) => job.key)));

it.layer(NodeServices.layer)("ArchiveJobs", (it) => {
  it.effect("goes on from the checkpoint after a crash and keeps finished work", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const crashed = yield* test.startServer;
      const saved = yield* Deferred.make<void>();
      test.behave = ({ job, saveCheckpoint }) =>
        job.ref === "long"
          ? saveCheckpoint({ frames: 3 }).pipe(
              Effect.andThen(Deferred.succeed(saved, undefined)),
              Effect.andThen(Effect.never),
            )
          : Effect.void;
      yield* crashed.jobs.enqueue(APP, [job("image", "short")]);
      yield* crashed.jobs.drain(APP);
      yield* crashed.jobs.enqueue(APP, [job("image", "long")]);
      yield* Deferred.await(saved);
      yield* Queue.clear(test.started);

      test.behave = () => Effect.void;
      const server = yield* test.startServer;
      yield* server.jobs.recover;
      const resumed = yield* Queue.take(test.started);
      expect(resumed.job).toMatchObject({
        key: "image:long",
        attempts: 0,
        checkpoint: { frames: 3 },
      });
      yield* server.jobs.drain(APP);
      expect(yield* Queue.size(test.started)).toBe(0);
      expect(yield* server.jobs.progress(APP)).toMatchObject({ done: 2, total: 2, percent: 100 });
    }),
  );

  it.effect("runs the stages in order and lets a blocked kind hold up nothing", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      test.granted.delete("transcription");
      const { jobs } = yield* test.startServer;
      const lastImage = yield* Deferred.make<void>();
      test.behave = ({ job, enqueue }) =>
        job.key === "image:c"
          ? Deferred.await(lastImage)
          : job.kind === "plan"
            ? enqueue([{ kind: "section", key: "section:1", ref: "1" }])
            : Effect.void;
      yield* jobs.enqueue(APP, [
        job("plan", "s"),
        job("audio", "a"),
        job("image", "a"),
        job("image", "b"),
        job("image", "c"),
      ]);
      for (const ref of ["a", "b", "c"]) {
        expect((yield* Queue.take(test.started)).job.ref).toBe(ref);
      }
      // Once this one has started, nothing but the running image can hold back the plan.
      yield* jobs.enqueue(APP, [job("image", "d")]);
      expect((yield* Queue.take(test.started)).job.ref).toBe("d");
      yield* Deferred.succeed(lastImage, undefined);
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["plan:s", "section:1"]);
      expect(yield* jobs.progress(APP)).toMatchObject({
        total: 7,
        done: 6,
        blocked: 1,
        problems: [
          { kind: "audio", state: "blocked", reason: "Allow transcription first.", count: 1 },
        ],
      });

      test.granted.add("transcription");
      yield* jobs.control(APP, { control: "retry", kind: "audio" });
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["audio:a"]);
    }),
  );

  it.effect("starts no analysis while a question is open, and counts only the analysis", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs } = yield* test.startServer;
      const image = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      test.behave = ({ job }) =>
        job.key === "image:a"
          ? Deferred.await(image)
          : job.kind === "chat"
            ? Deferred.await(answer)
            : Effect.void;
      yield* jobs.enqueue(APP, [job("image", "a")]);
      yield* jobs.enqueue(APP, [job("chat", "q")]);
      yield* jobs.enqueue(APP, [job("image", "b")]);
      expect((yield* Queue.take(test.started)).job.key).toBe("image:a");
      expect((yield* Queue.take(test.started)).job.key).toBe("chat:q");

      yield* Deferred.succeed(image, undefined);
      yield* jobs.enqueue(APP, [job("audio", "a")]);
      expect((yield* Queue.take(test.started)).job.key).toBe("audio:a");
      expect(yield* jobs.progress(APP)).toMatchObject({ total: 3, queued: 1 });

      yield* Deferred.succeed(answer, undefined);
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["image:b"]);
    }),
  );

  it.effect("waits out a provider limit for the whole lane, also across a restart", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const stopped = yield* test.startServer;
      test.behave = ({ job }) =>
        job.kind === "document"
          ? Effect.fail(
              new ArchiveJobFailure({
                outcome: "rate-limited",
                reason: "The limit resets in an hour.",
                retryAfterMs: 3_600_000,
              }),
            )
          : Effect.void;
      yield* stopped.jobs.enqueue(APP, documents(9));
      yield* stopped.jobs.enqueue(APP, [job("audio", "a")]);
      yield* stopped.jobs.drain(APP);
      const until = (yield* Clock.currentTimeMillis) + 3_600_000;
      yield* stopped.stop;
      expect(yield* startedKeys(test)).not.toContain("document:9");

      test.behave = () => Effect.void;
      const { jobs } = yield* test.startServer;
      yield* jobs.recover;
      expect(yield* jobs.progress(APP)).toMatchObject({
        queued: 9,
        done: 1,
        waitingUntil: until,
        waitingReason: "The limit resets in an hour.",
      });
      yield* TestClock.adjust("59 minutes");
      yield* jobs.drain(APP);
      expect(yield* Queue.size(test.started)).toBe(0);

      yield* TestClock.adjust("1 minute");
      expect((yield* Queue.take(test.started)).job).toMatchObject({
        key: "document:1",
        attempts: 0,
      });
      yield* jobs.drain(APP);
      expect(yield* jobs.progress(APP)).toMatchObject({ done: 10, waitingUntil: null });
    }),
  );

  it.effect("hands what the last agent had to leave to a newly chosen one", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs, states } = yield* test.startServer;
      test.behave = ({ job }) => {
        if (job.ref === "running" || job.ref === "unwanted") return Effect.never;
        return Effect.fail(
          new ArchiveJobFailure(
            job.kind === "image"
              ? { outcome: "blocked", reason: "This agent cannot look at pictures." }
              : { outcome: "rate-limited", reason: "No usage left.", retryAfterMs: 3_600_000 },
          ),
        );
      };
      yield* jobs.enqueue(APP, [
        job("image", "a"),
        job("image", "unwanted"),
        job("document", "running"),
        job("document", "a"),
      ]);
      yield* Queue.takeN(test.started, 4);
      yield* jobs.cancelJob(APP, "image:unwanted");

      test.behave = () => Effect.void;
      yield* jobs.agentChanged(APP);
      yield* jobs.drain(APP);
      expect(yield* states).toEqual({
        "image:a": "done",
        "image:unwanted": "cancelled",
        "document:running": "done",
        "document:a": "done",
      });
    }),
  );

  it.effect("gives up after three attempts, and a defect stops only its own job", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs } = yield* test.startServer;
      test.behave = ({ job }) =>
        job.ref === "flaky"
          ? Effect.fail(new ArchiveJobFailure({ outcome: "retry", reason: "No connection." }))
          : job.ref === "broken"
            ? Effect.die(new Error("text of a message"))
            : Effect.void;
      yield* jobs.enqueue(APP, [
        job("image", "flaky"),
        job("image", "broken"),
        job("image", "fine"),
        job("plan", "s"),
      ]);
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["image:flaky", "image:broken", "image:fine"]);

      yield* TestClock.adjust("30 seconds");
      expect((yield* Queue.take(test.started)).job.attempts).toBe(1);
      yield* TestClock.adjust("2 minutes");
      expect((yield* Queue.take(test.started)).job.attempts).toBe(2);
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["plan:s"]);
      const progress = yield* jobs.progress(APP);
      expect(progress).toMatchObject({ failed: 2, done: 2 });
      expect(progress.problems.map(({ reason }) => reason)).toEqual([
        "No connection.",
        "This step stopped because of an internal error. You can retry it.",
      ]);
    }),
  );

  it.effect("pauses, resumes, cancels and retries without touching questions", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs, states } = yield* test.startServer;
      const saved = yield* Queue.unbounded<void>();
      test.behave = ({ job, saveCheckpoint }) =>
        job.kind === "image"
          ? saveCheckpoint("half").pipe(
              Effect.andThen(Queue.offer(saved, undefined)),
              Effect.andThen(Effect.never),
            )
          : Effect.void;
      yield* jobs.enqueue(APP, [job("image", "a"), job("plan", "s")]);
      yield* Queue.take(saved);
      yield* jobs.control(APP, { control: "pause" });
      expect(yield* states).toEqual({ "image:a": "queued", "plan:s": "queued" });
      yield* Queue.clear(test.started);
      yield* jobs.enqueue(APP, [job("chat", "q")]);
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["chat:q"]);
      expect((yield* jobs.progress(APP)).paused).toBe(true);

      yield* jobs.control(APP, { control: "resume" });
      yield* Queue.take(saved);
      expect((yield* Queue.take(test.started)).job).toMatchObject({
        checkpoint: "half",
        attempts: 0,
      });
      yield* jobs.control(APP, { control: "cancel" });
      expect(yield* states).toEqual({
        "image:a": "cancelled",
        "plan:s": "cancelled",
        "chat:q": "done",
      });

      test.behave = () => Effect.void;
      yield* jobs.control(APP, { control: "retry" });
      yield* jobs.drain(APP);
      expect(yield* startedKeys(test)).toEqual(["image:a", "plan:s"]);
      expect(yield* jobs.progress(APP)).toMatchObject({ done: 2, cancelled: 0 });
    }),
  );

  it.effect("repeats a job only when its input changed, also while it runs", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs } = yield* test.startServer;
      const running = yield* Deferred.make<void>();
      test.behave = ({ job, saveCheckpoint }) =>
        job.inputHash === "1"
          ? Deferred.await(running).pipe(Effect.andThen(saveCheckpoint("old")))
          : Effect.void;
      yield* jobs.enqueue(APP, [job("section", "w", { inputHash: "1", snapshotId: "s1" })]);
      yield* Queue.take(test.started);
      yield* jobs.enqueue(APP, [job("section", "w", { inputHash: "2", snapshotId: "s2" })]);
      yield* Deferred.succeed(running, undefined);
      expect((yield* Queue.take(test.started)).job).toMatchObject({
        inputHash: "2",
        snapshotId: "s2",
        checkpoint: null,
      });
      yield* jobs.drain(APP);
      yield* jobs.enqueue(APP, [job("section", "w", { inputHash: "2", snapshotId: "s2" })]);
      yield* jobs.drain(APP);
      expect(yield* Queue.size(test.started)).toBe(0);
    }),
  );

  it.effect("shares the server's limit between apps and passes free places on", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { database, jobs } = yield* test.startServer;
      yield* database.use("other", (sqlite) =>
        sqlite.prepare("INSERT INTO meta VALUES ('settings', ?)").run(JSON.stringify(settings)),
      );
      const first = yield* Deferred.make<void>();
      test.behave = ({ appId, job }) =>
        appId === APP && job.ref === "1" ? Deferred.await(first) : Effect.never;
      yield* jobs.enqueue(APP, documents(9));
      yield* jobs.enqueue("other", documents(3));
      yield* Queue.takeN(test.started, 10);
      expect(yield* jobs.progress(APP)).toMatchObject({ running: 8, queued: 1 });
      expect(yield* jobs.progress("other")).toMatchObject({ running: 2, queued: 1 });

      yield* Deferred.succeed(first, undefined);
      expect(yield* Queue.take(test.started)).toMatchObject({ appId: "other", job: { ref: "3" } });
    }),
  );

  it.effect("starts four pictures for each place, and other work gets its turn among them", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { jobs } = yield* test.startServer;
      const picture = yield* Queue.unbounded<void>();
      test.behave = ({ job }) => (job.kind === "image" ? Queue.take(picture) : Effect.never);
      const pictures = (from: number, count: number) =>
        Array.from({ length: count }, (_, index) => job("image", String(from + index)));
      yield* jobs.enqueue(APP, [...pictures(1, 33), job("document", "d"), ...pictures(34, 10)]);
      yield* Queue.takeN(test.started, 32);
      expect(yield* jobs.progress(APP)).toMatchObject({ running: 32, queued: 12 });

      yield* Queue.offerAll(picture, [undefined, undefined, undefined, undefined, undefined]);
      const next = yield* Queue.takeN(test.started, 2);
      expect(next.map(({ job }) => job.key)).toEqual(["image:33", "document:d"]);
    }),
  );

  it.effect("removes an archive while its jobs run, and nothing brings it back", () =>
    Effect.gen(function* () {
      const test = yield* setup;
      const { database, jobs } = yield* test.startServer;
      yield* database.use("other", (sqlite) =>
        sqlite.prepare("INSERT INTO meta VALUES ('settings', ?)").run(JSON.stringify(settings)),
      );
      const others = yield* Deferred.make<void>();
      const ended = yield* Queue.unbounded<string>();
      test.behave = ({ appId, job }) =>
        appId === "other"
          ? Deferred.await(others)
          : Effect.never.pipe(
              Effect.onInterrupt(() =>
                database
                  .use(appId, (sqlite) => sqlite.prepare("SELECT 1").get())
                  .pipe(Effect.orDie, Effect.andThen(Queue.offer(ended, job.ref))),
              ),
            );
      yield* jobs.enqueue("other", documents(8));
      yield* jobs.enqueue(APP, documents(3));
      yield* Queue.takeN(test.started, 10);
      yield* Effect.all([database.remove(APP), database.remove(APP), jobs.progress(APP)], {
        concurrency: "unbounded",
      });
      expect((yield* Queue.clear(ended)).toSorted()).toEqual(["1", "2"]);

      yield* Deferred.succeed(others, undefined);
      yield* jobs.drain("other");
      expect(yield* Queue.size(test.started)).toBe(0);
      expect(NodeFS.existsSync(database.paths(APP).root)).toBe(false);
      expect(yield* jobs.progress(APP)).toMatchObject({ total: 0 });
    }),
  );
});
