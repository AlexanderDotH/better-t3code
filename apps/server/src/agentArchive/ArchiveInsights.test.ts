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
import { ReadingAnswer, ReportAnswer, SectionAnswer } from "./archiveInsightPrompts.ts";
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
  reading: Answer;
  report: Answer;
  chat: Answer;
}

const SCHEMAS: Readonly<Record<keyof Script, Schema.Top>> = {
  section: SectionAnswer,
  reading: ReadingAnswer,
  report: ReportAnswer,
  chat: ChatStep,
};
const decoders = {
  section: Schema.decodeUnknownSync(SectionAnswer),
  reading: Schema.decodeUnknownSync(ReadingAnswer),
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
  reading: reply((prompt) => ({
    findings: [
      {
        claim: "The lake stands for rest.",
        basis: "interpretation",
        person: "jonas",
        messages: [firstId(prompt), 99_999],
      },
      { claim: "They are rich.", basis: "observation", person: null, messages: [99_999] },
    ],
    passages: [{ message: firstId(prompt), why: "It starts here." }],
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
  const asked = { section: 0, reading: 0, report: 0, chat: 0 };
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
          const kind = (["section", "reading", "report", "chat"] as const).find(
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

/** Eight long messages a week for twelve weeks of one quarter: more than two parts can hold. */
const LONG_CHAT: ReadonlyArray<StoredMessage> = Array.from({ length: 96 }, (_, index) => {
  const day = 5 + Math.floor(index / 8) * 7;
  const [month, date] = day <= 31 ? ["01", day] : day <= 59 ? ["02", day - 31] : ["03", day - 59];
  return {
    id: 100 + index,
    sentAt: `2026-${month}-${String(date).padStart(2, "0")}T10:0${index % 8}:00`,
    person: index % 2 === 0 ? "mira" : "jonas",
    text: `Message ${index} begins. ${"We should go to the lake again. ".repeat(168)}Message ${index} ends.`,
  };
});

const scoped = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  effect.pipe(Effect.provide(NodeServices.layer));

it.effect("analyses only what a longer export or a late description changed", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, insights, archive, asked } = yield* setup();
      yield* importSnapshot(1, CHAT);
      yield* analyse(1);
      // Three weeks, then two quarters, five reports and a profile for each person.
      expect(asked).toEqual({ section: 3, reading: 9, report: 9, chat: 0 });

      yield* importSnapshot(2, [...CHAT, ...chatOn(400, "04-14")]);
      yield* analyse(2);
      // One new week. The first quarter is taken over, everything that reads the new week is not.
      expect(asked).toEqual({ section: 4, reading: 17, report: 17, chat: 0 });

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
      // The second quarter is written again for its comparison, but its messages are known.
      expect(asked).toEqual({ section: 5, reading: 25, report: 26, chat: 0 });
      expect(yield* outdated).toBe(0);

      yield* analyse(2);
      expect(asked).toEqual({ section: 5, reading: 25, report: 26, chat: 0 });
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

it.effect("writes the quarter after a failed section again when that has its result", () =>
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
      expect(asked).toEqual({ section: 3, reading: 9, report: 9, chat: 0 });

      script.section = section;
      yield* jobs.control(APP, { control: "retry" });
      yield* jobs.drain(APP);
      // Every report read the messages themselves, so only the comparison needs the section.
      expect(asked).toEqual({ section: 4, reading: 9, report: 10, chat: 0 });
      expect((yield* insights.reports(APP)).some(({ outdated }) => outdated)).toBe(false);
    }),
  ),
);

it.effect("gives every report the whole chat, one part a call, and reads no part twice", () =>
  scoped(
    Effect.gen(function* () {
      const { importSnapshot, analyse, insights, jobs, script, asked, prompts } = yield* setup();
      const { reading } = script;
      script.reading = (prompt) =>
        prompt.includes("You read part 3 of 3") && prompt.includes("profile of Mira")
          ? Effect.fail(new ArchiveJobFailure({ outcome: "failed", reason: "Broken." }))
          : reading(prompt);
      yield* importSnapshot(1, LONG_CHAT);
      yield* analyse(1);
      // One quarter, five reports and two profiles, each with three parts; one of them broke off.
      expect(asked).toMatchObject({ reading: 24, report: 7 });

      script.reading = reading;
      yield* jobs.control(APP, { control: "retry" });
      yield* jobs.drain(APP);
      expect(asked).toMatchObject({ reading: 25, report: 8 });

      const texts = prompts.map(({ prompt }) => prompt);
      const broken = texts.findIndex(
        (text) => text.includes("You read part 3 of 3") && text.includes("profile of Mira"),
      );
      const readings = texts.filter(
        (text, index) => text.startsWith("You read part") && index !== broken,
      );
      for (const { text } of LONG_CHAT) {
        expect(readings.filter((prompt) => prompt.includes(text))).toHaveLength(8);
      }
      const written = texts.filter((text) => /^You (write|summarise) /.test(text));
      expect(written).toHaveLength(8);
      expect(written.every((text) => text.includes(LONG_CHAT[0]!.text))).toBe(true);
      expect(written.every((text) => text.includes("The lake stands for rest."))).toBe(true);
      expect(written.some((text) => text.includes("They are rich."))).toBe(false);

      const [first] = yield* insights.reports(APP);
      yield* insights.rewriteReports(APP, { reportId: first!.reportId });
      yield* jobs.drain(APP);
      expect(asked).toMatchObject({ reading: 28, report: 9 });
      yield* insights.rewriteReports(APP, {});
      yield* jobs.drain(APP);
      expect(asked).toMatchObject({ section: 12, reading: 52, report: 17 });
      expect(
        yield* Effect.flip(insights.rewriteReports(APP, { reportId: "report:other" })),
      ).toMatchObject({ code: "not-found" });

      // A newer export with one more week: the first two parts are known, and so is the first quarter.
      const later = LONG_CHAT.slice(0, 8).map((message, index) => ({
        ...message,
        id: 300 + index,
        sentAt: message.sentAt.replace("2026-01-05", "2026-04-06"),
      }));
      yield* importSnapshot(2, [...LONG_CHAT, ...later]);
      yield* analyse(2);
      expect(asked).toMatchObject({ section: 13, reading: 60, report: 25 });
      expect(prompts.at(-1)!.prompt).toContain("## Part 1 of 3");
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

it.effect("studies the whole chat for a question and goes on with it after a restart", () =>
  scoped(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-insights-" });
      const granted = ["archive", "background"] as const;
      const secondStudy = yield* Deferred.make<void>();
      const chatId = yield* Effect.scoped(
        Effect.gen(function* () {
          const { reading, ...others } = defaults();
          const before = yield* open(
            directory,
            {
              ...others,
              reading: (prompt) =>
                prompt.includes("What do they avoid?")
                  ? Deferred.succeed(secondStudy, undefined).pipe(Effect.andThen(Effect.never))
                  : reading(prompt),
              chat: reply(() =>
                step([
                  { tool: "study", text: "What does the lake mean to them?" },
                  { tool: "study", text: "What do they avoid?", from: "2026-03-01" },
                  { tool: "part", part: 2 },
                  { tool: "part", part: 1 },
                ]),
              ),
            },
            granted,
          );
          yield* before.importSnapshot(1, LONG_CHAT);
          yield* before.analyse(1);
          const asked = yield* before.insights.ask(APP, { question: "Who are they?" });
          yield* Deferred.await(secondStudy);
          return asked.chatId;
        }),
      );

      const after = yield* open(
        directory,
        { ...defaults(), chat: reply(() => step([], "It means rest [#100].")) },
        granted,
      );
      yield* after.jobs.recover;
      yield* after.jobs.drain(APP);
      expect(after.asked).toEqual({ section: 0, reading: 2, report: 0, chat: 1 });
      expect((yield* after.insights.chat(APP, chatId)).messages[1]).toMatchObject({
        state: "done",
        text: "It means rest [1].",
        sources: [{ messageId: 100 }],
      });

      const { prompt } = after.prompts.at(-1)!;
      expect(prompt.split("The lake stands for rest.")).toHaveLength(1 + 3 + 2);
      expect(prompt).toContain("Not attached: one part a step.");
      const whole = LONG_CHAT.filter(({ text }) => prompt.includes(text)).map(({ id }) => id);
      expect(whole).toEqual(Array.from({ length: 40 }, (_, index) => 140 + index));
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
