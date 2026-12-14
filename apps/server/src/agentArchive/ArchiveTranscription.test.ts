import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import { makeTranscription, segmentsOf } from "./ArchiveTranscription.ts";

interface Reply {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
}

/** Answers without a promise, so a forked job reaches its next wait before the clock moves. */
const answer = (request: HttpClientRequest.HttpClientRequest, reply: Reply) => {
  const { status = 200, headers = {}, body = {} } = reply;
  return Object.create(
    HttpClientResponse.fromWeb(request, new Response(null, { status, headers })),
    { json: { value: Effect.succeed(body) } },
  ) as HttpClientResponse.HttpClientResponse;
};

const setup = Effect.fnUntraced(function* (
  reply: (request: string, count: number) => Reply | undefined,
) {
  const events: string[] = [];
  const bodies: Uint8Array[] = [];
  const http = HttpClient.make(
    Effect.fnUntraced(function* (request) {
      const { origin, pathname } = new URL(request.url);
      expect(origin).toBe("https://api.eu.assemblyai.com");
      expect(request.headers.authorization).toBe("key");
      const name = `${request.method} ${pathname}`;
      events.push(name);
      const { body } = request;
      if (body._tag === "Stream") {
        bodies.push(...(yield* Stream.runCollect(Stream.orDie(body.stream))));
      }
      if (body._tag === "Uint8Array") bodies.push(body.body);
      const found = reply(name, events.filter((event) => event === name).length);
      return found === undefined
        ? yield* Effect.die(`unexpected request ${name}`)
        : answer(request, found);
    }),
  );
  const { transcribe, remove } = yield* makeTranscription.pipe(
    Effect.provideService(HttpClient.HttpClient, http),
  );
  const run = (file: Effect.Effect<string>, transcriptId?: string) =>
    transcribe({
      apiKey: "key",
      file,
      transcriptId,
      saveTranscriptId: (id) => Effect.sync(() => void events.push(`saved ${id}`)),
    });
  return {
    events,
    bodies,
    start: (file: string) => run(Effect.succeed(file)),
    resume: run(Effect.die("a resumed transcription does not need the file"), "t1"),
    remove: remove("key", "t1"),
  };
});

const POLL = "GET /v2/transcript/t1";
const DELETE = "DELETE /v2/transcript/t1";

it.effect("uploads the recording and saves the paid transcript before the first poll", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const file = yield* fileSystem.makeTempFileScoped();
    yield* fileSystem.writeFileString(file, "recording");
    const { events, bodies, start } = yield* setup((request) => {
      if (request === "POST /v2/upload") return { body: { upload_url: "https://cdn/1" } };
      if (request === "POST /v2/transcript") return { body: { id: "t1", status: "queued" } };
      return {
        body: {
          status: "completed",
          text: "Hallo.",
          language_code: "de",
          audio_duration: 1.5,
          words: [{ text: "Hallo.", start: 100, end: 600 }],
        },
      };
    });
    expect(yield* start(file)).toEqual({
      transcriptId: "t1",
      text: "Hallo.",
      language: "de",
      segments: [{ startMs: 100, endMs: 600, text: "Hallo." }],
      durationMs: 1500,
    });
    expect(events).toEqual(["POST /v2/upload", "POST /v2/transcript", "saved t1", POLL]);
    const [upload, submitted] = bodies.map((body) => new TextDecoder().decode(body));
    expect(upload).toBe("recording");
    expect(JSON.parse(submitted!)).toMatchObject({
      audio_url: "https://cdn/1",
      language_detection: true,
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("goes on with a paid transcript instead of paying again", () =>
  Effect.gen(function* () {
    const { events, resume } = yield* setup((_, count) => ({
      body: count < 3 ? { status: "processing" } : { status: "completed", text: "Done" },
    }));
    const running = yield* Effect.forkChild(resume, { startImmediately: true });
    yield* TestClock.adjust("2 seconds");
    expect(events).toEqual([POLL]);
    yield* TestClock.adjust("1 minute");
    expect(yield* Fiber.join(running)).toMatchObject({ text: "Done" });
    expect(events).toEqual([POLL, POLL, POLL]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each<{ name: string; reply: Reply; expected: object; saved?: boolean }>([
  { name: "a wrong key", reply: { status: 401 }, expected: { outcome: "blocked" } },
  {
    name: "an empty account",
    reply: { status: 400, body: { error: "Your account balance is negative" } },
    expected: { outcome: "rate-limited", retryAfterMs: 3_600_000 },
  },
  {
    name: "too many requests",
    reply: { status: 429, headers: { "retry-after": "7" } },
    expected: { outcome: "rate-limited", retryAfterMs: 7000 },
  },
  { name: "a server error", reply: { status: 503 }, expected: { outcome: "retry" } },
  {
    name: "a transcript it no longer has",
    reply: { status: 400, body: { error: "Transcript not found" } },
    expected: { outcome: "retry" },
    saved: true,
  },
])("settles the job for $name", ({ reply, expected, saved = false }) =>
  Effect.gen(function* () {
    const { events, resume } = yield* setup(() => reply);
    const failure = yield* Effect.flip(resume);
    expect(failure).toMatchObject(expected);
    expect(failure.reason).not.toContain("balance is negative");
    // Only a lost transcript may be forgotten; otherwise the next run would pay twice.
    expect(events.includes("saved null")).toBe(saved);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each([
  {
    status: "error",
    error: "language_detection cannot be performed on files with no spoken audio.",
  },
  { status: "completed", text: "", language_code: "en", words: [] },
])("treats a silent recording as a result ($status)", (body) =>
  Effect.gen(function* () {
    const { resume } = yield* setup(() => ({ body }));
    expect(yield* resume).toMatchObject({ text: "", language: null, segments: [] });
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("deletes a recording it could not transcribe and forgets its id", () =>
  Effect.gen(function* () {
    const { events, resume } = yield* setup((request) =>
      request === POLL ? { body: { status: "error", error: "Transcoding failed." } } : {},
    );
    expect(yield* Effect.flip(resume)).toMatchObject({ outcome: "failed" });
    expect(events).toEqual([POLL, DELETE, "saved null"]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect.each<{ replies: ReadonlyArray<Reply>; outcome?: string }>([
  { replies: [{ status: 500 }, { status: 500 }, {}] },
  { replies: [{ status: 404 }] },
  { replies: [{ status: 500 }, { status: 500 }, { status: 500 }], outcome: "retry" },
])("asks again until the deletion is confirmed ($replies)", ({ replies, outcome }) =>
  Effect.gen(function* () {
    const { events, remove } = yield* setup((_, count) => replies[count - 1]);
    const running = yield* remove.pipe(
      Effect.match({ onFailure: (failure) => failure.outcome, onSuccess: () => undefined }),
      Effect.forkChild({ startImmediately: true }),
    );
    yield* TestClock.adjust("12 seconds");
    expect(yield* Fiber.join(running)).toBe(outcome);
    expect(events).toEqual(replies.map(() => DELETE));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("starts a segment after a sentence, a pause or half a minute", () => {
  const words = [
    { text: "One.", start: 0, end: 400 },
    { text: "Two", start: 500, end: 900 },
    { text: "three", start: 2_200, end: 2_500 },
    { text: "four", start: 2_600, end: 31_000 },
    { text: "five", start: 31_100, end: 33_000 },
  ];
  expect(segmentsOf(words).map(({ text }) => text)).toEqual(["One.", "Two", "three four", "five"]);
});
