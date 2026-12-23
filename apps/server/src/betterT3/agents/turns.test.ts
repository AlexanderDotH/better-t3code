import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadForkSourcePoint,
  PlanId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { OrchestrationEffectWorkerV2 } from "../../orchestration-v2/EffectWorker.ts";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { ProviderSessionManagerV2 } from "../../orchestration-v2/ProviderSessionManager.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";

type Adapter = ProviderAdapter.ProviderAdapterV2["Service"];
type HarnessOptions = NonNullable<Parameters<typeof ProviderReplayHarness.layerWithRegistry>[2]>;

const modelSelection: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.1-codex",
};
const ANSWER = "The first answer.";

/** A server whose provider records each turn and answers it at once. */
const layerTurns = (
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  options: {
    readonly wrapAdapter?: (adapter: Adapter) => Adapter;
    readonly holdTurn?: Effect.Effect<void>;
    readonly databaseLayer?: HarnessOptions["databaseLayer"];
    /** Starts on the database another server left behind, with its own effect worker. */
    readonly restart?: boolean;
  } = {},
) => {
  const { wrapAdapter = (adapter) => adapter, holdTurn, restart = false } = options;
  const databaseLayer = options.databaseLayer ?? SqlitePersistence.layerMemory;
  return Layer.merge(
    databaseLayer,
    ProviderReplayHarness.layerWithRegistry(
      { name: "better-t3-turns" },
      ProviderAdapterRegistry.layerSingle(
        wrapAdapter(
          makeCapturingCodexAdapter(captured, {
            response: ANSWER,
            modelSelection,
            ...(holdTurn === undefined ? {} : { holdTurn }),
          }),
        ),
      ),
      {
        databaseLayer,
        runEffectWorker: restart,
        recoverOnStartup: restart,
        continueThreadsAfterServerUpdate: true,
      },
    ),
  );
};

const dispatch = Effect.fn("dispatch")(function* (command: OrchestrationV2ServerCommand) {
  return yield* (yield* OrchestratorV2).dispatch(command);
});

