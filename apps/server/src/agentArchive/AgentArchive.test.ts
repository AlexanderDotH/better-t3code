// @effect-diagnostics nodeBuiltinImport:off -- the archive keeps media as plain files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  type AgentAppPermission,
  type AgentAppSaveInput,
  type ArchiveCommand,
  type ArchiveQuery,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as HttpRouter from "effect/http/HttpRouter";

import { AgentApps, makeAgentApps } from "../agentApps/AgentApps.ts";
import { AgentAppThreads } from "../agentApps/AgentAppThreads.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { AgentArchive, make } from "./AgentArchive.ts";
import * as AgentArchiveHttp from "./AgentArchiveHttp.ts";
import * as ArchiveAccess from "./ArchiveAccess.ts";
import { ArchiveDatabase, archiveMediaFile, makeArchiveDatabase } from "./ArchiveDatabase.ts";
import { ArchiveExports } from "./ArchiveExports.ts";
import { ArchiveImports } from "./ArchiveImports.ts";
import { ArchiveInsights } from "./ArchiveInsights.ts";
import { ArchiveJobs } from "./ArchiveJobs.ts";
import { ArchiveReads } from "./ArchiveReads.ts";

type Control = Parameters<ArchiveJobs["Service"]["control"]>[1];

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agent-archive-" });
  const signer = yield* PayloadSigner.fromSecret(new Uint8Array(32).fill(7));
  const database = yield* makeArchiveDatabase({ directory });
  const apps = yield* makeAgentApps({ directory }).pipe(
    Effect.provideService(ArchiveDatabase, database),
    Effect.provideService(AssetSigner.AssetSigner, signer),
    Effect.provide(
      Layer.mock(ServerSecretStore.ServerSecretStore)({
        get: () => Effect.succeedSome(new TextEncoder().encode("key")),
        remove: () => Effect.void,
      }),
    ),
  );
  const controls = yield* Queue.unbounded<Control>();
  const enqueued: string[] = [];
  /** Requests to AssemblyAI, which first answers as if it were down. */
  const requests = yield* Queue.unbounded<string>();
  const replies = [503, 503, 503];
  const context = yield* Layer.build(
    Layer.effect(AgentArchive, make).pipe(
      Layer.provide(ArchiveAccess.layer),
      Layer.provide([
        Layer.succeed(AgentApps, apps),
        Layer.succeed(ArchiveDatabase, database),
        Layer.succeed(AssetSigner.AssetSigner, signer),
        Layer.mock(AgentAppThreads)({}),
        Layer.mock(ArchiveImports)({
          recover: Effect.void,
          list: () => Effect.succeed({ current: null, snapshots: [] }),
          confirm: (_, input) => Effect.succeed({ importId: input.importId }),
        }),
        Layer.mock(ArchiveExports)({ current: () => null }),
        Layer.mock(ArchiveReads)({}),
        Layer.mock(ArchiveInsights)({ ask: () => Effect.succeed({ chatId: "chat" }) }),
        Layer.mock(ArchiveJobs)({
          recover: Effect.void,
          control: (_, input) => Queue.offer(controls, input).pipe(Effect.asVoid),
          enqueue: (_, jobs) =>
            Effect.sync(() => void enqueued.push(...jobs.map((job) => job.key))),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Queue.offer(requests, `${request.method} ${new URL(request.url).pathname}`).pipe(
              Effect.as(
                HttpClientResponse.fromWeb(
                  request,
                  new Response("{}", { status: replies.shift() ?? 200 }),
                ),
              ),
            ),
          ),
        ),
        Layer.mock(ProcessRunner.ProcessRunner)({}),
      ]),
    ),
  );
  const archive = Context.get(context, AgentArchive);
  const input = (permissions: ReadonlyArray<AgentAppPermission>): AgentAppSaveInput => ({
    name: "Chats",
    description: "",
    document: "root = Card()",
    hosts: [],
    credentials: [{ name: "ASSEMBLYAI_API_KEY", label: "AssemblyAI" }],
    permissions,
  });
  const app = yield* apps.save(input(["archive"]));
  return {
    app,
    apps,
    archive,
    controls,
    database,
    enqueued,
    requests,
    allow: (...permissions: ReadonlyArray<AgentAppPermission>) =>
      apps.save({ ...input(permissions), id: app.id }),
    query: (query: ArchiveQuery) => archive.query({ id: app.id, query }),
    command: (command: ArchiveCommand) => archive.command({ id: app.id, command }),
    store: (mediaId: string, mimeType: string, bytes: string) =>
      database.use(app.id, (sqlite) => {
        sqlite
          .prepare(
            "INSERT INTO media (id, name, kind, mime_type, size_bytes, created_at) VALUES (?, ?, 'other', ?, ?, '')",
          )
          .run(mediaId, `${mimeType.replace("/", ".")}"`, mimeType, bytes.length);
        const file = archiveMediaFile(database.paths(app.id), mediaId);
        NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
        NodeFS.writeFileSync(file, bytes);
      }),
  };
});

