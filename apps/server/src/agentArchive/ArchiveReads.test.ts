import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { ArchiveDatabase, indexSearch, makeArchiveDatabase } from "./ArchiveDatabase.ts";
import { makeArchiveReads } from "./ArchiveReads.ts";

const APP = "app";
const VOICE = "a".repeat(64);
const PHOTO = "b".repeat(64);

interface Entry {
  readonly text: string;
  readonly person?: string;
  readonly media?: string;
  /** The snapshots that hold it; both unless given. */
  readonly in?: ReadonlyArray<string>;
}

const setup = (entries: ReadonlyArray<Entry>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-archive-reads-" });
    const archive = yield* makeArchiveDatabase({ directory });
    const reads = yield* makeArchiveReads.pipe(Effect.provideService(ArchiveDatabase, archive));
    yield* archive.transaction(APP, (sqlite) => {
      sqlite.exec(`
        INSERT INTO people VALUES ('anna', 'Anna Muster'), ('ben', 'Ben Beispiel');
        INSERT INTO snapshots (id, number, file_name, file_sha256, platform, status, created_at) VALUES
          ('old', 1, 'a.zip', '', 'ios', 'ready', ''), ('new', 2, 'b.zip', '', 'ios', 'ready', ''),
          ('half', 3, 'c.zip', '', 'ios', 'importing', '');
        INSERT INTO media (id, name, kind, mime_type, size_bytes, created_at) VALUES
          ('${VOICE}', 'voice.opus', 'audio', 'audio/ogg', 1, ''),
          ('${PHOTO}', 'photo.jpg', 'image', 'image/jpeg', 1, '');
        INSERT INTO transcripts (media_id, text, segments, updated_at) VALUES
          ('${VOICE}', 'Wir treffen uns am Leuchtturm', '[]', '');
        INSERT INTO jobs (key, kind, lane, stage, ref, state, error, created_at, updated_at) VALUES
          ('image:x', 'image', 'model', 1, '${PHOTO}', 'failed', 'No connection.', '', '');
      `);
      indexSearch(sqlite, "transcript", VOICE, "Wir treffen uns am Leuchtturm");
      for (const [index, entry] of entries.entries()) {
        const id = index + 1;
        sqlite
          .prepare(
            `INSERT INTO messages (id, identity, sent_at, sender, person_key, kind, text, raw, media_id, media_name, media_kind, media_state)
             VALUES (?, ?, ?, ?, ?, 'message', ?, '', ?, ?, ?, ?)`,
          )
          .run(
            id,
            String(id),
            `2024-05-${String(id).padStart(2, "0")}T23:30:00`,
            entry.person ?? "anna",
            entry.person ?? "anna",
            entry.text,
            entry.media ?? null,
            entry.media === undefined ? null : "file",
            entry.media === undefined ? null : entry.media === VOICE ? "audio" : "image",
            entry.media === undefined ? null : "present",
          );
        for (const snapshot of entry.in ?? ["old", "new"]) {
          sqlite.prepare("INSERT INTO snapshot_messages VALUES (?, ?, ?)").run(snapshot, index, id);
        }
        indexSearch(sqlite, "message", id, entry.text);
      }
    });
    return {
      archive,
      reads,
      find: (query: string) =>
        reads
          .messages(APP, { view: "messages", query })
          .pipe(Effect.map(({ items }) => items.map(({ messageId }) => messageId))),
    };
  });