const createThread = (threadId: ThreadId, selection = modelSelection) =>
  dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${threadId}`),
    threadId,
    projectId: ProjectId.make("project"),
    title: "Thread",
    modelSelection: selection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });

const messageIdOf = (threadId: ThreadId, text: string) =>
  MessageId.make(`message:${threadId}:${text}`);

type MessageDispatch = Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>;

const send = (threadId: ThreadId, text: string, options: Partial<MessageDispatch> = {}) =>
  dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`send:${threadId}:${text}`),
    threadId,
    messageId: messageIdOf(threadId, text),
    text,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
    ...options,
  });

/** Runs everything that is due and waits until the thread's latest run has ended. */
const finishRun = Effect.fn("finishRun")(function* (threadId: ThreadId) {
  const worker = yield* OrchestrationEffectWorkerV2;
  yield* worker.drain();
  const { id, status } = (yield* (yield* OrchestratorV2).getThreadProjection(threadId)).runs.at(
    -1,
  )!;
  // A start that failed is tried again later, so waiting for this run would never end.
  assert.notEqual(status, "starting");
  const ended = yield* (yield* EventSinkV2).stream({ threadId, eventType: "run.updated" }).pipe(
    Stream.map(({ event }) => event),
    Stream.filter(
      (event) =>
        event.type === "run.updated" &&
        event.payload.id === id &&
        event.payload.completedAt !== null,
    ),
    Stream.runHead,
  );
  assert.propertyVal(Option.getOrThrow(ended).payload, "status", "completed");
  yield* worker.drain();
});

it.effect("runs every step of a turn at the effort Auto Reasoning chose", () => {
  const calls: Array<{ readonly step: string; readonly effort: string | undefined }> = [];
  let nativeThreads = 0;
  let nativeThreadLost = false;
  const record = (step: string, selection: ModelSelection | undefined) =>
    Effect.sync(() => {
      calls.push({
        step,
        effort: selection && getModelSelectionStringOptionValue(selection, "reasoningEffort"),
      });
    });
  const recordSelections = (adapter: Adapter): Adapter => ({
    ...adapter,
    openSession: (session) =>
      record("openSession", session.modelSelection).pipe(
        Effect.andThen(adapter.openSession(session)),
        Effect.map((runtime) => ({
          ...runtime,
          ensureThread: (thread) =>
            record("ensureThread", thread.modelSelection).pipe(
              Effect.andThen(runtime.ensureThread(thread)),
              Effect.map((loaded) => ({
                ...loaded,
                nativeThreadRef: {
                  ...loaded.nativeThreadRef!,
                  nativeId: `native-${(nativeThreads += 1)}`,
                },
              })),
            ),
          resumeThread: (thread) =>
            record("resumeThread", thread.modelSelection).pipe(
              Effect.andThen(
                nativeThreadLost
                  ? Effect.fail(
                      new ProviderAdapter.ProviderAdapterProtocolError({
                        driver: adapter.driver,
                        detail: "The native thread is gone.",
                      }),
                    )
                  : runtime.resumeThread(thread),
              ),
            ),
          startTurn: (turn) =>
            record("startTurn", turn.modelSelection).pipe(Effect.andThen(runtime.startTurn(turn))),
          compactThread: (turn) =>
            record("compactThread", turn.modelSelection).pipe(
              Effect.andThen(runtime.startTurn(turn)),
            ),
        })),
      ),
  });
  return Effect.gen(function* () {
    const threadId = ThreadId.make("thread-auto-reasoning");
    const orchestrator = yield* OrchestratorV2;
    const worker = yield* OrchestrationEffectWorkerV2;
    const run = Effect.fnUntraced(function* (
      text: string,
      effort: string,
      steps: ReadonlyArray<string>,
    ) {
      calls.length = 0;
      yield* send(threadId, text);
      yield* worker.drain();
      assert.deepEqual(calls, [], "the turn waits for its effort");
      const { id } = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
      yield* dispatch({
        type: "prepared-run.reasoning.complete",
        commandId: CommandId.make(`resolve:${id}`),
        threadId,
        runId: id,
        selection: { ...modelSelection, options: [{ id: "reasoningEffort", value: effort }] },
      });
      yield* finishRun(threadId);
      assert.includeMembers(
        calls.map((call) => call.step),
        [...steps],
      );
      assert.deepEqual([...new Set(calls.map((call) => call.effort))], [effort]);
    });
    yield* createThread(threadId, {
      ...modelSelection,
      options: [
        { id: "reasoningEffort", value: "medium" },
        { id: "t3AutoReasoning", value: true },
      ],
    });

    yield* run("Start", "high", ["openSession", "ensureThread", "startTurn"]);
    yield* run("/compact", "low", ["compactThread"]);

    const { providerSessions } = yield* orchestrator.getThreadProjection(threadId);
    yield* (yield* ProviderSessionManagerV2).close(providerSessions.at(-1)!.id);
    nativeThreadLost = true;
    yield* run("Go on", "xhigh", ["openSession", "resumeThread", "ensureThread", "startTurn"]);
  }).pipe(
    Effect.provide(
      Layer.unwrap(
        Effect.map(Ref.make<ReadonlyArray<CapturedTurn>>([]), (captured) =>
          layerTurns(captured, { wrapAdapter: recordSelections }),
        ),
      ),
    ),
  );
});

it.effect("hands an edited chat and an exact fork the history they show", () =>
  Effect.gen(function* () {
    const captured = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    yield* Effect.gen(function* () {
      const threadId = ThreadId.make("thread-history");
      const planId = PlanId.make("plan");
      const messageId = messageIdOf(threadId, "Use the old name");
      const ask = Effect.fnUntraced(function* (target: ThreadId, text: string) {
        yield* send(target, text);
        yield* finishRun(target);
        return (yield* Ref.get(captured)).at(-1)!;
      });
      const forkAt = Effect.fnUntraced(function* (
        sourcePoint: OrchestrationV2ThreadForkSourcePoint,
      ) {
        const targetThreadId = ThreadId.make(`thread-fork-${sourcePoint.type}`);
        yield* dispatch({
          type: "thread.fork",
          commandId: CommandId.make(`fork:${sourcePoint.type}`),
          sourceThreadId: threadId,
          targetThreadId,
          sourcePoint,
          createdBy: "user",
          creationSource: "web",
        });
        return (yield* ask(targetThreadId, "Go on")).text;
      });
      yield* createThread(threadId);
      const first = yield* ask(threadId, "Use the old name");
      const answer = (yield* (yield* OrchestratorV2).getThreadProjection(threadId)).turnItems.find(
        (item) => item.type === "assistant_message",
      )!;
      yield* (yield* EventSinkV2).write({
        events: [
          {
            id: EventId.make("event-plan"),
            type: "turn-item.updated",
            threadId,
            occurredAt: answer.updatedAt,
            payload: {
              ...answer,
              id: TurnItemId.make("item-plan"),
              ordinal: answer.ordinal + 1,
              type: "proposed_plan",
              planId,
              markdown: "The plan.",
              streaming: false,
            },
          },
        ],
      });
      yield* ask(threadId, "Start with the docs");

      const messageFork = yield* forkAt({ type: "message", messageId });
      assert.include(messageFork, "Use the old name");
      assert.notInclude(messageFork, ANSWER);
      const planFork = yield* forkAt({ type: "proposed_plan", planId });
      assert.include(planFork, ANSWER);
      assert.include(planFork, "The plan.");
      assert.notInclude(planFork, "Start with the docs");

      yield* dispatch({
        type: "message.edit",
        commandId: CommandId.make("edit"),
        threadId,
        messageId,
        expectedText: "Use the old name",
        text: "Use the new name",
      });
      const edited = yield* ask(threadId, "Go on");
      assert.include(edited.text, "Use the new name");
      assert.include(edited.text, "Start with the docs");
      assert.notInclude(edited.text, "Use the old name");
      assert.notEqual(edited.providerThreadId, first.providerThreadId);
    }).pipe(Effect.provide(layerTurns(captured)));
  }),
);

const withPlanSupport = (adapter: Adapter): Adapter => {
  const withDeepPlan = (capabilities: OrchestrationV2ProviderCapabilities) => ({
    ...capabilities,
    deepPlan: { supported: true as const, readOnlyPlan: "native" as const },
  });
  return {
    ...adapter,
    getCapabilities: () => Effect.map(adapter.getCapabilities(), withDeepPlan),
    openSession: (session) =>
      Effect.map(adapter.openSession(session), (runtime) => ({
        ...runtime,
        providerSession: {
          ...runtime.providerSession,
          capabilities: withDeepPlan(runtime.providerSession.capabilities),
        },
      })),
  };
};

it.effect("continues a chat after a restart and leaves a plan to its conductor", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-turns-restart-" });
    const crashedDatabase = path.join(directory, "crashed.sqlite");
    const chat = ThreadId.make("thread-chat");
    const plan = ThreadId.make("thread-plan");
    const unread = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);

    yield* Effect.gen(function* () {
      yield* createThread(chat);
      yield* createThread(plan);
      yield* dispatch({
        type: "thread.deep-plan.start",
        commandId: CommandId.make("start-plan"),
        threadId: plan,
        chats: [],
        includeProjectChats: false,
        createdAt: DateTime.formatIso(yield* DateTime.now),
      });
      yield* send(chat, "Work");
      yield* send(plan, "Plan the work", { interactionMode: "plan" });
      yield* (yield* OrchestrationEffectWorkerV2).drain();
      for (const threadId of [chat, plan]) {
        yield* (yield* EventSinkV2).stream({ threadId, eventType: "provider-turn.updated" }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "provider-turn.updated" && event.payload.status === "running",
          ),
          Stream.runHead,
        );
      }
      // The copy is what a server that dies now leaves behind.
      yield* (yield* SqlClient.SqlClient)`VACUUM INTO ${crashedDatabase}`;
    }).pipe(
      Effect.provide(layerTurns(unread, { holdTurn: Effect.never, wrapAdapter: withPlanSupport })),
    );

    const continued = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`
        SELECT thread_id AS "threadId" FROM orchestration_v2_effect_outbox
        WHERE effect_type = 'provider-runtime.continue'
      `;
      assert.deepEqual(rows, [{ threadId: chat }]);
      yield* (yield* EventSinkV2).stream({ threadId: chat, eventType: "run.updated" }).pipe(
        Stream.filter(
          ({ event }) =>
            event.type === "run.updated" &&
            event.payload.restartContinuationOfRunId !== undefined &&
            event.payload.completedAt !== null,
        ),
        Stream.runHead,
      );
      assert.deepEqual(
        (yield* Ref.get(continued)).map((turn) => turn.threadId),
        [chat],
      );
    }).pipe(
      Effect.provide(
        layerTurns(continued, {
          databaseLayer: SqlitePersistence.layerFromPath(crashedDatabase).pipe(
            Layer.provide(NodeServices.layer),
          ),
          restart: true,
          wrapAdapter: withPlanSupport,
        }),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
