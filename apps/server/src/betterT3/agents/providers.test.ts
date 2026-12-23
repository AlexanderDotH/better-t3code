import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type ModelSelection,
  type OrchestrationV2ProviderThread,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfigMap,
  ProviderSessionId,
  type ServerProvider,
  ThreadId,
  type TurnTokenUsage,
} from "@t3tools/contracts";
import { AcpRegistryCatalog } from "@t3tools/provider-acp-registry/server/AcpRegistrySupport";
import type { AnyProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import {
  type ProviderAdapterV2SessionRuntime,
  ProviderAdapterV2RuntimePolicy,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import type { ProviderHost } from "@t3tools/provider-core/server/ProviderHost";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import { CursorAgentSdkRunner } from "@t3tools/provider-cursor/server/CursorAgentSdk";
import { CursorSdk } from "@t3tools/provider-cursor/server/CursorSdk";
import { OpenCodeRuntime } from "@t3tools/provider-opencode/server/OpenCodeRuntime";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as CodexClient from "effect-codex-app-server/client";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import { ServerConfig } from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { NoOpMcpConfigEngineLayer } from "../../mcp/testUtils.ts";
import { ClaudeAgentSdkQueryRunner } from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { CodexAppServerClientFactory } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as PortScanner from "../../preview/PortScanner.ts";
import { AntigravityInstallation } from "../../provider/AntigravityInstallation.ts";
import { BUILT_IN_DRIVERS } from "../../provider/builtInDrivers.ts";
import { CodexInstallation } from "../../provider/CodexInstallation.ts";
import { CodexManagedTokenBroker } from "../../provider/CodexManagedTokenBroker.ts";
import * as ModelManifest from "../../provider/ModelManifest.ts";
import * as ProviderInstallationGate from "../../provider/ProviderInstallationGate.ts";
import { makeProviderInstanceRegistry } from "../../provider/ProviderInstanceRegistry.ts";
import * as ResetCreditCoordinator from "../../provider/resetCreditCoordinator.ts";
import { SubagentResourceGovernor } from "../../resourceProtection/SubagentResourceGovernor.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { WorkspaceContext } from "../../workspace/WorkspaceContext.ts";
import { WorkspaceFileSystem } from "../../workspace/WorkspaceFileSystem.ts";

const unused = () => {
  throw new Error("A switched-off provider must not reach its CLI, its SDK or the network.");
};

const layerTest = Layer.mergeAll(
  IdAllocator.layer,
  McpProviderSessions.layer,
  ModelManifest.layerTest,
  NoOpMcpConfigEngineLayer,
  PortScanner.layerTest,
  ProviderInstallationGate.layer,
  ResetCreditCoordinator.layerTest,
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-providers-test-" }),
  ServerSettingsService.layerTest(),
  TestProviderHost.layer(),
  Layer.succeed(
    ProviderEventLoggers.ProviderEventLoggers,
    ProviderEventLoggers.NoOpProviderEventLoggers,
  ),
  Layer.succeed(HttpClient.HttpClient, HttpClient.make(unused)),
  Layer.mock(AcpRegistryCatalog)({}),
  Layer.mock(AntigravityInstallation)({
    managedDirectory: "unused",
    supported: false,
    state: Effect.succeed({
      driver: ProviderDriverKind.make("antigravity"),
      operationId: null,
      phase: "idle",
      downloadedBytes: 0,
      totalBytes: null,
      version: null,
      installedVersion: null,
      canRemove: false,
      message: null,
    }),
    changes: Stream.empty,
    latestVersion: Effect.succeed(null),
    latestVersionChanges: Stream.empty,
  }),
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({}),
  Layer.mock(ClaudeAgentSdkQueryRunner)({}),
  Layer.mock(CodexAppServerClientFactory)({}),
  Layer.mock(CodexInstallation)({ managedDirectory: "unused" }),
  Layer.mock(CodexManagedTokenBroker)({}),
  Layer.mock(CursorAgentSdkRunner)({}),
  Layer.mock(CursorSdk)({ load: unused, loadSqlite: unused }),
  Layer.mock(OpenCodeRuntime)({ createOpenCodeSdkClient: unused }),
  Layer.mock(ProviderLatestVersions.ProviderLatestVersions)({}),
  Layer.mock(SecretResolver.SecretResolver)({}),
  Layer.mock(ServerEnvironment.ServerEnvironmentIdentity)({}),
  Layer.mock(ServerSecretStore.ServerSecretStore)({}),
  Layer.mock(SubagentResourceGovernor)({}),
  Layer.mock(WorkspaceContext)({}),
  Layer.mock(WorkspaceFileSystem)({}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: "/workspace",
});

/** One switched-off instance of every built-in driver, made by the registry as the server does. */
const builtInInstances = Effect.gen(function* () {
  const { registry } = yield* makeProviderInstanceRegistry({
    drivers: BUILT_IN_DRIVERS,
    configMap: Object.fromEntries(
      BUILT_IN_DRIVERS.map((driver) => [
        ProviderInstanceId.make(driver.driverKind),
        { driver: driver.driverKind, enabled: false, config: driver.defaultConfig() },
      ]),
    ),
  });
  assert.deepEqual(yield* registry.listUnavailable, []);
  return yield* registry.listInstances;
});

it.effect("keeps the Deep Plan support of every provider", () =>
  Effect.gen(function* () {
    const support = yield* Effect.forEach(yield* builtInInstances, (instance) =>
      instance.orchestrationAdapter
        .getCapabilities()
        .pipe(
          Effect.map(({ deepPlan }) => [
            instance.driverKind,
            deepPlan?.supported === true ? deepPlan.readOnlyPlan : (deepPlan?.supported ?? "lost"),
          ]),
        ),
    );
    assert.deepEqual(Object.fromEntries(support), {
      codex: "native",
      claudeAgent: "native",
      cursor: "native",
      chatgpt: "harness",
      openai: "harness",
      openrouter: "harness",
      openaiCompatible: "harness",
      lmstudio: "harness",
      fireworks: "harness",
      gemini: false,
      opencode: false,
      antigravity: false,
      kiro: false,
      pi: false,
      fx: false,
      muse: false,
      acpRegistry: false,
    });
  }).pipe(Effect.provide(layerTest)),
);

const COMMON_OPERATIONS = [
  "generateBranchName",
  "generateCommitMessage",
  "generatePrContent",
  "generateReviewGuide",
  "generateThreadTitle",
  "generateTranscriptionPostProcessing",
];
const RUNNER_OPERATIONS = [
  ...COMMON_OPERATIONS,
  "decideAutoReasoning",
  "generateThreadMetadata",
  "improvePrompt",
  "planFetchExploration",
  "planThreadSearch",
  "rankThreadSearch",
  "reviewPlanParallelism",
  "summarizeContext",
  "translateTranscriptToEnglish",
];
const APP_OPERATIONS = [...RUNNER_OPERATIONS, "runAgentApp"];
const API_OPERATIONS = [...APP_OPERATIONS, "decisionGeneration"];

it.effect("keeps the text operations of every provider", () =>
  Effect.gen(function* () {
    const operations = (yield* builtInInstances).map((instance) => [
      instance.driverKind,
      Object.entries(instance.textGeneration)
        .flatMap(([name, operation]) => (operation === undefined ? [] : [name]))
        .sort(),
    ]);
    const expected = {
      codex: APP_OPERATIONS,
      claudeAgent: APP_OPERATIONS,
      cursor: APP_OPERATIONS,
      opencode: APP_OPERATIONS,
      pi: APP_OPERATIONS,
      antigravity: RUNNER_OPERATIONS,
      acpRegistry: RUNNER_OPERATIONS,
      kiro: COMMON_OPERATIONS,
      fx: COMMON_OPERATIONS,
      muse: COMMON_OPERATIONS,
      chatgpt: API_OPERATIONS,
      gemini: API_OPERATIONS,
      openai: API_OPERATIONS,
      openrouter: API_OPERATIONS,
      openaiCompatible: API_OPERATIONS,
      lmstudio: API_OPERATIONS,
      fireworks: API_OPERATIONS,
    };
    assert.deepEqual(
      Object.fromEntries(operations),
      Object.fromEntries(
        Object.entries(expected).map(([driver, names]) => [driver, [...names].sort()]),
      ),
    );
  }).pipe(Effect.provide(layerTest)),
);

interface CodexRequest {
  readonly id?: number;
  readonly method: string;
  readonly params?: { readonly config?: Readonly<Record<string, unknown>> };
}

/** Answers every request of the Codex adapter at once and keeps what it was asked. */
const scriptedCodexAppServer = Effect.fn("scriptedCodexAppServer")(function* (
  requests: Array<CodexRequest>,
) {
  const input = yield* Queue.unbounded<Uint8Array>();
  const results: Record<string, unknown> = {
    initialize: {
      userAgent: "codex",
      codexHome: "/tmp/codex-home",
      platformFamily: "unix",
      platformOs: "macos",
    },
    "config/read": { config: {}, origins: {} },
    "thread/resume": { thread: { id: "native-thread", updatedAt: 1_700_000_000 } },
  };
  return yield* CodexClient.make(
    Stdio.make({
      args: Effect.succeed([]),
      stdin: Stream.fromQueue(input),
      stdout: () =>
        Sink.forEach((chunk: string | Uint8Array) => {
          const request = JSON.parse(
            typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk),
          ) as CodexRequest;
          requests.push(request);
          return request.id === undefined
            ? Effect.void
            : Queue.offer(
                input,
                new TextEncoder().encode(
                  `${JSON.stringify({ id: request.id, result: results[request.method] ?? {} })}\n`,
                ),
              );
        }),
      stderr: () => Sink.drain,
    }),
  );
});

it.effect("reopens a Codex chat with the context window it was switched to", () =>
  Effect.gen(function* () {
    const requests: Array<CodexRequest> = [];
    const codex = (yield* builtInInstances.pipe(
      Effect.provideService(CodexAppServerClientFactory, {
        open: () => scriptedCodexAppServer(requests),
      }),
    )).find((instance) => instance.driverKind === "codex")!;
    const select = (options: NonNullable<ModelSelection["options"]> = []): ModelSelection => ({
      instanceId: codex.instanceId,
      model: "gpt-5.1-codex",
      options,
    });
    const larger = select([{ id: "contextWindow", value: "400000" }]);
    const transition = (target: ModelSelection) =>
      codex.orchestrationAdapter
        .planSelectionTransition({ current: select(), target } as Parameters<
          typeof codex.orchestrationAdapter.planSelectionTransition
        >[0])
        .pipe(Effect.map(({ type }) => type));

    assert.equal(yield* transition(larger), "restart_session");
    assert.equal(
      yield* transition(
        select([
          { id: "reasoningEffort", value: "persistent" },
          { id: "persistentBudget", value: "3600" },
        ]),
      ),
      "restart_session",
    );
    assert.equal(
      yield* transition(select([{ id: "reasoningEffort", value: "high" }])),
      "apply_on_next_turn",
    );

    const threadId = ThreadId.make("thread-window");
    const session = yield* codex.orchestrationAdapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make("session-window"),
      modelSelection: larger,
      runtimePolicy,
    });
    yield* session.resumeThread({
      threadId,
      providerThread: {
        id: "provider-thread-window",
        appThreadId: threadId,
        nativeThreadRef: { driver: "codex", nativeId: "native-thread", strength: "strong" },
      } as unknown as OrchestrationV2ProviderThread,
      modelSelection: larger,
      runtimePolicy,
    });
    const resume = requests.find(({ method }) => method === "thread/resume");
    assert.equal(resume?.params?.config?.model_context_window, 400_000);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("counts the tokens of a turn once against the provider's limits", () =>
  Effect.gen(function* () {
    const driverKind = ProviderDriverKind.make("metered");
    const instanceId = ProviderInstanceId.make("metered");
    const usageLimits = {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [{ id: "weekly", label: "Weekly", kind: "weekly" as const, usedPercent: 10 }],
    };
    const reading = (inputTokens: number) => ({
      type: "provider_turn.updated",
      providerTurn: {
        id: "turn",
        runAttemptId: "attempt",
        turnTokenUsage: { inputTokens, outputTokens: 0 } as TurnTokenUsage,
      },
    });
    const driver: AnyProviderDriver<ProviderHost> = {
      driverKind,
      metadata: { displayName: "Metered" },
      configSchema: Schema.Unknown,
      defaultConfig: () => ({}),
      create: () =>
        Effect.gen(function* () {
          const snapshot = yield* makeManagedServerProvider({
            resolveMaintenance: () => Effect.die("unused"),
            getSettings: Effect.succeed({}),
            streamSettings: Stream.empty,
            haveSettingsChanged: () => false,
            initialSnapshot: () =>
              Effect.succeed({ auth: {}, usageLimits } as unknown as ServerProvider),
            checkProvider: Effect.never,
            historyRates: () => ({
              pointsPerToken: { standard: 0.001, fast: 0.002, ultrafast: 0.003 },
              samples: 8,
            }),
          }).pipe(Effect.orDie);
          return {
            instanceId,
            driverKind,
            snapshot,
            orchestrationAdapter: {
              openSession: () =>
                Effect.succeed({
                  driver: driverKind,
                  providerSession: { capabilities: {} },
                  startTurn: () => Effect.void,
                  events: Stream.fromIterable([reading(100), reading(300), reading(300)]),
                } as unknown as ProviderAdapterV2SessionRuntime),
            },
          } as unknown as ProviderInstance;
        }),
    };
    const { registry } = yield* makeProviderInstanceRegistry({
      drivers: [driver],
      configMap: { [instanceId]: { driver: driverKind } } as ProviderInstanceConfigMap,
    });
    const instance = (yield* registry.getInstance(instanceId))!;
    const session = yield* instance.orchestrationAdapter.openSession({} as never);
    yield* session.startTurn({
      attemptId: "attempt",
      providerThread: { id: "thread" },
      modelSelection: {
        instanceId,
        model: "any",
        options: [{ id: "serviceTier", value: "priority" }],
      },
    } as never);
    yield* Stream.runDrain(session.events);

    const { usageLimits: counted } = yield* instance.snapshot.getSnapshot;
    assert.equal(counted?.windows[0]?.estimatedUsedPercent, 10.6);
  }).pipe(Effect.provide(layerTest)),
);
