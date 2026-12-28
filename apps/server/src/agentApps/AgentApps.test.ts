import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AGENT_APP_FILE_MAX_BYTES,
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AGENT_APP_MAX_AGENT_STARTS_PER_HOUR,
  AGENT_APP_RECORD_MAX_CHARS,
  AGENT_APP_RESPONSE_MAX_BYTES,
  AgentAppPrepareUploadInput,
  type AgentAppAgentStatus,
  AgentAppId,
  type AgentAppListRecordsInput,
  type AgentAppReadFileTextResult,
  type AgentAppSaveInput,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpRouter from "effect/http/HttpRouter";

import { ArchiveDatabase, makeArchiveDatabase } from "../agentArchive/ArchiveDatabase.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { AgentAppThreads } from "./AgentAppThreads.ts";
import { AgentApps, makeAgentApps, sanitizeAgentAppFileName, utf8TextChunk } from "./AgentApps.ts";
import * as AgentAppsHttp from "./AgentAppsHttp.ts";
import { writeZip, type ZipEntry } from "../agentArchive/zipWriter.ts";

const memorySecretStore = () => {
  const values = new Map<string, Uint8Array>();
  return {
    values,
    store: ServerSecretStore.ServerSecretStore.of({
      get: (name) => Effect.succeed(Option.fromNullishOr(values.get(name))),
      set: (name, value) => Effect.sync(() => void values.set(name, value)),
      create: (name, value) => Effect.sync(() => void values.set(name, value)),
      getOrCreateRandom: () => Effect.die("unused"),
      remove: (name) => Effect.sync(() => void values.delete(name)),
    }),
  };
};

type Call = { readonly url: string; readonly init: RequestInit };

const setup = (
  respond: (call: Call) => Response = () => new Response("ok"),
  limits?: { readonly fileBytes: number; readonly totalBytes: number; readonly files: number },
) =>
  Effect.gen(function* () {
    const signer = yield* PayloadSigner.fromSecret(new Uint8Array(32).fill(7));
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agent-apps-" });
    const secrets = memorySecretStore();
    const archive = yield* makeArchiveDatabase({ directory });
    const calls: Call[] = [];
    const apps = yield* makeAgentApps({
      directory,
      fetch: async (url, init) => {
        const call = { url, init };
        calls.push(call);
        return respond(call);
      },
      ...(limits === undefined ? {} : { limits }),
    }).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets.store),
      Effect.provideService(AssetSigner.AssetSigner, signer),
      Effect.provideService(ArchiveDatabase, archive),
    );
    const reopen = makeAgentApps({ directory }).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets.store),
      Effect.provideService(AssetSigner.AssetSigner, signer),
      Effect.provideService(ArchiveDatabase, archive),
    );
    return { apps, archive, calls, secrets: secrets.values, directory, reopen };
  });

const appInput = (overrides: Partial<AgentAppSaveInput> = {}): AgentAppSaveInput => ({
  name: "Weather",
  description: "Shows the weather",
  document: "root = Card()",
  hosts: ["example.com"],
  credentials: [{ name: "API_KEY", label: "API key" }],
  ...overrides,
});

const services = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

