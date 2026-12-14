import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AgentArchiveError,
  type AgentAppPermission,
  type ArchiveSettings,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import * as ProcessRunner from "../processRunner.ts";
import { ArchiveAccess } from "./ArchiveAccess.ts";
import { CHAT_TURNS_MAX, ChatStep } from "./ArchiveChatAgent.ts";
import { ArchiveDatabase, indexSearch, makeArchiveDatabase } from "./ArchiveDatabase.ts";
import { ReportAnswer, SectionAnswer } from "./archiveInsightPrompts.ts";
import * as ArchiveInsights from "./ArchiveInsights.ts";
import { ArchiveJobFailure, ArchiveJobHandlers, ArchiveJobs } from "./ArchiveJobs.ts";
import * as ArchiveJobsModule from "./ArchiveJobs.ts";
import { ArchiveModel, type ArchiveModelRequest } from "./ArchiveModel.ts";
import * as ArchiveReads from "./ArchiveReads.ts";
import { planJob } from "./archiveSections.ts";

const APP = "chat-app";
const SETTINGS: ArchiveSettings = {
  model: "gpt-test",
  language: "English",
  people: [
    { key: "mira", name: "Mira" },
    { key: "jonas", name: "Jonas" },
  ],
  instructions: "Be kind.",
};
const PHOTO = "a".repeat(64);

const NO_CLAIMS = {
  topics: [],
  events: [],
  mood: [],
  affection: [],
  humour: [],
  conflict: [],
  reconciliation: [],
  needs: [],
  behaviour: [],
  quotes: [],
};

type Answer = (prompt: string) => Effect.Effect<object, ArchiveJobFailure>;

interface Script {
  section: Answer;
  report: Answer;
  chat: Answer;
}

const SCHEMAS: Readonly<Record<keyof Script, Schema.Top>> = {
  section: SectionAnswer,
  report: ReportAnswer,
  chat: ChatStep,
};
const decoders = {
  section: Schema.decodeUnknownSync(SectionAnswer),
  report: Schema.decodeUnknownSync(ReportAnswer),
  chat: Schema.decodeUnknownSync(ChatStep),
};

const reply =
  (answer: (prompt: string) => object): Answer =>
  (prompt) =>
    Effect.sync(() => answer(prompt));