it.layer(NodeServices.layer)("ArchiveReads", (it) => {
  it.effect("reads what a user types as words, never as search syntax", () =>
    Effect.gen(function* () {
      const { find, reads } = yield* setup([
        { text: 'Sie sagte "bis morgen" und ging' },
        { text: "Größere Straße über dem Fluss" },
        { text: "body NEAR OR AND NOT (nichts) 100%" },
        { text: "Schönen Abend 😂" },
      ]);
      const cases: Record<string, ReadonlyArray<number>> = {
        '"bis morgen"': [1],
        'morgen" OR "strasse': [],
        "morgen sagte": [1],
        "grossere strasse": [2],
        "uber STRAS": [2],
        ueber: [],
        "NOT nichts": [3],
        "nichts) OR (body:": [3],
        "NEAR(body nichts, 2)": [],
        "body:": [3],
        "-sagte": [1],
        "100%": [3],
        "*": [],
        '"': [1],
        "😂": [4],
        "'; DROP TABLE messages; --": [],
        "\u0000": [1, 2, 3, 4],
      };
      for (const [query, expected] of Object.entries(cases)) {
        expect(yield* find(query), query).toEqual(expected);
        yield* reads.media(APP, { view: "media", query });
        yield* reads.search(APP, { snapshotId: "new", text: query, limit: 5 });
      }
    }),
  );

  it.effect("marks only hits and finds messages by what their medium says", () =>
    Effect.gen(function* () {
      const { reads } = yield* setup([
        { text: "**wichtig** am *Hafen*" },
        { text: "", media: VOICE },
        { text: "", media: VOICE },
      ]);
      const marked = yield* reads.messages(APP, { view: "messages", query: "hafen" });
      expect(marked.items[0]!.excerpt!.split("**")).toEqual(["*​*wichtig*​* am *​", "Hafen", "​*"]);
      const spoken = yield* reads.messages(APP, { view: "messages", query: "leucht" });
      expect(spoken.items.map(({ messageId, excerpt }) => [messageId, excerpt])).toEqual([
        [2, "Wir treffen uns am **Leuchtturm**"],
        [3, "Wir treffen uns am **Leuchtturm**"],
      ]);
      const ranked = yield* reads.search(APP, {
        snapshotId: "new",
        text: "Wo ist der Leuchtturm am Hafen?",
        limit: 5,
      });
      expect(ranked.map(({ source, message }) => [source, message?.messageId])).toEqual([
        ["message", 1],
        ["transcript", 2],
      ]);
    }),
  );

  it.effect("shows only what the chosen snapshot holds", () =>
    Effect.gen(function* () {
      const { archive, find, reads } = yield* setup([
        { text: "Haus am See" },
        { text: "Haus verkauft", in: ["old"], person: "ben" },
        { text: "Haus gekauft", in: ["new"], person: "ben", media: PHOTO },
      ]);
      const old = yield* reads.messages(APP, {
        view: "messages",
        snapshotId: "old",
        query: "haus",
      });
      expect(old.items.map(({ messageId }) => messageId)).toEqual([1, 2]);
      expect(yield* find("haus")).toEqual([1, 3]);
      // A snapshot that is still being stored is never read.
      expect(yield* reads.messages(APP, { view: "messages", snapshotId: "half" })).toMatchObject({
        total: 2,
      });

      expect(yield* reads.media(APP, { view: "media", snapshotId: "old" })).toMatchObject({
        total: 0,
      });
      expect((yield* reads.media(APP, { view: "media", person: "ben" })).items).toMatchObject([
        {
          mediaId: PHOTO,
          references: 1,
          firstMessageId: 3,
          senderName: "Ben Beispiel",
          analysisState: "failed",
          transcriptState: "none",
          error: "No connection.",
        },
      ]);
      expect(
        (yield* reads.sources(APP, { snapshotId: "new", messageIds: [3, 2, 99, 1] })).map(
          ({ messageId }) => messageId,
        ),
      ).toEqual([3, 1]);

      yield* archive.transaction(APP, (sqlite) => {
        sqlite.exec(`
          INSERT INTO issues (snapshot_id, kind, raw, context) VALUES
            ('new', 'unreferenced-file', 'voice.opus', '{"mediaIds":["${VOICE}"]}');
          INSERT INTO sections VALUES ('w:1', 'new-hash', '2024-05-01', '2024-05-31', 'Haus', '{}', '');
          INSERT INTO reports (id, snapshot_id, kind, title, input_hash, updated_at) VALUES
            ('r', 'new', 'topics', 'T', '', '');
        `);
        const section = (hash: string) =>
          JSON.stringify({
            plannedAt: "",
            sections: [
              {
                id: "w:1",
                hash,
                period: "",
                messages: 1,
                first: 0,
                last: 1,
                since: "",
                until: "",
                fromAt: "",
                toAt: "",
              },
            ],
          });
        const insert = sqlite.prepare("INSERT INTO meta VALUES (?, ?)");
        insert.run("plan:old", section("old-hash"));
        insert.run("plan:new", section("new-hash"));
        indexSearch(sqlite, "section", "w:1", "Haus");
        indexSearch(sqlite, "report", "r", "Haus");
      });
      const media = (snapshotId: string) =>
        reads
          .media(APP, { view: "media", snapshotId })
          .pipe(Effect.map(({ items }) => items.map((item) => [item.mediaId, item.references])));
      expect(yield* media("old")).toEqual([]);
      expect(yield* media("new")).toEqual([
        [PHOTO, 1],
        [VOICE, 0],
      ]);
      const refs = (snapshotId: string) =>
        reads
          .search(APP, { snapshotId, text: "haus", limit: 10 })
          .pipe(Effect.map((hits) => hits.map(({ source, ref }) => `${source}:${ref}`).toSorted()));
      expect(yield* refs("old")).toEqual(["message:1", "message:2"]);
      expect(yield* refs("new")).toEqual(["message:1", "message:3", "report:r", "section:w:1"]);
    }),
  );

  it.effect("lists a picture sent in two sizes once, with every message that holds it", () =>
    Effect.gen(function* () {
      const LARGE = "c".repeat(64);
      const { archive, reads } = yield* setup([{ text: "", media: PHOTO }, { text: "Danke" }]);
      yield* archive.transaction(APP, (sqlite) =>
        sqlite.exec(`
          INSERT INTO media (id, name, kind, mime_type, size_bytes, created_at) VALUES
            ('${LARGE}', 'photo-hd.jpg', 'image', 'image/jpeg', 9, '');
          INSERT INTO pictures VALUES ('${PHOTO}', 'look', '', 1, 1), ('${LARGE}', 'look', '', 2, 2);
          INSERT INTO messages (id, identity, sent_at, sender, person_key, kind, text, raw, media_id, media_name, media_kind, media_state)
            VALUES (3, '3', '2024-05-03T10:00:00', 'ben', 'ben', 'message', '', '', '${LARGE}', 'photo-hd.jpg', 'image', 'present');
          INSERT INTO snapshot_messages VALUES ('new', 2, 3);
        `),
      );
      const joined = {
        mediaId: LARGE,
        references: 2,
        firstMessageId: 1,
        senderName: "Anna Muster",
      };
      for (const filter of [{}, { person: "ben" }, { query: "photo.jpg" }]) {
        expect(yield* reads.media(APP, { view: "media", ...filter })).toMatchObject({
          total: 1,
          items: [joined],
        });
      }
      const small = yield* reads.mediaItem(APP, { mediaId: PHOTO });
      expect(small).toMatchObject({ mediaId: PHOTO, references: 2 });
      expect(small.sources.map(({ messageId }) => messageId)).toEqual([1, 3]);
    }),
  );

  it.effect("pages, and opens the page around a message", () =>
    Effect.gen(function* () {
      const { reads } = yield* setup(
        Array.from({ length: 9 }, (_, index) => ({
          text: `Nachricht ${index + 1}`,
          person: index % 2 === 0 ? "anna" : "ben",
        })),
      );
      const ids = (query: Omit<Parameters<typeof reads.messages>[1], "view">) =>
        reads
          .messages(APP, { view: "messages", limit: 2, ...query })
          .pipe(
            Effect.map(({ total, offset, items }) => [
              total,
              offset,
              items.map(({ messageId }) => messageId),
            ]),
          );
      expect(yield* ids({ around: 6, person: "anna", query: "nichts" })).toEqual([9, 4, [5, 6]]);
      expect(yield* ids({ person: "ben", offset: 2 })).toEqual([4, 2, [6, 8]]);
      // A date without a time includes the whole day.
      expect(yield* ids({ from: "2024-05-03", to: "2024-05-04" })).toEqual([2, 0, [3, 4]]);
      expect(yield* reads.messages("unused", { view: "messages" })).toEqual({
        total: 0,
        offset: 0,
        items: [],
      });
    }),
  );
});