it.effect("saves, updates and deletes an app, and the list follows every change", () =>
  Effect.gen(function* () {
    const { apps, secrets } = yield* setup();
    const pull = yield* Stream.toPull(apps.changes);
    expect((yield* pull)[0]).toEqual([]);

    const created = yield* apps.save(appInput());
    expect((yield* pull)[0].map((app) => app.id)).toEqual([created.id]);
    expect(yield* apps.get(created.id)).toEqual(created);

    yield* apps.setCredential({ id: created.id, name: "API_KEY", value: "secret-1" });
    const [withCredential] = (yield* pull)[0];
    expect(withCredential?.credentialStatus).toEqual([{ name: "API_KEY", set: true }]);
    expect(withCredential).not.toHaveProperty("document");

    const updated = yield* apps.save(
      appInput({ id: created.id, name: "Weather 2", credentials: [{ name: "OTHER", label: "x" }] }),
    );
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.name).toBe("Weather 2");
    expect(secrets.size).toBe(0);
    expect((yield* pull)[0][0]?.credentialStatus).toEqual([{ name: "OTHER", set: false }]);

    yield* apps.setCredential({ id: created.id, name: "OTHER", value: "v" });
    yield* pull;
    yield* apps.uploadFile({
      id: created.id,
      name: "a.txt",
      mimeType: "text/plain",
      dataBase64: "aGk=",
    });
    expect((yield* pull)[0][0]?.fileCount).toBe(1);
    yield* apps.delete(created.id);
    expect((yield* pull)[0]).toEqual([]);
    expect(secrets.size).toBe(0);
    expect((yield* Effect.flip(apps.get(created.id)))._tag).toBe("AgentAppNotFoundError");
    expect((yield* Effect.flip(apps.get("../etc")))._tag).toBe("AgentAppNotFoundError");
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("credentials: set, clear, undeclared names", () =>
  Effect.gen(function* () {
    const { apps, secrets } = yield* setup();
    const app = yield* apps.save(appInput());
    yield* apps.setCredential({ id: app.id, name: "API_KEY", value: "k" });
    expect(secrets.size).toBe(1);
    yield* apps.clearCredential({ id: app.id, name: "API_KEY" });
    expect(secrets.size).toBe(0);
    const error = yield* Effect.flip(apps.setCredential({ id: app.id, name: "NOPE", value: "k" }));
    expect(error).toMatchObject({ _tag: "AgentAppCredentialMissingError", declared: false });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("keeps permissions when a save omits them, and grants none to apps saved without", () =>
  Effect.gen(function* () {
    const { apps, directory } = yield* setup();
    const fs = yield* FileSystem.FileSystem;
    const created = yield* apps.save(appInput());
    expect(created.permissions).toEqual([]);
    yield* apps.save(appInput({ id: created.id, permissions: ["archive", "media"] }));
    expect((yield* apps.save(appInput({ id: created.id }))).permissions).toEqual([
      "archive",
      "media",
    ]);
    yield* apps.archiveAccess(created.id, "media");
    expect(yield* Effect.flip(apps.archiveAccess(created.id, "transcription"))).toMatchObject({
      code: "permission",
      permission: "transcription",
    });

    const manifestPath = `${directory}/${created.id}/manifest.json`;
    const { permissions: _permissions, ...old } = JSON.parse(
      yield* fs.readFileString(manifestPath),
    ) as Record<string, unknown>;
    yield* fs.writeFileString(manifestPath, JSON.stringify(old));
    expect((yield* apps.get(created.id)).permissions).toEqual([]);
    expect(yield* Effect.flip(apps.archiveAccess(created.id, "archive"))).toMatchObject({
      permission: "archive",
    });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("stops archive work and removes the archive with the data, the app or the grant", () =>
  Effect.gen(function* () {
    const { apps, archive, directory } = yield* setup();
    const fs = yield* FileSystem.FileSystem;
    const app = yield* apps.save(appInput({ permissions: ["archive"] }));
    const work = Effect.gen(function* () {
      yield* archive.use(app.id, (database) =>
        database.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('probe', '1')"),
      );
      return yield* Effect.never.pipe(Effect.forkIn(yield* archive.scope(app.id)));
    });

    const cleared = yield* work;
    expect((yield* apps.dataInfo(app.id)).sizeBytes).toBeGreaterThan(0);
    yield* apps.clearData(app.id);
    expect(Exit.hasInterrupts(yield* Fiber.await(cleared))).toBe(true);
    expect(yield* apps.dataInfo(app.id)).toEqual({ collections: [], sizeBytes: 0 });

    const revoked = yield* work;
    yield* apps.save(appInput({ id: app.id, permissions: [] }));
    expect(Exit.hasInterrupts(yield* Fiber.await(revoked))).toBe(true);
    expect(yield* archive.exists(app.id)).toBe(true);

    const deleted = yield* work;
    yield* apps.delete(app.id);
    expect(Exit.hasInterrupts(yield* Fiber.await(deleted))).toBe(true);
    expect(yield* fs.exists(`${directory}/${app.id}`)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("substitutes credentials server-side and redacts them from what comes back", () =>
  Effect.gen(function* () {
    const { apps, calls } = yield* setup(
      ({ init }) =>
        new Response(`{"echo":"${new Headers(init.headers).get("authorization")}"}`, {
          headers: {
            "content-type": "application/json",
            "x-ratelimit-remaining": "9",
            "set-cookie": "a=b",
            etag: "Bearer secret-1",
          },
        }),
    );
    const app = yield* apps.save(appInput());
    yield* apps.setCredential({ id: app.id, name: "API_KEY", value: "secret-1" });
    const result = yield* apps.request({
      id: app.id,
      method: "POST",
      url: "https://api.example.com/v1?key={{API_KEY}}",
      headers: { authorization: "Bearer {{API_KEY}}" },
      body: { token: "{{API_KEY}}", n: 1 },
    });
    expect(calls[0]?.url).toBe("https://api.example.com/v1?key=secret-1");
    expect(calls[0]?.init.body).toBe('{"token":"secret-1","n":1}');
    expect(result).toEqual({
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-ratelimit-remaining": "9",
        etag: "Bearer [redacted]",
      },
      bodyJson: { echo: "Bearer [redacted]" },
      truncated: false,
    });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("reports missing and undeclared credentials by name", () =>
  Effect.gen(function* () {
    const { apps, calls } = yield* setup();
    const app = yield* apps.save(appInput());
    const missing = yield* Effect.flip(
      apps.request({ id: app.id, method: "GET", url: "https://example.com/{{API_KEY}}" }),
    );
    expect(missing).toMatchObject({ credential: "API_KEY", declared: true });
    const undeclared = yield* Effect.flip(
      apps.request({ id: app.id, method: "GET", url: "https://example.com/{{SECRET}}" }),
    );
    expect(undeclared).toMatchObject({ credential: "SECRET", declared: false });
    expect(calls).toHaveLength(0);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("enforces the host allow-list, including subdomains and every redirect hop", () =>
  Effect.gen(function* () {
    const { apps, calls } = yield* setup(({ url }) => {
      if (url.endsWith("/to-evil")) {
        return new Response(null, { status: 302, headers: { location: "https://evil.com/x" } });
      }
      if (url.endsWith("/to-sub")) {
        return new Response(null, {
          status: 307,
          headers: { location: "https://cdn.example.com/y" },
        });
      }
      return new Response("done");
    });
    const app = yield* apps.save(appInput({ hosts: ["example.com", "localhost"] }));
    yield* apps.setCredential({ id: app.id, name: "API_KEY", value: "secret-1" });
    const host = (url: string) =>
      apps.request({ id: app.id, method: "GET", url }).pipe(
        Effect.as("ok"),
        Effect.catch((error) => Effect.succeed(error._tag)),
      );
    expect(yield* host("https://example.com/a")).toBe("ok");
    expect(yield* host("https://deep.api.example.com/a")).toBe("ok");
    expect(yield* host("https://notexample.com/a")).toBe("AgentAppHostNotAllowedError");
    expect(yield* host("https://example.com.evil.com/a")).toBe("AgentAppHostNotAllowedError");
    expect(yield* host("http://example.com/a")).toBe("AgentAppHostNotAllowedError");
    expect(yield* host("http://localhost:3000/a")).toBe("ok");
    expect(yield* host("http://127.0.0.1/a")).toBe("AgentAppHostNotAllowedError");
    expect(yield* host("https://user:pw@example.com/a")).toBe("AgentAppInvalidError");
    expect(yield* host("https://example.com/to-evil")).toBe("AgentAppHostNotAllowedError");
    expect(calls.some((call) => call.url.includes("evil.com/x"))).toBe(false);

    calls.length = 0;
    yield* apps.request({
      id: app.id,
      method: "GET",
      url: "https://example.com/to-sub",
      headers: { authorization: "Bearer {{API_KEY}}", accept: "text/plain" },
    });
    expect(calls.map((call) => call.url)).toEqual([
      "https://example.com/to-sub",
      "https://cdn.example.com/y",
    ]);
    const hop = new Headers(calls[1]?.init.headers);
    expect(hop.get("authorization")).toBeNull();
    expect(hop.get("accept")).toBe("text/plain");
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("sanitises file names, enforces size limits and reads text", () =>
  Effect.gen(function* () {
    const { apps, calls } = yield* setup();
    for (const bad of ["../x", "a/b", "a\\b", ".hidden", "a\u0000b", "x".repeat(121)]) {
      expect(sanitizeAgentAppFileName(bad)).toBeUndefined();
    }
    expect(sanitizeAgentAppFileName(" notes.md ")).toBe("notes.md");

    const app = yield* apps.save(appInput());
    const upload = (name: string, dataBase64: string, mimeType = "text/plain") =>
      apps.uploadFile({ id: app.id, name, mimeType, dataBase64 });
    expect((yield* Effect.flip(upload("../x", "aGk=")))._tag).toBe("AgentAppInvalidError");
    const tooBig = Buffer.alloc(AGENT_APP_FILE_MAX_BYTES + 1).toString("base64");
    expect((yield* Effect.flip(upload("big.bin", tooBig)))._tag).toBe("AgentAppTooLargeError");

    yield* upload("notes.txt", Buffer.from("hello world").toString("base64"));
    yield* upload(
      "blob.bin",
      Buffer.from([0xff, 0xfe, 0x00]).toString("base64"),
      "application/octet-stream",
    );
    expect((yield* apps.listFiles(app.id)).map((file) => file.name)).toEqual([
      "notes.txt",
      "blob.bin",
    ]);
    expect(yield* apps.readFileText({ id: app.id, name: "notes.txt", maxChars: 5 })).toMatchObject({
      text: "hello",
      truncated: true,
    });
    expect((yield* Effect.flip(apps.readFileText({ id: app.id, name: "blob.bin" })))._tag).toBe(
      "AgentAppInvalidError",
    );

    yield* apps.request({
      id: app.id,
      method: "PUT",
      url: "https://example.com/upload",
      bodyFile: "notes.txt",
    });
    expect(new Headers(calls[0]?.init.headers).get("content-type")).toBe("text/plain");
    const sent = calls[0]?.init.body;
    expect(sent).toBeInstanceOf(ReadableStream);
    expect(yield* Effect.promise(() => new Response(sent).text())).toBe("hello world");

    yield* apps.deleteFile({ id: app.id, name: "notes.txt" });
    expect((yield* apps.listFiles(app.id)).map((file) => file.name)).toEqual(["blob.bin"]);
    expect(AgentAppId.make(app.id)).toBe(app.id);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("caps the response body and returns remote errors as results", () =>
  Effect.gen(function* () {
    const { apps } = yield* setup(({ url }) =>
      url.endsWith("/big")
        ? new Response("x".repeat(AGENT_APP_RESPONSE_MAX_BYTES + 10), {
            headers: { "content-type": "application/json" },
          })
        : new Response("nope", { status: 503 }),
    );
    const app = yield* apps.save(appInput());
    const big = yield* apps.request({ id: app.id, method: "GET", url: "https://example.com/big" });
    expect(big.truncated).toBe(true);
    expect(big.bodyText).toHaveLength(AGENT_APP_RESPONSE_MAX_BYTES);
    const failed = yield* apps.request({ id: app.id, method: "GET", url: "https://example.com/" });
    expect(failed).toMatchObject({ status: 503, bodyText: "nope", truncated: false });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

const MB = 1024 * 1024;

it.effect("transfers ZIP archives larger than the app's file and storage quotas", () =>
  Effect.gen(function* () {
    const { apps } = yield* setup(undefined, { fileBytes: 32, totalBytes: 64, files: 3 });
    const app = yield* apps.save(appInput());
    const upload = (id: AgentAppId, name: string, sizeBytes: number) =>
      apps.prepareUpload(
        AgentAppPrepareUploadInput.make({ id, name, mimeType: "application/zip", sizeBytes }),
      );
    const large = yield* upload(app.id, "backup.zip", 12 * 1024 * MB);
    expect(large.method).toBe("POST");
    const invalid = yield* upload(app.id, "invalid.zip", 100);
    const refused = yield* Effect.flip(
      apps.receiveUpload(tokenOf(invalid), Stream.make(Buffer.alloc(100))),
    );
    expect(refused._tag).toBe("AgentAppInvalidError");
    expect(yield* apps.listFiles(app.id)).toEqual([]);
    const archive = yield* apps.prepareExport({ id: app.id, records: false, files: false });
    const file = yield* collect((yield* apps.openDownload(tokenOf(archive))).body);
    const original = yield* upload(app.id, "backup.ZIP", file.length);
    yield* apps.receiveUpload(tokenOf(original), Stream.make(file));
    const exported = yield* apps.prepareExport({ id: app.id, records: false, files: true });
    const zip = yield* collect((yield* apps.openDownload(tokenOf(exported))).body);
    const copy = yield* apps.save(appInput());
    const prepared = yield* upload(copy.id, "import.zip", zip.length);
    yield* apps.receiveUpload(tokenOf(prepared), Stream.make(zip));
    yield* apps.importContents({ id: copy.id, name: "import.zip" });
    expect(yield* apps.listFiles(copy.id)).toEqual(yield* apps.listFiles(app.id));
    const stored = yield* apps.filePath({ id: copy.id, name: "backup.ZIP" });
    const fs = yield* FileSystem.FileSystem;
    expect(Buffer.from(yield* fs.readFile(stored.path))).toEqual(file);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect(
  "a streamed upload that outgrows its declared size or the app's room leaves nothing",
  () =>
    Effect.gen(function* () {
      const { apps, directory } = yield* setup(undefined, {
        fileBytes: 64,
        totalBytes: 100,
        files: 3,
      });
      const fs = yield* FileSystem.FileSystem;
      const app = yield* apps.save(appInput());
      const upload = (name: string, sizeBytes: number) =>
        apps.prepareUpload({ id: app.id, name, mimeType: "text/plain", sizeBytes });
      const token = (relativeUrl: string) => relativeUrl.split("/").at(-1)!;

      const prepared = yield* upload("a.txt", 10);
      expect(prepared).toMatchObject({ method: "POST", headers: { "content-type": "text/plain" } });
      const overflow = yield* Effect.flip(
        apps.receiveUpload(
          token(prepared.relativeUrl),
          Stream.make(new Uint8Array(6), new Uint8Array(6)),
        ),
      );
      expect(overflow._tag).toBe("AgentAppInvalidError");
      const short = yield* Effect.flip(
        apps.receiveUpload(token(prepared.relativeUrl), Stream.make(new Uint8Array(4))),
      );
      expect(short._tag).toBe("AgentAppInvalidError");
      expect((yield* Effect.flip(upload("big.bin", 65)))._tag).toBe("AgentAppTooLargeError");
      expect(yield* fs.readDirectory(`${directory}/${app.id}/files`)).toEqual([]);
      expect(yield* apps.listFiles(app.id)).toEqual([]);

      // Room is checked again when the upload lands, after another file took it.
      const late = yield* upload("b.txt", 40);
      yield* apps.uploadFile({
        id: app.id,
        name: "fill.bin",
        mimeType: "x/y",
        dataBase64: Buffer.alloc(61).toString("base64"),
      });
      expect(
        (yield* Effect.flip(
          apps.receiveUpload(token(late.relativeUrl), Stream.make(new Uint8Array(40))),
        ))._tag,
      ).toBe("AgentAppTooLargeError");
      expect((yield* fs.readDirectory(`${directory}/${app.id}/files`)).toSorted()).toEqual([
        "fill.bin",
      ]);
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect(
  "streams a large file in and out, and download URLs are bound to their signature, kind and expiry",
  () =>
    Effect.gen(function* () {
      const { apps } = yield* setup();
      const app = yield* apps.save(appInput());
      const chunks = 40;
      const prepared = yield* apps.prepareUpload({
        id: app.id,
        name: "large.bin",
        mimeType: "application/octet-stream",
        sizeBytes: chunks * MB,
      });
      const uploadToken = prepared.relativeUrl.split("/").at(-1)!;
      // Each chunk is made only when the sink pulls it, so the file is never held in memory.
      const body = Stream.range(0, chunks - 1).pipe(
        Stream.map((index) => new Uint8Array(MB).fill(index)),
      );
      const stored = yield* apps.receiveUpload(uploadToken, body);
      expect(stored.sizeBytes).toBe(chunks * MB);
      expect((yield* Effect.flip(apps.receiveUpload(uploadToken.slice(0, -2), body)))._tag).toBe(
        "AgentAppNotFoundError",
      );

      const download = yield* apps.prepareDownload({ id: app.id, name: "large.bin" });
      const downloadToken = download.relativeUrl.split("/").at(-1)!;
      expect(download.relativeUrl.startsWith("/api/agent-apps/download/")).toBe(true);
      const opened = yield* apps.openDownload(downloadToken);
      const checked = yield* opened.body.pipe(
        Stream.runFold(
          () => ({ offset: 0, ok: true }),
          (state, chunk) => ({
            offset: state.offset + chunk.byteLength,
            ok:
              state.ok &&
              chunk[0] === Math.floor(state.offset / MB) &&
              chunk.at(-1) === Math.floor((state.offset + chunk.byteLength - 1) / MB),
          }),
        ),
      );
      expect(checked).toEqual({ offset: chunks * MB, ok: true });

      const [payload, signature] = downloadToken.split(".");
      const forged = `${payload}.${signature!.slice(0, -2)}AA`;
      expect((yield* Effect.flip(apps.openDownload(forged)))._tag).toBe("AgentAppNotFoundError");
      expect((yield* Effect.flip(apps.openDownload(uploadToken)))._tag).toBe(
        "AgentAppNotFoundError",
      );
      yield* TestClock.adjust("11 minutes");
      expect((yield* Effect.flip(apps.openDownload(downloadToken)))._tag).toBe(
        "AgentAppNotFoundError",
      );
      expect(
        (yield* Effect.flip(
          apps.prepareUpload({
            id: app.id,
            name: "x",
            mimeType: "",
            sizeBytes: AGENT_APP_LARGE_FILE_MAX_BYTES + 1,
          }),
        ))._tag,
      ).toBe("AgentAppTooLargeError");
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("reads text in byte ranges without splitting a character", () =>
  Effect.gen(function* () {
    const { apps } = yield* setup();
    const app = yield* apps.save(appInput());
    const original = "aé€😀b".repeat(5);
    yield* apps.uploadFile({
      id: app.id,
      name: "t.txt",
      mimeType: "text/plain",
      dataBase64: Buffer.from(original).toString("base64"),
    });
    let text = "";
    let offset: number | null = 0;
    while (offset !== null) {
      const read: AgentAppReadFileTextResult = yield* apps.readFileText({
        id: app.id,
        name: "t.txt",
        offset,
        maxChars: 2,
      });
      expect(read.text.length).toBeLessThanOrEqual(2);
      text += read.text;
      offset = read.nextOffset ?? null;
    }
    expect(text).toBe(original);
    // Byte 2 is inside "é", so the read starts at "€".
    expect(
      (yield* apps.readFileText({ id: app.id, name: "t.txt", offset: 2, maxChars: 1 })).text,
    ).toBe("€");
    expect(utf8TextChunk(Buffer.from("€"), false, 5, true)).toEqual({
      text: "€",
      consumedBytes: 3,
    });
    expect(utf8TextChunk(Buffer.from("€").subarray(0, 2), false, 5, true)).toEqual({
      text: "",
      consumedBytes: 0,
    });
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("saveAs streams a response into a file within the app's limits", () =>
  Effect.gen(function* () {
    const { apps } = yield* setup(
      ({ url }) =>
        new Response(url.endsWith("/big") ? "x".repeat(200) : "y".repeat(50), {
          headers: { "content-type": "text/csv; charset=utf-8" },
        }),
      { fileBytes: 100, totalBytes: 120, files: 5 },
    );
    const app = yield* apps.save(appInput());
    const saved = yield* apps.request({
      id: app.id,
      method: "GET",
      url: "https://example.com/small",
      saveAs: "data.csv",
      timeoutMs: 120_000,
    });
    expect(saved).toMatchObject({
      status: 200,
      savedFile: { name: "data.csv", sizeBytes: 50, mimeType: "text/csv" },
    });
    expect(saved).not.toHaveProperty("bodyText");
    const tooBig = yield* Effect.flip(
      apps.request({
        id: app.id,
        method: "GET",
        url: "https://example.com/big",
        saveAs: "big.zip",
      }),
    );
    expect(tooBig._tag).toBe("AgentAppTooLargeError");
    expect((yield* apps.listFiles(app.id)).map((file) => file.name)).toEqual(["data.csv"]);
    const slow = yield* Effect.flip(
      apps.request({ id: app.id, method: "GET", url: "https://example.com/", timeoutMs: 120_000 }),
    );
    expect(slow._tag).toBe("AgentAppInvalidError");
  }).pipe(Effect.scoped, Effect.provide(services)),
);

const fakeThreads = (status: AgentAppAgentStatus) => {
  const launched: Array<{ readonly projectId: string; readonly prompt: string }> = [];
  const service = AgentAppThreads.of({
    projectExists: (projectId) => Effect.succeed(projectId === "project-1"),
    threadProjectId: (threadId) =>
      Effect.succeed(threadId === "source-thread" ? ProjectId.make("project-1") : undefined),
    prepare: (input) =>
      Effect.sync(() => {
        launched.push(input);
        return status === "running" ? Effect.never : Effect.succeed("x".repeat(25_000));
      }),
    status: (threadId) =>
      Effect.succeed({ status, title: threadId, updatedAt: "2026-12-11T00:00:00.000Z" }),
  });
  return { launched, service };
};

it.effect("starts agents only with approval, a project and within the limits", () =>
  Effect.gen(function* () {
    const { apps, reopen } = yield* setup();
    const completed = fakeThreads("completed");
    const start = (id: AgentAppId, threads = completed) =>
      apps
        .startAgent({ id, prompt: "Summarise the inbox" })
        .pipe(Effect.provideService(AgentAppThreads, threads.service));
    const code = (id: AgentAppId, threads = completed) =>
      Effect.flip(start(id, threads)).pipe(
        Effect.map((error) => ("code" in error ? error.code : error._tag)),
      );

    const plain = yield* apps.save(appInput());
    expect(yield* code(plain.id)).toBe("agents-not-allowed");
    const homeless = yield* apps.save(appInput({ agents: true }));
    expect(yield* code(homeless.id)).toBe("project-required");
    const gone = yield* apps.save(
      appInput({ agents: true, agentProjectId: ProjectId.make("deleted") }),
    );
    expect(yield* code(gone.id)).toBe("project-required");

    const app = yield* apps.save(
      appInput({ agents: true, sourceThreadId: ThreadId.make("source-thread") }),
    );
    expect((yield* apps.list)[0]?.pinned).toBeFalsy();
    yield* apps.setPreferences({ id: app.id, favorite: true });
    yield* apps.setPreferences({ id: app.id, pinned: true });
    expect(yield* apps.get(app.id)).toMatchObject({
      pinned: true,
      favorite: true,
      updatedAt: app.updatedAt,
    });
    yield* apps.setPreferences({ id: app.id, pinned: false });
    const { threadId } = yield* Effect.scoped(start(app.id));
    expect(threadId).toMatch(/^app-job:/);
    yield* apps.changes.pipe(
      Stream.filter((list) =>
        list.some((item) =>
          item.jobs?.some((job) => job.threadId === threadId && job.status === "completed"),
        ),
      ),
      Stream.runHead,
    );
    expect(completed.launched).toEqual([{ projectId: "project-1", prompt: "Summarise the inbox" }]);
    const status = yield* apps
      .agentStatus({ id: app.id, threadId })
      .pipe(Effect.provideService(AgentAppThreads, completed.service));
    expect(status.status).toBe("completed");
    expect(status.lastAssistantText).toHaveLength(25_000);
    const restored = yield* reopen;
    expect((yield* restored.list).find((item) => item.id === app.id)).toMatchObject({
      favorite: true,
      pinned: false,
      jobs: [{ threadId, status: "completed" }],
    });
    expect(
      yield* restored
        .agentStatus({ id: app.id, threadId })
        .pipe(Effect.provideService(AgentAppThreads, completed.service)),
    ).toEqual(status);
    const foreign = yield* Effect.flip(
      apps
        .agentStatus({ id: app.id, threadId: ThreadId.make("someone-else") })
        .pipe(Effect.provideService(AgentAppThreads, completed.service)),
    );
    expect(foreign).toMatchObject({ _tag: "AgentAppNotFoundError", threadId: "someone-else" });
    const agentModel = { instanceId: ProviderInstanceId.make("claude"), model: "sonnet" };
    yield* apps.setPreferences({ id: app.id, agentModel });
    yield* apps.setPreferences({ id: app.id, favorite: true });
    expect((yield* apps.list).find((item) => item.id === app.id)).toMatchObject({ agentModel });
    expect(yield* apps.save(appInput({ id: app.id }))).toMatchObject({
      agents: true,
      favorite: true,
      agentModel,
    });
    yield* start(app.id);
    expect(completed.launched.at(-1)).toMatchObject({ modelSelection: agentModel });
    yield* apps.setPreferences({ id: app.id, agentModel: null });
    expect(yield* apps.get(app.id)).not.toHaveProperty("agentModel");

    for (let index = 2; index < AGENT_APP_MAX_AGENT_STARTS_PER_HOUR; index += 1)
      yield* start(app.id);
    expect(yield* code(app.id)).toBe("hourly-limit");
    yield* TestClock.adjust("61 minutes");
    yield* start(app.id);

    const busy = yield* apps.save(
      appInput({ agents: true, agentProjectId: ProjectId.make("project-1") }),
    );
    const running = fakeThreads("running");
    for (let index = 0; index < 3; index += 1) yield* start(busy.id, running);
    expect(yield* code(busy.id, running)).toBe("too-many-running");
    const id = (yield* apps.list).find((item) => item.id === busy.id)!.jobs![0]!.threadId;
    expect((yield* Effect.flip(apps.cancelAgent({ id: app.id, threadId: id })))._tag).toBe(
      "AgentAppNotFoundError",
    );
    yield* apps.cancelAgent({ id: busy.id, threadId: id });
    expect((yield* apps.list).find((item) => item.id === busy.id)?.jobs?.[0]?.status).toBe(
      "cancelled",
    );
    yield* start(busy.id, running);
    yield* apps.save(appInput({ id: busy.id, agents: false }));
    expect(
      (yield* apps.list)
        .find((item) => item.id === busy.id)
        ?.jobs?.every((job) => job.status === "cancelled"),
    ).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

// Live: the routes check expiry on the real clock.
it.effect(
  "stores an app's records across restarts and forgets them with clearData or the app",
  () =>
    Effect.gen(function* () {
      const { apps, directory, reopen } = yield* setup();
      const fs = yield* FileSystem.FileSystem;
      const app = yield* apps.save(appInput());
      const other = yield* apps.save(appInput({ name: "Other" }));
      const target = { id: app.id, collection: "notes" };
      expect(yield* apps.listRecords(target)).toEqual([]);
      expect(yield* apps.deleteRecord({ ...target, recordId: "a" })).toEqual({ deleted: false });

      yield* apps.saveRecord({ ...target, recordId: "a", data: { title: "beta", done: false } });
      const created = yield* apps.saveRecord({ ...target, data: { title: "Alpha", book: "Work" } });
      // A partial save keeps the other fields, and the record's own columns stay out of its data.
      const changed = yield* apps.saveRecord({
        ...target,
        recordId: "a",
        data: { done: true, id: "x", createdAt: "x" },
      });
      expect(changed).toMatchObject({ id: "a", data: { title: "beta", done: true } });
      expect(changed.data).not.toHaveProperty("id");

      const reopened = yield* reopen;
      yield* reopened.save(appInput({ id: app.id, name: "Weather 2" }));
      const ids = (input: Partial<AgentAppListRecordsInput>) =>
        reopened
          .listRecords({ ...target, ...input })
          .pipe(Effect.map((records) => records.map((record) => record.id)));
      expect(yield* ids({})).toEqual(["a", created.id]);
      expect(yield* ids({ orderBy: "title" })).toEqual([created.id, "a"]);
      expect(yield* ids({ descending: true, limit: 1, offset: 1 })).toEqual(["a"]);
      expect(yield* ids({ where: { done: true } })).toEqual(["a"]);
      expect(yield* ids({ where: { book: null } })).toEqual(["a"]);
      expect(yield* ids({ where: { id: created.id, book: "Work" } })).toEqual([created.id]);
      expect(yield* reopened.listRecords({ id: other.id, collection: "notes" })).toEqual([]);

      const large = yield* Effect.flip(
        reopened.saveRecord({ ...target, data: { text: "x".repeat(AGENT_APP_RECORD_MAX_CHARS) } }),
      );
      expect(large._tag).toBe("AgentAppTooLargeError");
      expect((yield* reopened.dataInfo(app.id)).collections).toEqual([{ name: "notes", count: 2 }]);
      expect((yield* fs.stat(`${directory}/${app.id}/data.sqlite`)).mode & 0o077).toBe(0);

      yield* reopened.clearData(app.id);
      expect(yield* reopened.dataInfo(app.id)).toEqual({ collections: [], sizeBytes: 0 });
      yield* reopened.saveRecord({ ...target, data: {} });
      yield* reopened.delete(app.id);
      expect((yield* Effect.flip(reopened.listRecords(target)))._tag).toBe("AgentAppNotFoundError");
      expect((yield* Effect.flip(reopened.saveRecord({ ...target, data: {} })))._tag).toBe(
        "AgentAppNotFoundError",
      );
    }).pipe(Effect.scoped, Effect.provide(services)),
);

const tokenOf = ({ relativeUrl }: { readonly relativeUrl: string }) =>
  relativeUrl.split("/").at(-1)!;

const collect = <E>(body: Stream.Stream<Uint8Array, E>) =>
  Stream.runCollect(body).pipe(Effect.map((chunks) => Buffer.concat([...chunks])));

const attach = (apps: AgentApps["Service"], id: AgentAppId, name: string, bytes: Uint8Array) =>
  apps.uploadFile({
    id,
    name,
    mimeType: "application/zip",
    dataBase64: Buffer.from(bytes).toString("base64"),
  });

it.effect(
  "exports an app with its records and files, and another environment takes them over",
  () =>
    Effect.gen(function* () {
      const { apps } = yield* setup();
      const app = yield* apps.save(appInput({ name: "My / notes" }));
      yield* apps.setCredential({ id: app.id, name: "API_KEY", value: "secret-value-1" });
      // More than one batch of records, so the batches must join without a gap.
      const text = "ä".repeat(100_000);
      for (const recordId of ["c", "a", "b", "d", "e"]) {
        yield* apps.saveRecord({ id: app.id, collection: "notes", recordId, data: { text } });
        yield* TestClock.adjust("1 minute");
      }
      yield* apps.saveRecord({
        id: app.id,
        collection: "notes",
        recordId: "a",
        data: { done: true, line: 'two\n"lines"' },
      });
      yield* apps.uploadFile({
        id: app.id,
        name: "täglich.csv",
        mimeType: "text/csv",
        dataBase64: Buffer.from("a,b\n".repeat(50_000)).toString("base64"),
      });

      const prepared = yield* apps.prepareExport({ id: app.id, records: true, files: true });
      expect(prepared.fileName).toBe("My notes 1970-01-01.zip");
      const opened = yield* apps.openDownload(tokenOf(prepared));
      expect(opened).toMatchObject({ name: prepared.fileName, sizeBytes: null });
      const zip = yield* collect(opened.body);
      expect(zip.includes("secret-value-1")).toBe(false);

      const other = (yield* setup()).apps;
      const copy = yield* other.save(appInput());
      yield* attach(other, copy.id, "import.zip", zip);
      yield* other.importContents({ id: copy.id, name: "import.zip" });

      const records = (from: AgentApps["Service"], id: AgentAppId) =>
        from.listRecords({ id, collection: "notes" });
      expect(yield* records(other, copy.id)).toEqual(yield* records(apps, app.id));
      expect(yield* other.listFiles(copy.id)).toEqual(yield* apps.listFiles(app.id));
      const { path } = yield* other.filePath({ id: copy.id, name: "täglich.csv" });
      const fs = yield* FileSystem.FileSystem;
      expect(yield* fs.readFileString(path)).toBe("a,b\n".repeat(50_000));

      // The copy has something of its own now, so another import would mix the two.
      yield* attach(other, copy.id, "import.zip", zip);
      const refused = yield* Effect.flip(other.importContents({ id: copy.id, name: "import.zip" }));
      expect(refused.message).toBe("Only a new app can take over what another one stored.");

      const alone = yield* apps.prepareExport({ id: app.id, records: false, files: false });
      const onlyApp = yield* collect((yield* apps.openDownload(tokenOf(alone))).body);
      expect(onlyApp.length).toBeLessThan(2_000);
      expect(onlyApp.includes('"contents":{"archive":false,"records":0,"files":0}')).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("refuses a damaged or foreign export and leaves the app without anything of it", () =>
  Effect.gen(function* () {
    const { apps, directory } = yield* setup();
    const fs = yield* FileSystem.FileSystem;
    const app = yield* apps.save(appInput());
    const entry = (name: string, content: string): ZipEntry => ({
      name,
      content: Buffer.from(content),
    });
    const about = entry("t3-app.json", "{}");
    const listing = (name: string) =>
      entry(
        "files.json",
        JSON.stringify([{ name, sizeBytes: 1, mimeType: "text/plain", uploadedAt: "" }]),
      );
    const packedAt = DateTime.toDate(yield* DateTime.now);
    const record = { collection: "notes", id: "a", createdAt: "", updatedAt: "", data: {} };
    const good = JSON.stringify(record);
    const refused: ReadonlyArray<ReadonlyArray<ZipEntry>> = [
      [entry("_chat.txt", "hello")],
      [about, entry("files/a.txt", "x")],
      [about, listing(".hidden"), entry("files/.hidden", "x")],
      [about, listing("a/b"), entry("files/a/b", "x")],
      [about, entry("records.jsonl", `${good}\nnot json\n`)],
      [about, entry("records.jsonl", `${good}\n${good}\n`)],
      [about, entry("records.jsonl", JSON.stringify({ ...record, collection: "x'; --" }))],
    ];
    for (const entries of refused) {
      const chunks = yield* Effect.promise(() => Array.fromAsync(writeZip(entries, packedAt)));
      yield* attach(apps, app.id, "import.zip", Buffer.concat(chunks));
      const error = yield* Effect.flip(apps.importContents({ id: app.id, name: "import.zip" }));
      expect(error.message).toContain("damaged or incomplete");
    }
    expect((yield* apps.listFiles(app.id)).map((file) => file.name)).toEqual(["import.zip"]);
    expect((yield* apps.dataInfo(app.id)).collections).toEqual([]);
    expect((yield* fs.readDirectory(`${directory}/${app.id}`)).toSorted()).toEqual([
      "files",
      "files.json",
      "manifest.json",
    ]);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.live("the HTTP routes upload and download with a signed URL and refuse anything else", () =>
  Effect.gen(function* () {
    const { apps } = yield* setup();
    const app = yield* apps.save(appInput());
    const routes = Layer.mergeAll(
      AgentAppsHttp.layerUploadRoute,
      AgentAppsHttp.layerDownloadRoute,
    ).pipe(Layer.provideMerge([Layer.succeed(AgentApps, apps), NodeServices.layer]));
    const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(() => dispose()));
    const send = (relativeUrl: string, init?: RequestInit) =>
      Effect.promise(() => handler(new Request(`https://env.example${relativeUrl}`, init)));

    const upload = yield* apps.prepareUpload({
      id: app.id,
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
    });
    expect((yield* send(upload.relativeUrl, { method: "POST", body: "hello!" })).status).toBe(400);
    expect((yield* send(upload.relativeUrl, { method: "POST", body: "hello" })).status).toBe(201);
    expect((yield* send(`${upload.relativeUrl}x`, { method: "POST", body: "hello" })).status).toBe(
      404,
    );

    const download = yield* apps.prepareDownload({ id: app.id, name: "notes.txt" });
    const response = yield* send(download.relativeUrl);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      "attachment; filename*=UTF-8''notes.txt",
    );
    expect(yield* Effect.promise(() => response.text())).toBe("hello");
    expect((yield* send(`${download.relativeUrl}x`)).status).toBe(404);

    const exported = yield* send(
      (yield* apps.prepareExport({ id: app.id, records: true, files: true })).relativeUrl,
    );
    expect(exported.headers.get("content-type")).toBe("application/zip");
    expect(exported.headers.get("content-disposition")).toMatch(/Weather%20[\d-]+\.zip$/);
    expect(
      Buffer.from(yield* Effect.promise(() => exported.arrayBuffer())).includes("files/notes.txt"),
    ).toBe(true);
    expect((yield* send(upload.relativeUrl.replace("upload", "download"))).status).toBe(404);
  }).pipe(Effect.scoped, Effect.provide(services)),
);