const services = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const settings = { model: "m", language: "en", people: [], instructions: "" };
const VIDEO = "a".repeat(64);
const SVG = "b".repeat(64);
const PDF = "c".repeat(64);
const VOICE = "d".repeat(64);

it.effect("refuses every query and command the app has no permission for", () =>
  Effect.gen(function* () {
    const { allow, command, query } = yield* setup;
    const confirm = { action: "confirm", importId: "i", settings } as const;
    const ask = { action: "ask", question: "When?" } as const;
    const queue = (control: "pause" | "resume" | "retry" | "cancel") =>
      ({ action: "queue", control }) as const;

    expect(yield* query({ view: "imports" })).toEqual({
      view: "imports",
      current: null,
      snapshots: [],
      export: null,
    });
    const detect = { action: "detect-format", importId: "i", settings } as const;
    for (const refused of [detect, confirm, ask, queue("resume"), queue("retry")]) {
      expect(yield* Effect.flip(command(refused))).toMatchObject({
        code: "permission",
        permission: "background",
      });
    }
    // Stopping work needs no more than reading does.
    yield* command(queue("pause"));
    yield* command(queue("cancel"));

    yield* allow("archive", "background");
    expect(yield* command(confirm)).toEqual({ importId: "i" });
    expect(yield* command(ask)).toEqual({ chatId: "chat" });

    yield* allow("background");
    const denied = { code: "permission", permission: "archive" };
    expect(yield* Effect.flip(query({ view: "imports" }))).toMatchObject(denied);
    expect(yield* Effect.flip(command(queue("pause")))).toMatchObject(denied);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("a revoked permission stops the running jobs that need it", () =>
  Effect.gen(function* () {
    const { allow, controls, store } = yield* setup;
    yield* store(VIDEO, "video/mp4", "x");
    yield* allow("archive", "media", "transcription");
    yield* allow("archive", "media");
    expect(yield* Queue.take(controls)).toEqual({ control: "cancel", kind: "audio" });
    expect(yield* Queue.take(controls)).toEqual({ control: "retry", kind: "audio" });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

/** One recording AssemblyAI still works on, and one whose transcript it has not deleted yet. */
const leaveCopies = (sqlite: NodeSqlite.DatabaseSync, state: string) => {
  const job = sqlite.prepare(
    `INSERT INTO jobs (key, kind, lane, stage, ref, input_hash, state, checkpoint, created_at, updated_at)
     VALUES (?, 'audio', 'transcription', 1, ?, '', ?, ?, '', '')`,
  );
  job.run(`audio:${VIDEO}`, VIDEO, state, JSON.stringify({ transcriptId: "open" }));
  job.run(`audio:${VOICE}`, VOICE, state, null);
  sqlite
    .prepare(
      `INSERT INTO transcripts (media_id, text, segments, provider_ref, provider_deleted, updated_at)
       VALUES (?, '', '[]', 'stored', 0, '')`,
    )
    .run(VOICE);
};

it.effect("has AssemblyAI forget the recordings of a cancelled analysis", () =>
  Effect.gen(function* () {
    const { app, command, database, enqueued, store } = yield* setup;
    yield* store(VIDEO, "video/mp4", "x");
    yield* store(VOICE, "audio/ogg", "y");
    yield* database.use(app.id, (sqlite) => leaveCopies(sqlite, "cancelled"));
    yield* command({ action: "queue", control: "cancel" });
    expect(enqueued.toSorted()).toEqual(["forget:open", "forget:stored"]);
    const left = yield* database.use(app.id, (sqlite) =>
      sqlite.prepare("SELECT 1 FROM jobs WHERE checkpoint IS NOT NULL").get(),
    );
    expect(left).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("has AssemblyAI forget an app's recordings after its data is gone", () =>
  Effect.gen(function* () {
    const { app, apps, archive, database, requests, store } = yield* setup;
    yield* store(VIDEO, "video/mp4", "x");
    yield* store(VOICE, "audio/ogg", "y");
    yield* database.use(app.id, (sqlite) => leaveCopies(sqlite, "running"));

    yield* archive.prepareRemoval(app.id);
    yield* apps.clearData(app.id);
    expect(yield* database.exists(app.id)).toBe(false);
    // Its three quick tries fail, so it asks again later.
    yield* TestClock.adjust("1 minute");
    const asked = yield* Queue.clear(requests);
    expect(asked.slice(0, 4)).toEqual(Array(4).fill("DELETE /v2/transcript/open"));
    expect(asked.slice(4)).toEqual(["DELETE /v2/transcript/stored"]);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

const tokenOf = (relativeUrl: string) => relativeUrl.slice("/api/agent-apps/media/".length);

const mediaUrl = (query: Effect.Success<typeof setup>["query"], mediaId: string) =>
  query({ view: "media-url", mediaId }).pipe(
    Effect.map((result) => (result.view === "media-url" ? result.relativeUrl : "")),
  );

it.effect("opens media only with its own unexpired token while the app may keep the archive", () =>
  Effect.gen(function* () {
    const { allow, app, apps, archive, query, store } = yield* setup;
    yield* store(VIDEO, "video/mp4", "0123456789");
    expect(yield* Effect.flip(query({ view: "media-url", mediaId: SVG }))).toMatchObject({
      code: "not-found",
    });
    const token = tokenOf(yield* mediaUrl(query, VIDEO));
    expect(yield* archive.openMedia(token)).toMatchObject({ mimeType: "video/mp4" });

    const [payload, signature] = token.split(".");
    const forged = Buffer.from(
      Buffer.from(payload!, "base64url").toString().replace(VIDEO, SVG),
    ).toString("base64url");
    yield* apps.uploadFile({ id: app.id, name: "a", mimeType: "", dataBase64: "" });
    const download = yield* apps.prepareDownload({ id: app.id, name: "a" });
    const otherToken = download.relativeUrl.split("/").at(-1)!;
    for (const bad of ["", payload!, `${forged}.${signature}`, `${token}.x`, otherToken]) {
      expect(yield* Effect.flip(archive.openMedia(bad))).toMatchObject({ code: "not-found" });
    }

    yield* allow();
    expect(yield* Effect.flip(archive.openMedia(token))).toMatchObject({ permission: "archive" });
    yield* allow("archive");
    yield* TestClock.adjust("10 minutes");
    expect(yield* Effect.flip(archive.openMedia(token))).toMatchObject({ code: "not-found" });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.live("serves ranges of a medium, and never runs one on this origin", () =>
  Effect.gen(function* () {
    const { archive, query, store } = yield* setup;
    yield* store(VIDEO, "video/mp4", "0123456789");
    yield* store(SVG, "image/svg+xml", "<svg/>");
    yield* store(VOICE, "audio/ogg; codecs=opus", "OggS");
    yield* store(PDF, "application/pdf", "%PDF");
    const { handler, dispose } = HttpRouter.toWebHandler(
      AgentArchiveHttp.layerMediaRoute.pipe(
        Layer.provideMerge([
          Layer.succeed(AgentArchive, archive),
          NodeHttpPlatform.layer.pipe(Layer.provideMerge(services)),
        ]),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(() => dispose()));
    const send = (relativeUrl: string, headers?: Record<string, string>) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`https://env.example${relativeUrl}`, headers ? { headers } : {}),
        );
        return {
          status: response.status,
          header: (name: string) => response.headers.get(name),
          body: await response.text(),
        };
      });

    const video = yield* mediaUrl(query, VIDEO);
    const whole = yield* send(video);
    expect([whole.status, whole.body]).toEqual([200, "0123456789"]);
    expect(whole.header("accept-ranges")).toBe("bytes");
    expect(whole.header("content-type")).toBe("video/mp4");
    expect(whole.header("content-disposition")).toMatch(/^inline;/);
    expect(whole.header("cache-control")).toBe("private, no-store");
    expect(whole.header("x-content-type-options")).toBe("nosniff");
    expect(whole.header("content-security-policy")).toBe("default-src 'none'; sandbox");
    const part = yield* send(video, { range: "bytes=4-6" });
    expect([part.status, part.body, part.header("content-range")]).toEqual([
      206,
      "456",
      "bytes 4-6/10",
    ]);
    const tail = yield* send(video, { range: "bytes=8-" });
    expect([tail.status, tail.body]).toEqual([206, "89"]);
    expect((yield* send(video, { range: "bytes=10-" })).status).toBe(416);

    const svg = yield* send(yield* mediaUrl(query, SVG));
    expect(svg.header("content-type")).toBe("application/octet-stream");
    expect(svg.header("content-disposition")).toMatch(/^attachment;/);
    for (const mediaId of [PDF, VOICE]) {
      const shown = yield* send(yield* mediaUrl(query, mediaId));
      expect(shown.header("content-disposition")).toMatch(/^inline;/);
    }

    expect((yield* send(`${video}x`)).status).toBe(404);
  }).pipe(Effect.scoped, Effect.provide(services)),
);