const firstId = (prompt: string) => Number(/"#(\d+) /.exec(prompt)![1]);
const notedId = (prompt: string) => Number(/\(#(\d+)/.exec(prompt)?.[1] ?? 0);

const defaults = (): Script => ({
  section: reply((prompt) => ({
    ...NO_CLAIMS,
    summary: "They plan a trip.",
    topics: [
      {
        claim: "They talk about the lake.",
        basis: "observation",
        person: "Mira",
        messages: [firstId(prompt), 99_999],
      },
      { claim: "They will marry.", basis: "interpretation", person: null, messages: [99_999] },
    ],
  })),
  report: reply((prompt) => ({
    title: "A title",
    paragraphs: [
      { heading: "The lake", text: "A trip.", basis: "observation", messages: [notedId(prompt)] },
      { heading: null, text: "It matters.", basis: "interpretation", messages: [notedId(prompt)] },
      { heading: null, text: "They are rich.", basis: "observation", messages: [99_999] },
    ],
    evidence: [
      { claim: "They plan.", basis: "observation", messages: [notedId(prompt), 99_999] },
      { claim: "They are famous.", basis: "observation", messages: [99_999] },
    ],
    counterEvidence: [],
    uncertainties: [],
    limits: "",
  })),
  chat: reply(() => ({ status: "", notes: "", requests: [], answer: "I do not know." })),
});

/** The archive's real services in `directory`, with a scripted model. Closes them with its scope. */
const open = Effect.fnUntraced(function* (
  directory: string,
  script: Script,
  granted: ReadonlyArray<AgentAppPermission>,
) {
  const asked = { section: 0, report: 0, chat: 0 };
  const prompts: Array<ArchiveModelRequest> = [];
  const layerPorts = Layer.mergeAll(
    Layer.effect(ArchiveDatabase, makeArchiveDatabase({ directory })),
    ProcessRunner.layer,
    NodeCrypto.layer,
    Layer.mock(ArchiveAccess)({
      withAgent: (_, settings) => Effect.succeed(settings),
      require: (_appId, permission) =>
        granted.includes(permission)
          ? Effect.void
          : Effect.fail(
              new AgentArchiveError({ code: "permission", reason: "Not allowed.", permission }),
            ),
    }),
    Layer.mock(ArchiveModel)({
      json: <S extends Schema.Top>(input: ArchiveModelRequest & { readonly schema: S }) =>
        Effect.suspend(() => {
          const kind = (["section", "report", "chat"] as const).find(
            (name) => SCHEMAS[name] === input.schema,
          )!;
          asked[kind] += 1;
          prompts.push(input);
          return script[kind](input.prompt).pipe(
            Effect.map((answer): S["Type"] => decoders[kind](answer)),
          );
        }),
    }),
  );
  const services = yield* Layer.build(
    ArchiveInsights.layer.pipe(
      Layer.provideMerge(ArchiveJobsModule.layer),
      Layer.provide(Layer.effect(ArchiveJobHandlers, ArchiveInsights.makeInsightJobHandlers)),
      Layer.provideMerge(ArchiveReads.layer),
      Layer.provideMerge(layerPorts),
    ),
  );
  const run = Effect.provideContext(services);
  const archive = yield* run(Effect.service(ArchiveDatabase));
  const insights = yield* run(Effect.service(ArchiveInsights.ArchiveInsights));
  const jobs = yield* run(Effect.service(ArchiveJobs));

  /** Stores `messages` as a ready snapshot; the same id in two snapshots is the same message. */
  const importSnapshot = (number: number, messages: ReadonlyArray<StoredMessage>) =>
    archive.transaction(APP, (database) => {
      const id = `snapshot-${number}`;
      database
        .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)")
        .run(JSON.stringify(SETTINGS));
      for (const { key, name } of SETTINGS.people) {
        database.prepare("INSERT OR IGNORE INTO people VALUES (?, ?)").run(key, name);
      }
      database
        .prepare(
          "INSERT INTO snapshots (id, number, file_name, file_sha256, platform, status, first_at, last_at, entries, created_at) VALUES (?, ?, 'export.zip', '', 'ios', 'ready', ?, ?, ?, '2026-05-01T00:00:00.000Z')",
        )
        .run(id, number, messages[0]!.sentAt, messages.at(-1)!.sentAt, messages.length);
      for (const [position, message] of messages.entries()) {
        if (message.photo === true) {
          database
            .prepare(
              "INSERT OR IGNORE INTO media (id, name, kind, mime_type, size_bytes, created_at) VALUES (?, 'lake.jpg', 'image', 'image/jpeg', 10, '')",
            )
            .run(PHOTO);
        }
        database
          .prepare(
            "INSERT OR IGNORE INTO messages (id, identity, sent_at, sender, person_key, kind, text, raw, media_id, media_kind, media_state) VALUES (?, ?, ?, ?, ?, 'message', ?, '', ?, ?, ?)",
          )
          .run(
            message.id,
            `identity-${message.id}`,
            message.sentAt,
            message.person,
            message.person,
            message.text,
            message.photo === true ? PHOTO : null,
            message.photo === true ? "image" : null,
            message.photo === true ? "present" : null,
          );
        indexSearch(database, "message", message.id, message.text);
        database
          .prepare("INSERT INTO snapshot_messages VALUES (?, ?, ?)")
          .run(id, position, message.id);
      }
    });

  const analyse = (number: number) =>
    jobs.enqueue(APP, [planJob(`snapshot-${number}`)]).pipe(Effect.andThen(jobs.drain(APP)));

  return { archive, insights, jobs, asked, prompts, importSnapshot, analyse };
});

const setup = Effect.fnUntraced(function* (
  options: { readonly script?: Partial<Script>; readonly media?: boolean } = {},
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-insights-" });
  const script: Script = { ...defaults(), ...options.script };
  const granted: ReadonlyArray<AgentAppPermission> = [
    "archive",
    "background",
    ...(options.media === false ? [] : (["media"] as const)),
  ];
  return { directory, script, granted, ...(yield* open(directory, script, granted)) };
});

interface StoredMessage {
  readonly id: number;
  readonly sentAt: string;
  readonly person: string;
  readonly text: string;
  readonly photo?: boolean;
}

/** Forty messages on each day, long enough that no week counts as quiet. The first one has a photo. */
const chatOn = (firstId: number, ...days: ReadonlyArray<string>): ReadonlyArray<StoredMessage> =>
  days.flatMap((day, part) =>
    Array.from({ length: 40 }, (_, index) => ({
      id: firstId + part * 100 + index,
      sentAt: `2026-${day}T10:${String(index).padStart(2, "0")}:00`,
      person: index % 2 === 0 ? "mira" : "jonas",
      text: `${"We should go to the lake again when it is warm enough. ".repeat(2)}(${day}, ${index})`,
      ...(firstId + part * 100 + index === 100 ? { photo: true } : {}),
    })),
  );

const CHAT = chatOn(100, "01-06", "02-10", "04-07");

const scoped = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.provide(NodeServices.layer));

it.effect("analyses only what a longer export or a late description changed", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, insights, archive, asked } = yield* setup();
      yield* importSnapshot(1, CHAT);
      yield* analyse(1);
      // Three weeks, then two quarters, five reports and a profile for each person.
      expect(asked).toEqual({ section: 3, report: 9, chat: 0 });

      yield* importSnapshot(2, [...CHAT, ...chatOn(400, "04-14")]);
      yield* analyse(2);
      // One new week. The first quarter is taken over, everything that reads the new week is not.
      expect(asked).toEqual({ section: 4, report: 17, chat: 0 });

      const outdated = insights
        .reports(APP)
        .pipe(Effect.map((reports) => reports.filter((report) => report.outdated).length));
      expect(yield* outdated).toBe(0);
      yield* archive.use(APP, (database) =>
        database
          .prepare("INSERT INTO media_analysis VALUES (?, ?, 'gpt-test', '2026-06-01')")
          .run(
            PHOTO,
            JSON.stringify({ summary: "A lake at dusk.", description: "", visibleText: "" }),
          ),
      );
      expect(yield* outdated).toBe(9);
      yield* analyse(2);
      expect(asked).toEqual({ section: 5, report: 26, chat: 0 });
      expect(yield* outdated).toBe(0);

      yield* analyse(2);
      expect(asked).toEqual({ section: 5, report: 26, chat: 0 });
    }),
  ),
);

