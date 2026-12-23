import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  type McpServerConfig,
  MessageId,
  type ModelSelection,
  NodeId,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  RunAttemptId,
  RunId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { HttpServer } from "effect/http";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Ref from "effect/Ref";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as CommandOutputHub from "../../orchestration-v2/CommandOutputHub.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderEventIngestor from "../../orchestration-v2/ProviderEventIngestor.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as RuntimePolicy from "../../orchestration-v2/RuntimePolicy.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ThreadCommandExecutor from "../../orchestration-v2/ThreadCommandExecutor.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProviderInstallationGate from "../../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as WorkspaceFolders from "../../workspace/WorkspaceFolders.ts";

type Adapter = ProviderAdapter.ProviderAdapterV2["Service"];

const instanceId = ProviderInstanceId.make("codex");
const modelSelection: ModelSelection = { instanceId, model: "gpt-5.1-codex" };
const runtimePolicy: ProviderAdapter.ProviderAdapterV2RuntimePolicy = {
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: process.cwd(),
};

/** A provider that only notes the work that reaches it. */
const noteWork = (adapter: Adapter, reached: Array<string>): Adapter => {
  const note = (step: string) => () =>
    Effect.sync(() => {
      reached.push(step);
    });
  return {
    ...adapter,
    openSession: (session) =>
      Effect.map(adapter.openSession(session), (runtime) => ({
        ...runtime,
        startTurn: note("startTurn"),
        resumeTurn: note("resumeTurn"),
        compactThread: note("compactThread"),
      })),
  };
};

const layerDatabase = SqlitePersistence.layerMemory;
const layerStores = Layer.merge(EventStore.layer, ProjectionStore.layer).pipe(
  Layer.provide(layerDatabase),
);
const layerCredentials = Layer.effect(
  McpSessionRegistry.McpSessionRegistry,
  McpSessionRegistry.__testing.make(),
).pipe(
  Layer.provide([
    Layer.succeed(HttpServer.HttpServer, {
      address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 43123),
      serve: () => Effect.void,
    } as HttpServer.HttpServer["Service"]),
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getEnvironmentId: Effect.succeed(EnvironmentId.make("environment")),
    }),
  ]),
);

/** Sessions as the server runs them, with the user's settings and the provider's usage limits. */
const layerSessions = (input: {
  readonly settings: Parameters<typeof ServerSettings.layerTest>[0];
  readonly reached?: Array<string>;
  readonly provider?: Effect.Effect<Partial<ServerProvider>>;
}) =>
  Layer.merge(ProviderSessionManager.layer, RuntimePolicy.layerFromProjectStore).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.unwrap(
          Effect.map(Ref.make<ReadonlyArray<CapturedTurn>>([]), (captured) =>
            ProviderAdapterRegistry.layerSingle(
              noteWork(
                makeCapturingCodexAdapter(captured, { response: "", modelSelection }),
                input.reached ?? [],
              ),
            ),
          ),
        ),
        layerStores,
        EventSink.layer.pipe(Layer.provide(Layer.merge(layerStores, layerDatabase))),
        layerCredentials,
        IdAllocator.layer,
        McpProviderSessions.layer,
        ProviderInstallationGate.layer,
        ThreadCommandExecutor.layer,
        ServerSettings.layerTest(input.settings),
        Layer.mock(CommandOutputHub.CommandOutputHub)({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({}),
        Layer.mock(ProviderEventIngestor.ProviderEventIngestorV2)({}),
        Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
          getInstance: () => Effect.undefined,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.map(input.provider ?? Effect.succeed({}), (provider) => [
            { instanceId, ...provider } as ServerProvider,
          ]),
        }),
        Layer.mock(WorkspaceFolders.WorkspaceFolders)({
          forThread: () => Effect.succeed({ folders: [], extraRoots: [] }),
        }),
      ),
    ),
    Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
  );

/** Creates a chat, opens its session and returns the turn it would start next. */
const openChat = Effect.fn("openChat")(function* (
  id: string,
  fields: Partial<OrchestrationV2AppThread> = {},
) {
  const now = yield* DateTime.now;
  const threadId = ThreadId.make(id);
  const appThread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId: ProjectId.make("project"),
    title: id,
    providerInstanceId: instanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: process.cwd(),
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...fields,
  };
  yield* (yield* EventSink.EventSinkV2).write({
    events: [
      {
        id: EventId.make(`created:${id}`),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: appThread,
      },
    ],
  });
  const providerSessionId = yield* (yield* IdAllocator.IdAllocatorV2).allocate.providerSession({
    providerInstanceId: instanceId,
    threadId,
  });
  const session = { threadId, modelSelection, runtimePolicy };
  const runtime = yield* (yield* ProviderSessionManager.ProviderSessionManagerV2).open({
    ...session,
    providerSessionId,
  });
  const turn: ProviderAdapter.ProviderAdapterV2TurnInput = {
    ...session,
    appThread,
    runId: RunId.make(`run:${id}`),
    runOrdinal: 1,
    providerTurnOrdinal: 1,
    attemptId: RunAttemptId.make(`attempt:${id}`),
    rootNodeId: NodeId.make(`node:${id}`),
    providerThread: yield* runtime.ensureThread(session),
    message: {
      createdBy: "user",
      creationSource: "web",
      messageId: MessageId.make(`message:${id}`),
      text: "Go",
      attachments: [],
    },
  };
  return { runtime, turn };
});

