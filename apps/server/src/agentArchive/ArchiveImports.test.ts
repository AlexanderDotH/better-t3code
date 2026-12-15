// @effect-diagnostics nodeBuiltinImport:off - Fixtures are real archives on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { AgentAppId, type AgentAppManifest, type ArchiveSettings } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ArchiveAccess } from "./ArchiveAccess.ts";
import {
  archiveMediaFile,
  ArchiveDatabase,
  indexSearch,
  makeArchiveDatabase,
} from "./ArchiveDatabase.ts";
import { makeArchiveExports } from "./ArchiveExports.ts";
import { makeArchiveImports } from "./ArchiveImports.ts";
import { type ArchiveJobRequest, ArchiveJobs } from "./ArchiveJobs.ts";
import { ArchiveModel } from "./ArchiveModel.ts";
import { storeFindings } from "./archiveReading.ts";
import { chatZip } from "./testUtils/chatZip.ts";

const APP = "chat-app";
const LRM = "‎";
const PEOPLE = [
  { key: "mara", name: "Mara", match: ["mara"] },
  { key: "timo", name: "Timo", match: ["muster"] },
];
const SETTINGS: ArchiveSettings = {
  model: "test-model",
  language: "de",
  people: PEOPLE,
  instructions: "",
};

const MANIFEST: AgentAppManifest = {
  id: AgentAppId.make(APP),
  name: "Chats: Mara/Timo",
  description: "",
  document: "root = Card()",
  hosts: [],
  credentials: [],
  permissions: ["archive"],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const temporaryDirectory = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-archive-"))),
  (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
);

/** One server run on `root`; a second one on the same directory stands for the next start. */
const serve = (
  root: string,
  overrides: {
    readonly database?: (database: ArchiveDatabase["Service"]) => ArchiveDatabase["Service"];
    readonly enqueue?: ArchiveJobs["Service"]["enqueue"];
    readonly answer?: unknown;
  } = {},
) =>
  Effect.gen(function* () {
    const uploads = NodePath.join(root, "uploads");
    NodeFS.mkdirSync(uploads, { recursive: true });
    const real = yield* makeArchiveDatabase({ directory: NodePath.join(root, "apps") });
    const database = overrides.database?.(real) ?? real;
    const enqueued: ArchiveJobRequest[] = [];
    const prompts: string[] = [];
    const unused = () => Effect.die("unused");
    const { imports, exports } = yield* Effect.all({
      imports: makeArchiveImports,
      exports: makeArchiveExports,
    }).pipe(
      Effect.provideService(ArchiveDatabase, database),
      Effect.provideService(ArchiveAccess, {
        app: () => Effect.succeed(MANIFEST),
        storeFile: (_, { name, body }) =>
          Stream.runCollect(body).pipe(
            Effect.map((chunks) =>
              NodeFS.writeFileSync(NodePath.join(uploads, name), Buffer.concat([...chunks])),
            ),
            Effect.orDie,
          ),
        require: () => Effect.void,
        projectId: unused,
        withAgent: (_, settings) => Effect.succeed(settings),
        credential: unused,
        uploadedFile: (_, name) =>
          Effect.succeed({ path: NodePath.join(uploads, name), sizeBytes: 1 }),
        removeUploadedFile: (_, name) =>
          Effect.sync(() => NodeFS.rmSync(NodePath.join(uploads, name), { force: true })),
      }),
      Effect.provideService(ArchiveJobs, {
        enqueue: overrides.enqueue ?? ((_, jobs) => Effect.sync(() => void enqueued.push(...jobs))),
        cancelJob: () => Effect.void,
        agentChanged: () => Effect.void,
        progress: unused,
        control: unused,
        recover: Effect.void,
        drain: () => Effect.void,
      }),
      Effect.provideService(ArchiveModel, {
        text: unused,
        json: ({ prompt, schema }) => {
          prompts.push(prompt);
          return Schema.decodeUnknownEffect(schema)(overrides.answer).pipe(Effect.orDie);
        },
      }),
      Effect.provide(NodeCrypto.layer),
    );
    const upload = (name: string, archive: Uint8Array) =>
      Effect.sync(() => NodeFS.writeFileSync(NodePath.join(uploads, name), archive));
    const current = imports.list(APP).pipe(Effect.map((list) => list.current));
    const review = (name: string, archive: Uint8Array) =>
      Effect.gen(function* () {
        yield* upload(name, archive);
        const { importId } = yield* imports.preview(APP, { file: name, people: PEOPLE });
        yield* imports.settled(APP);
        return { importId, preview: (yield* current)?.preview };
      });
    const store = (name: string, archive: Uint8Array) =>
      Effect.gen(function* () {
        const { importId, preview } = yield* review(name, archive);
        enqueued.length = 0;
        yield* imports.confirm(APP, { importId, settings: SETTINGS });
        yield* imports.settled(APP);
        const { current: left, snapshots } = yield* imports.list(APP);
        expect(left).toBeNull();
        return { preview, snapshot: snapshots[0]!, jobs: enqueued.map((job) => job.key) };
      });
    const count = (table: "messages" | "media" | "snapshots" | "search" | "issues" | "readings") =>
      real.use(APP, (sqlite) => sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n);
    const exported = (options: { readonly chats: boolean }) =>
      Effect.gen(function* () {
        yield* exports.start(APP, options);
        yield* exports.settled(APP);
        const { fileName, ...state } = exports.current(APP)!;
        expect(state).toEqual({ status: "completed", percent: 100, error: null });
        return NodeFS.readFileSync(NodePath.join(uploads, fileName));
      });
    return {
      imports,
      exports,
      exported,
      enqueued,
      database: real,
      upload,
      uploads: () => NodeFS.readdirSync(uploads),
      staged: () => NodeFS.readdirSync(real.paths(APP).staging),
      current,
      review,
      store,
      count,
      prompts,
    };
  });

const CHAT = [
  "02.01.26, 09:05 - Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.",
  "02.01.26, 09:06 - Mara Beispiel: ok",
  "02.01.26, 09:06 - Mara Beispiel: ok",
  "02.01.26, 09:06 - Mara Beispiel: ok",
  `02.01.26, 09:07 - Timo Muster: ${LRM}IMG-0001.jpg (Datei angehängt)`,
  `02.01.26, 09:08 - Timo Muster: ${LRM}Ausflüge 🏔️.pdf (Datei angehängt)`,
  "und der Plan dazu",
];
const FILES = [
  { name: "IMG-0001.jpg", contents: "photo" },
  { name: `${LRM}Ausflüge 🏔️.pdf`, contents: "plan" },
];
const CHAT_NAME = "WhatsApp-Chat mit Timo.txt";
const android = (lines: ReadonlyArray<string>, files = FILES) =>
  chatZip([{ name: CHAT_NAME, contents: lines.join("\n"), deflate: true }, ...files]);

const IOS = chatZip([
  {
    name: "_chat.txt",
    contents: [
      `[02.01.26, 09:05:01] Timo Muster: ${LRM}Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.`,
      "[02.01.26, 09:06:02] Mara: ok",
      "[02.01.26, 09:06:03] Mara: ok",
      "[02.01.26, 09:06:59] Mara: ok",
      `[02.01.26, 09:07:10] Timo Muster: ${LRM}<Anhang: 00000004-PHOTO-2026-01-02-09-07-10.jpg>`,
      `[02.01.26, 09:08:11] Timo Muster: und der Plan dazu ${LRM}<Anhang: 00000005-Ausflüge 🏔️.pdf>`,
    ].join("\r\n"),
  },
  { name: "00000004-PHOTO-2026-01-02-09-07-10.jpg", contents: "photo" },
  { name: "00000005-Ausflüge 🏔️.pdf", contents: "plan" },
]);

it.effect("stores an export once, and of a later one only what is new", () =>
  Effect.gen(function* () {
    const server = yield* serve(yield* temporaryDirectory);
    const first = yield* server.store("first.zip", android(CHAT));
    expect(first.preview).toMatchObject({
      platform: "android",
      entries: 6,
      systemEntries: 1,
      senders: [
        { sender: "Mara Beispiel", count: 3, person: "mara" },
        { sender: "Timo Muster", count: 2, person: "timo" },
      ],
      references: 2,
      referencesResolved: 2,
      newEntries: 6,
      newMedia: 2,
      external: { images: 1, documents: 1, transcription: 0 },
    });
    expect(first.snapshot).toMatchObject({ number: 1, entries: 6, mediaCount: 2, added: 6 });
    expect(first.jobs).toHaveLength(3);
    expect(server.uploads()).toEqual([]);
    expect(server.staged()).toEqual([]);

    const unchanged = { entries: 6, added: 0, unchanged: 6, missing: 0 };
    const again = yield* server.store("again.zip", android(CHAT));
    expect(again.preview).toMatchObject({ newEntries: 0, knownEntries: 6, newMedia: 0 });
    expect(again.snapshot).toMatchObject(unchanged);
    const otherPhone = yield* server.store("ios.zip", IOS);
    expect(otherPhone.preview).toMatchObject({ platform: "ios", newEntries: 0, knownMedia: 2 });
    expect(otherPhone.snapshot).toMatchObject(unchanged);
    expect([yield* server.count("messages"), yield* server.count("media")]).toEqual([6, 2]);

    const longer = yield* server.store(
      "longer.zip",
      android(
        [...CHAT.slice(2), "02.01.26, 09:09 - Mara Beispiel: bis dann"],
        [...FILES, { name: "PTT-0002.opus", contents: "voice" }],
      ),
    );
    // The first line is gone, and so is one of three identical messages.
    expect(longer.snapshot).toMatchObject({ entries: 5, added: 1, unchanged: 4, missing: 2 });
    const { counts, items } = yield* server.imports.compare(APP, {
      from: otherPhone.snapshot.snapshotId,
      to: longer.snapshot.snapshotId,
    });
    expect(counts).toEqual({ added: 1, unchanged: 4, missing: 2 });
    expect(items.map(({ change, message }) => [change, message.text])).toEqual([
      ["missing", "Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt."],
      ["unchanged", "ok"],
      ["unchanged", "ok"],
      ["missing", "ok"],
      ["unchanged", ""],
      ["unchanged", "und der Plan dazu"],
      ["added", "bis dann"],
    ]);
  }).pipe(Effect.scoped),
);

it.effect(
  "deletes a snapshot with everything no other one uses, and never reuses a message id",
  () =>
    Effect.gen(function* () {
      const server = yield* serve(yield* temporaryDirectory);
      const { snapshot: short } = yield* server.store(
        "a.zip",
        android(CHAT.slice(0, 5), [FILES[0]!]),
      );
      const { snapshot: long } = yield* server.store("b.zip", android(CHAT));
      const planId = (yield* server.database.use(APP, (sqlite) =>
        sqlite.prepare("SELECT id FROM media WHERE kind = 'document'").get(),
      ))!.id as string;
      const planFile = archiveMediaFile(server.database.paths(APP), planId);
      expect(NodeFS.readFileSync(planFile, "utf8")).toBe("plan");

      yield* server.database.use(APP, (sqlite) =>
        sqlite
          .prepare(
            `INSERT INTO transcripts (media_id, text, segments, provider_ref, provider_deleted, updated_at)
             VALUES (?, '', '[]', 't1', 0, '')`,
          )
          .run(planId),
      );
      yield* server.database.use(APP, (sqlite) => {
        const findings = { notes: [{ text: "They plan.", ids: [6] }], passages: [] };
        const { snapshotId } = long;
        storeFindings(sqlite, { task: "topics", snapshotId, key: "part", findings });
      });
      expect(yield* server.count("readings")).toBe(1);
      server.enqueued.length = 0;
      yield* server.imports.deleteSnapshot(APP, long.snapshotId);
      expect(server.enqueued.map((job) => job.key)).toEqual(["forget:t1"]);
      expect(NodeFS.existsSync(planFile)).toBe(false);
      expect([
        yield* server.count("messages"),
        yield* server.count("media"),
        yield* server.count("search"),
        yield* server.count("readings"),
      ]).toEqual([5, 1, 4, 0]);

      yield* server.store("c.zip", android(CHAT));
      const ids = yield* server.database.use(APP, (sqlite) =>
        sqlite.prepare("SELECT max(id) AS last, COUNT(*) AS n FROM messages").get(),
      );
      expect(ids).toEqual({ last: 7, n: 6 });

      yield* server.imports.deleteSnapshot(APP, short.snapshotId);
      expect((yield* server.imports.list(APP)).snapshots).toMatchObject([
        { number: 2, added: 6, unchanged: 0, missing: 0 },
      ]);
    }).pipe(Effect.scoped),
);

it.effect("keeps what it cannot match as issues with their text", () =>
  Effect.gen(function* () {
    const server = yield* serve(yield* temporaryDirectory);
    const { preview } = yield* server.store(
      "a.zip",
      android(
        [
          "Kopfzeile",
          "02.01.26, 09:06 - Mara Beispiel: weg.jpg (Datei angehängt)",
          "02.01.26, 09:07 - Mara Beispiel: doppelt.jpg (Datei angehängt)",
        ],
        [
          { name: "a/doppelt.jpg", contents: "one" },
          { name: "b/doppelt.jpg", contents: "two" },
          { name: "niemand.pdf", contents: "three" },
        ],
      ),
    );
    expect(preview).toMatchObject({
      references: 2,
      referencesResolved: 0,
      missingFileCount: 2,
      unparsedLines: 1,
    });
    const issues = yield* server.database.use(APP, (sqlite) =>
      sqlite.prepare("SELECT kind, raw, message_id IS NULL AS loose FROM issues ORDER BY id").all(),
    );
    expect(issues).toEqual([
      {
        kind: "missing-file",
        raw: "02.01.26, 09:06 - Mara Beispiel: weg.jpg (Datei angehängt)",
        loose: 0,
      },
      {
        kind: "ambiguous-file",
        raw: "02.01.26, 09:07 - Mara Beispiel: doppelt.jpg (Datei angehängt)",
        loose: 0,
      },
      { kind: "unparsed-line", raw: "Kopfzeile", loose: 1 },
      { kind: "unreferenced-file", raw: "niemand.pdf", loose: 1 },
    ]);
    expect(yield* server.count("media")).toBe(3);
  }).pipe(Effect.scoped),
);

it.effect("keeps a review over a restart, counts again for another person, and cancels it", () =>
  Effect.gen(function* () {
    const root = yield* temporaryDirectory;
    const earlier = yield* serve(root);
    yield* earlier.store("a.zip", android(CHAT));
    const { importId } = yield* earlier.review("b.zip", android(CHAT));
    const server = yield* serve(root);
    yield* server.imports.recover;
    yield* server.imports.assign(APP, { importId, sender: "Mara Beispiel", person: null });
    expect((yield* server.current)?.preview).toMatchObject({ newEntries: 3, knownEntries: 3 });

    const busy = yield* Effect.flip(server.imports.preview(APP, { file: "b.zip", people: PEOPLE }));
    expect(busy.code).toBe("busy");

    yield* server.imports.cancel(APP, importId);
    expect(yield* server.current).toBeNull();
    expect([...server.uploads(), ...server.staged()]).toEqual([]);
    const late = yield* Effect.flip(server.imports.confirm(APP, { importId, settings: SETTINGS }));
    expect(late.code).toBe("invalid");
    expect(yield* server.count("messages")).toBe(6);
  }).pipe(Effect.scoped),
);

it.effect("says why a damaged upload failed and leaves nothing of it in the archive", () =>
  Effect.gen(function* () {
    const server = yield* serve(yield* temporaryDirectory);
    yield* server.review("cut.zip", android(CHAT).subarray(0, 200));
    expect(yield* server.current).toMatchObject({
      status: "failed",
      error: expect.stringContaining("not a complete ZIP file"),
    });
    yield* server.review("other.zip", chatZip([{ name: "photo.jpg", contents: "x" }]));
    expect(yield* server.current).toMatchObject({
      status: "failed",
      error: expect.stringContaining("holds no chat"),
    });
    expect(server.staged()).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("asks the model for an unknown format without showing it a word", () =>
  Effect.gen(function* () {
    const server = yield* serve(yield* temporaryDirectory, {
      answer: { template: "{year}|{month}|{day} {hour}.{minute} > {sender} = {text}" },
    });
    const { importId, preview } = yield* server.review(
      "a.zip",
      android(
        ["2026|01|02 09.05 > Mara Beispiel = geheim", "2026|01|02 09.06 > Timo Muster = ja"],
        [],
      ),
    );
    expect(preview).toMatchObject({ platform: "unknown", entries: 0, unparsedLines: 2 });
    yield* server.imports.detectFormat(APP, { importId, settings: SETTINGS });
    yield* server.imports.settled(APP);
    expect(yield* server.current).toMatchObject({
      status: "review",
      error: null,
      preview: { entries: 2, unparsedLines: 0, senders: [{ person: "mara" }, { person: "timo" }] },
    });
    expect(server.prompts.join("\n")).toContain("9999|99|99 99.99 > xxxx xxxxxxxx = xxxxxx");
    expect(server.prompts.join("\n")).not.toMatch(/Mara|Beispiel|geheim/);
  }).pipe(Effect.scoped),
);

it.effect.each(["crash", "cancel"])(
  "drops a half-stored import after a %s, not the one before",
  (end) =>
    Effect.gen(function* () {
      const root = yield* temporaryDirectory;
      const stalled = yield* Deferred.make<void>();
      let stall = false;
      const crashing = yield* serve(root, {
        database: (database) => ({
          ...database,
          transaction: (appId, run) =>
            database
              .use(
                appId,
                (sqlite) =>
                  stall &&
                  sqlite
                    .prepare(
                      "SELECT 1 FROM snapshot_messages JOIN snapshots ON id = snapshot_id WHERE status = 'importing'",
                    )
                    .get() !== undefined,
              )
              .pipe(
                Effect.flatMap((stop) =>
                  stop
                    ? Deferred.succeed(stalled, undefined).pipe(Effect.andThen(Effect.never))
                    : database.transaction(appId, run),
                ),
              ),
        }),
      });
      yield* crashing.store("a.zip", android(CHAT.slice(0, 5), [FILES[0]!]));
      const { importId } = yield* crashing.review("b.zip", android(CHAT));
      stall = true;
      yield* crashing.imports.confirm(APP, { importId, settings: SETTINGS });
      yield* Deferred.await(stalled);
      expect(yield* crashing.count("messages")).toBe(6);

      const next = end === "crash" ? yield* serve(root) : crashing;
      if (end === "crash") {
        yield* next.imports.recover;
        expect(yield* next.current).toMatchObject({ importId, status: "failed" });
      } else {
        stall = false;
        yield* next.imports.cancel(APP, importId);
        expect(yield* next.current).toBeNull();
      }
      expect((yield* next.imports.list(APP)).snapshots).toMatchObject([{ number: 1, entries: 5 }]);
      expect([
        yield* next.count("messages"),
        yield* next.count("media"),
        yield* next.count("snapshots"),
      ]).toEqual([5, 1, 1]);
      expect(next.staged()).toEqual([]);
      const retry = yield* next.store("b.zip", android(CHAT));
      expect(retry.snapshot).toMatchObject({ entries: 6, added: 1, unchanged: 5 });
    }).pipe(Effect.scoped),
);

it.effect("queues the analysis after a crash between storing and queueing", () =>
  Effect.gen(function* () {
    const root = yield* temporaryDirectory;
    const stalled = yield* Deferred.make<void>();
    const crashing = yield* serve(root, {
      enqueue: () => Deferred.succeed(stalled, undefined).pipe(Effect.andThen(Effect.never)),
    });
    const { importId } = yield* crashing.review("a.zip", android(CHAT));
    yield* crashing.imports.confirm(APP, { importId, settings: SETTINGS });
    yield* Deferred.await(stalled);

    const enqueued: string[] = [];
    const next = yield* serve(root, {
      enqueue: (_, jobs) => Effect.sync(() => void enqueued.push(...jobs.map((job) => job.kind))),
    });
    yield* next.imports.recover;
    expect(enqueued).toEqual(["image", "document", "plan"]);
    expect([...next.uploads(), ...next.staged()]).toEqual([]);
  }).pipe(Effect.scoped),
);

/** Every row an exported archive carries over, by table. */
const contentsOf = (server: Effect.Success<ReturnType<typeof serve>>) =>
  server.database.use(APP, (sqlite) =>
    Object.fromEntries(
      [
        "people ORDER BY key",
        "senders ORDER BY sender",
        "snapshots ORDER BY number",
        "media ORDER BY id",
        "messages ORDER BY id",
        "snapshot_messages ORDER BY snapshot_id, position",
        "issues ORDER BY id",
        "media_analysis ORDER BY media_id",
        "pictures ORDER BY media_id",
        "sections ORDER BY id",
        "reports ORDER BY id",
        "chats ORDER BY id",
        "chat_messages ORDER BY id",
        "meta WHERE key <> 'schema_version' ORDER BY key",
        "(SELECT source, ref, body FROM search_docs d JOIN search s ON s.rowid = d.id) ORDER BY source, ref",
      ].map((table) => [table, sqlite.prepare(`SELECT * FROM ${table}`).all()]),
    ),
  );

const withResults = Effect.fnUntraced(function* (root: string) {
  const server = yield* serve(root);
  yield* server.store("a.zip", android(CHAT.slice(0, 5), [FILES[0]!]));
  const { snapshot } = yield* server.store("b.zip", android(CHAT));
  yield* server.database.use(APP, (sqlite) => {
    const photo = sqlite.prepare("SELECT id FROM media WHERE kind = 'image'").get()!.id as string;
    const at = "2026-01-03T00:00:00.000Z";
    const put = (sql: string, ...values: ReadonlyArray<string>) =>
      sqlite
        .prepare(`INSERT INTO ${sql} VALUES (${values.map(() => "?").join(", ")})`)
        .run(...values);
    put("media_analysis", photo, "{}", "m", at);
    indexSearch(sqlite, "media", photo, "Ein Strand\nbei Ebbe");
    // Ends its table on a full chunk, and is longer than what is read at once.
    put("sections", "w:1", "hash", at, at, "kurz", JSON.stringify("ä".repeat(300_000)), at);
    put(
      "reports (id, snapshot_id, kind, title, input_hash, body, updated_at)",
      "r",
      snapshot.snapshotId,
      "month",
      "Januar",
      "hash",
      "Text #2",
      at,
    );
    put("meta", `plan:${snapshot.snapshotId}`, '{"sections":[]}');
    put("chats", "c", "Frage", snapshot.snapshotId, at, at);
    put(
      "chat_messages (id, chat_id, role, text, state, created_at)",
      "q",
      "c",
      "user",
      "Wann?",
      "done",
      at,
    );
    put(
      "chat_messages (id, chat_id, role, text, state, created_at)",
      "a",
      "c",
      "assistant",
      "",
      "pending",
      at,
    );
  });
  return { server, snapshot };
});

it.effect("an empty archive takes over an exported one, and only what is missing is analysed", () =>
  Effect.gen(function* () {
    const { server, snapshot } = yield* withResults(yield* temporaryDirectory);
    const archive = yield* server.exported({ chats: true });
    expect(server.uploads()).toEqual([
      expect.stringMatching(/^Chats Mara Timo \d{4}-\d\d-\d\d\.zip$/),
    ]);
    // Clients read the app out of the first entry without unpacking the file.
    expect(archive.subarray(30, 41).toString()).toBe("t3-app.json");

    const other = yield* serve(yield* temporaryDirectory);
    const { importId, preview } = yield* other.review("archive.zip", archive);
    expect(preview).toMatchObject({
      entries: 6,
      newMedia: 2,
      external: { images: 0, documents: 1, model: 1, transcription: 0 },
      archive: { snapshots: 2, described: 1, transcribed: 0, sections: 1, reports: 1, chats: 1 },
    });
    other.enqueued.length = 0;
    yield* other.imports.confirm(APP, { importId, settings: SETTINGS });
    yield* other.imports.settled(APP);
    expect(yield* other.current).toBeNull();
    expect(other.enqueued.map((job) => job.kind)).toEqual(["document", "plan"]);
    expect([...other.uploads(), ...other.staged()]).toEqual([]);

    yield* server.database.use(APP, (sqlite) =>
      sqlite.exec("UPDATE chat_messages SET state = 'cancelled' WHERE state = 'pending'"),
    );
    const contents = yield* contentsOf(other);
    expect(contents).toEqual(yield* contentsOf(server));
    for (const { id } of contents["media ORDER BY id"]!) {
      const file = archiveMediaFile(other.database.paths(APP), id as string);
      expect(["photo", "plan"]).toContain(NodeFS.readFileSync(file, "utf8"));
    }
    // The next export of the same chat goes on from what came in.
    const next = yield* other.store("c.zip", android(CHAT));
    expect(next.snapshot).toMatchObject({ number: snapshot.number + 1, unchanged: 6, added: 0 });
  }).pipe(Effect.scoped),
);

it.effect(
  "leaves questions out of an export unless asked, and takes none over into a filled archive",
  () =>
    Effect.gen(function* () {
      const { server } = yield* withResults(yield* temporaryDirectory);
      const archive = yield* server.exported({ chats: false });
      const before = yield* contentsOf(server);
      yield* server.review("archive.zip", archive);
      expect(yield* server.current).toMatchObject({
        status: "failed",
        error: expect.stringContaining("Only an empty archive"),
      });
      expect(yield* contentsOf(server)).toEqual(before);

      const other = yield* serve(yield* temporaryDirectory);
      const { preview } = yield* other.review("archive.zip", archive);
      expect(preview?.archive?.chats).toBe(0);
      expect(archive.includes("chat_messages")).toBe(false);
    }).pipe(Effect.scoped),
);

it.effect("an archive that breaks off while it is taken over leaves nothing behind", () =>
  Effect.gen(function* () {
    const { server } = yield* withResults(yield* temporaryDirectory);
    const archive = yield* server.exported({ chats: false });
    const root = yield* temporaryDirectory;
    const stalled = yield* Deferred.make<void>();
    const crashing = yield* serve(root, {
      database: (database) => ({
        ...database,
        transaction: (appId, run) =>
          database
            .use(
              appId,
              (sqlite) =>
                sqlite.prepare("SELECT 1 FROM messages").get() !== undefined &&
                sqlite.prepare("SELECT 1 FROM imports WHERE status = 'importing'").get() !==
                  undefined,
            )
            .pipe(
              Effect.flatMap((stop) =>
                stop
                  ? Deferred.succeed(stalled, undefined).pipe(Effect.andThen(Effect.never))
                  : database.transaction(appId, run),
              ),
            ),
      }),
    });
    const { importId } = yield* crashing.review("archive.zip", archive);
    yield* crashing.imports.confirm(APP, { importId, settings: SETTINGS });
    yield* Deferred.await(stalled);
    expect(yield* crashing.count("messages")).toBe(6);

    const next = yield* serve(root);
    yield* next.imports.recover;
    for (const table of ["messages", "media", "snapshots", "search"] as const) {
      expect(yield* next.count(table)).toBe(0);
    }
    const again = yield* next.review("archive.zip", archive);
    expect(again.preview).toMatchObject({ entries: 6 });
  }).pipe(Effect.scoped),
);

it.effect("refuses an exported archive that is damaged or from a newer version", () =>
  Effect.gen(function* () {
    const server = yield* serve(yield* temporaryDirectory);
    for (const [contents, reason] of [
      ['{"format":"t3-archive","version":2,"chapters":[]}', "A newer version"],
      ['{"format":"t3-archive","version":1}', "damaged"],
    ] as const) {
      yield* server.review("a.zip", chatZip([{ name: "t3-archive.json", contents }]));
      expect(yield* server.current).toMatchObject({
        status: "failed",
        error: expect.stringContaining(reason),
      });
    }
  }).pipe(Effect.scoped),
);