it.effect("stores only claims with messages of the snapshot as evidence", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, insights, prompts } = yield* setup();
      yield* importSnapshot(1, CHAT);
      yield* analyse(1);

      const topics = (yield* insights.reports(APP)).find(({ kind }) => kind === "topics")!;
      expect(topics.state).toBe("done");
      expect(topics.evidence).toEqual([
        {
          claim: "They plan.",
          sources: [expect.objectContaining({ messageId: 100, name: "Mira", position: 0 })],
        },
      ]);
      expect(topics.evidence[0]!.sources[0]!.excerpt).toContain("We should go to the lake");
      expect(topics.uncertainties).toEqual(["They are famous."]);
      expect(topics.body).toContain("### The lake\n\nA trip.");
      expect(topics.body).toContain("*Interpretation:* It matters.");
      expect(topics.body).toContain("*Without evidence:* They are rich.");
      expect(topics.body).toContain("only part of a relationship");
      // A claim no message supports goes no further than the section it came from.
      expect(prompts.some(({ prompt }) => prompt.includes("They will marry."))).toBe(false);
    }),
  ),
);

it.effect("writes reports again when a failed section has its result", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, insights, jobs, script, asked } = yield* setup();
      const { section } = script;
      script.section = (prompt) =>
        prompt.includes("02-10")
          ? Effect.fail(new ArchiveJobFailure({ outcome: "failed", reason: "Broken." }))
          : section(prompt);
      yield* importSnapshot(1, CHAT);
      yield* analyse(1);
      expect(asked).toEqual({ section: 3, report: 9, chat: 0 });

      script.section = section;
      yield* jobs.control(APP, { control: "retry" });
      yield* jobs.drain(APP);
      expect(asked).toEqual({ section: 4, report: 18, chat: 0 });
      expect((yield* insights.reports(APP)).some(({ outdated }) => outdated)).toBe(false);
    }),
  ),
);