const httpServer = (url: string): McpServerConfig => ({
  enabled: true,
  transport: { type: "http", url, headers: [] },
});

it.effect("keeps a Fetch agent read-only when the user adds a server", () => {
  const notes = httpServer("https://notes.example.com/mcp");
  return Effect.gen(function* () {
    const sessions = yield* McpProviderSessions.McpProviderSessions;
    const credentials = yield* McpSessionRegistry.McpSessionRegistry;
    /** The user's servers in the session, and what T3's own tools let the agent do. */
    const access = Effect.fnUntraced(function* (threadId: ThreadId) {
      const session = (yield* sessions.read(threadId))!;
      const scope = (yield* credentials.resolve(
        session.authorizationHeader.replace(/^Bearer\s+/, ""),
      ))!;
      return {
        servers: session.tools?.servers.map((server) => server.name),
        writes:
          session.capabilities?.has("workspace-write") === true ||
          scope.capabilities.has("workspace-write"),
        workspaceOnly: scope.workspaceOnly === true,
      };
    });
    const chat = yield* openChat("thread-chat");
    const fetch = yield* openChat("thread-fetch", {
      fetchWorker: { commandExecutionPolicy: "deny" },
    });
    const readOnly = { servers: [], writes: false, workspaceOnly: true };

    const policy = yield* (yield* RuntimePolicy.RuntimePolicyV2).resolve({
      thread: fetch.turn.appThread,
      modelSelection,
    });
    assert.equal(policy.commandExecutionPolicy, "deny");
    assert.deepEqual(policy.sandboxPolicy, { type: "read-only" });
    assert.deepEqual(yield* access(chat.turn.threadId), {
      servers: ["notes"],
      writes: true,
      workspaceOnly: false,
    });
    assert.deepEqual(yield* access(fetch.turn.threadId), readOnly);

    yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
      mcpServers: { notes, tracker: httpServer("https://tracker.example.com/mcp") },
    });
    yield* chat.runtime.startTurn(chat.turn);
    yield* fetch.runtime.startTurn(fetch.turn);
    assert.deepEqual(yield* access(chat.turn.threadId), {
      servers: ["notes", "tracker"],
      writes: true,
      workspaceOnly: false,
    });
    assert.deepEqual(yield* access(fetch.turn.threadId), readOnly);
  }).pipe(Effect.provide(layerSessions({ settings: { mcpServers: { notes } } })));
});

it.effect("stops a turn over the hard daily budget before the provider sees it", () => {
  const reached: Array<string> = [];
  let usedPercent = 100;
  const provider = Effect.map(DateTime.now, (now): Partial<ServerProvider> => {
    const at = (days: number) => DateTime.formatIso(DateTime.add(now, { days }));
    return {
      usageLimits: {
        checkedAt: at(0),
        windows: [
          {
            id: "weekly",
            label: "Weekly",
            kind: "weekly",
            usedPercent,
            windowDurationMins: 7 * 24 * 60,
            resetsAt: at(7),
            usageHistory: [
              { at: at(-1), usedPercent: 0 },
              { at: at(0), usedPercent },
            ],
          },
        ],
      },
    };
  });
  return Effect.gen(function* () {
    const { runtime, turn } = yield* openChat("thread-budget");
    const { message, ...continued } = turn;
    const work = [
      runtime.startTurn(turn),
      runtime.resumeTurn!({ ...continued, messageId: message.messageId }),
      runtime.compactThread!(turn),
    ];
    for (const step of work) {
      const refused = yield* Effect.flip(step);
      assert.propertyVal(refused, "_tag", "ProviderAdapterTurnStartError");
      assert.match(String(Reflect.get(refused, "cause")), /Hard daily budget reached/);
    }
    assert.deepEqual(reached, []);

    usedPercent = 0;
    for (const step of work) yield* step;
    assert.deepEqual(reached, ["startTurn", "resumeTurn", "compactThread"]);
  }).pipe(
    Effect.provide(
      layerSessions({ settings: { usageHardBudgetEnabled: true }, reached, provider }),
    ),
  );
});