it.effect("leaves cancelled work alone when the same snapshot is planned again", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, jobs, script, asked } = yield* setup();
      const started = yield* Deferred.make<void>();
      script.section = () =>
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
      yield* importSnapshot(1, CHAT);
      yield* jobs.enqueue(APP, [planJob("snapshot-1")]);
      yield* Deferred.await(started);
      yield* jobs.control(APP, { control: "cancel" });
      const before = { ...asked };

      script.section = defaults().section;
      yield* analyse(1);
      expect(asked).toEqual(before);
      yield* importSnapshot(2, CHAT);
      yield* analyse(2);
      expect(asked).toMatchObject({ section: before.section + 3, report: 9 });
    }),
  ),
);

const step = (requests: ReadonlyArray<Record<string, unknown>>, answer: string | null = null) => ({
  status: "Searching",
  notes: "",
  requests,
  answer,
});

it.effect("answers with sources it was shown and removes every other number", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, insights, jobs, script, prompts } = yield* setup();
      yield* importSnapshot(1, CHAT);
      script.chat = reply((prompt) =>
        prompt.includes("There are no results yet.")
          ? step([
              { tool: "read", message: 210 },
              { tool: "occurrences", text: "lake", person: "Jonas" },
              { tool: "statistics" },
            ])
          : step(
              [],
              "They meet at the lake [#210, #99999]. Nobody swims [#320]. Again [#210] [7].",
            ),
      );
      const { chatId } = yield* insights.ask(APP, { question: "Where do they go?\nTell me." });
      yield* jobs.drain(APP);

      const { chat, messages, pending } = yield* insights.chat(APP, chatId);
      expect(chat).toMatchObject({ title: "Where do they go? Tell me.", snapshotNumber: 1 });
      expect(pending).toBe(false);
      expect(messages[1]).toMatchObject({
        state: "done",
        progress: null,
        text: "They meet at the lake [1]. Nobody swims. Again [1].",
        sources: [{ messageId: 210, name: "Mira" }],
      });
      const { prompt } = prompts.at(-1)!;
      expect(prompt).toContain("60 messages contain this");
      expect(prompt).toContain("Mira: 60 messages");

      yield* insights.ask(APP, { chatId, question: "And then?" });
      yield* jobs.drain(APP);
      expect(prompts.at(-1)!.prompt).toContain("They meet at the lake [#210]. Nobody swims.");
    }),
  ),
);

it.effect("ends after the last step and answers the same question again", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, insights, jobs, script, asked } = yield* setup();
      yield* importSnapshot(1, CHAT);
      script.chat = reply(() => step([{ tool: "search", text: "boat" }]));
      const { chatId } = yield* insights.ask(APP, { question: "Who has a boat?" });
      yield* jobs.drain(APP);
      expect(asked.chat).toBe(CHAT_TURNS_MAX);
      const failed = yield* insights.chat(APP, chatId);
      expect(failed.pending).toBe(false);
      expect(failed.messages[1]).toMatchObject({
        state: "failed",
        error: expect.stringContaining("narrower question"),
      });

      script.chat = reply(() => step([], "Nobody mentions a boat."));
      yield* insights.ask(APP, { chatId, question: "Who has a boat?" });
      yield* jobs.drain(APP);
      expect((yield* insights.chat(APP, chatId)).messages).toMatchObject([
        { role: "user", text: "Who has a boat?" },
        { role: "assistant", state: "done", text: "Nobody mentions a boat." },
      ]);
    }),
  ),
);

it.effect("stops an answer and lets the chat go on", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, insights, jobs, script } = yield* setup();
      yield* importSnapshot(1, CHAT);
      const started = yield* Deferred.make<void>();
      script.chat = () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
      const { chatId } = yield* insights.ask(APP, { question: "What now?" });
      yield* Deferred.await(started);
      expect(yield* Effect.flip(insights.ask(APP, { chatId, question: "Hello?" }))).toMatchObject({
        code: "busy",
      });

      yield* insights.stopAnswer(APP, chatId);
      expect(yield* insights.chat(APP, chatId)).toMatchObject({
        pending: false,
        messages: [{ role: "user" }, { state: "cancelled", text: "" }],
      });
      script.chat = reply(() => step([], "Still here."));
      yield* insights.ask(APP, { chatId, question: "Hello?" });
      yield* jobs.drain(APP);
      expect((yield* insights.chat(APP, chatId)).messages.map(({ state }) => state)).toEqual([
        "done",
        "cancelled",
        "done",
        "done",
      ]);

      yield* insights.deleteChat(APP, chatId);
      expect(yield* insights.chats(APP)).toEqual([]);
    }),
  ),
);

it.effect("goes on with a pending answer after a restart", () =>
  scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-insights-" });
      const secondStep = yield* Deferred.make<void>();
      const chatId = yield* Effect.scoped(
        Effect.gen(function* () {
          const before = yield* open(
            directory,
            {
              ...defaults(),
              chat: (prompt) =>
                prompt.includes("There are no results yet.")
                  ? Effect.succeed(step([{ tool: "read", message: 210 }]))
                  : Deferred.succeed(secondStep, undefined).pipe(Effect.andThen(Effect.never)),
            },
            ["archive", "background"],
          );
          yield* before.importSnapshot(1, CHAT);
          const asked = yield* before.insights.ask(APP, { question: "Where?" });
          yield* Deferred.await(secondStep);
          return asked.chatId;
        }),
      );

      const after = yield* open(
        directory,
        { ...defaults(), chat: reply(() => step([], "At the lake [#210].")) },
        ["archive", "background"],
      );
      expect(yield* after.insights.chat(APP, chatId)).toMatchObject({
        pending: true,
        messages: [{ text: "Where?" }, { state: "pending", progress: "Searching" }],
      });
      yield* after.jobs.recover;
      yield* after.jobs.drain(APP);
      expect(after.asked.chat).toBe(1);
      expect((yield* after.insights.chat(APP, chatId)).messages[1]).toMatchObject({
        state: "done",
        text: "At the lake [1].",
        sources: [{ messageId: 210 }],
      });
    }),
  ),
);

it.effect("attaches no picture without the media permission", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, insights, jobs, script, prompts } = yield* setup({ media: false });
      yield* importSnapshot(1, CHAT);
      script.chat = reply((prompt) =>
        prompt.includes("There are no results yet.")
          ? step([{ tool: "look", message: 100 }])
          : step([], "I may not look at pictures."),
      );
      yield* insights.ask(APP, { question: "What is on the photo?" });
      yield* jobs.drain(APP);
      expect(prompts).toHaveLength(2);
      expect(prompts[1]!.images).toBeUndefined();
      expect(prompts[1]!.prompt).toContain("did not allow this app to send pictures");
    }),
  ),
);
