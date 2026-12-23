import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CodexSettings,
  EnvironmentId,
  ProviderInstanceId,
  ProviderSessionId,
  RESOURCE_MONITOR_PROTOCOL_VERSION,
  type ResourceMonitorCommand,
  type ResourceMonitorEvent,
  ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as CodexAdapterV2 from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as SubagentResourceGovernor from "../../resourceProtection/SubagentResourceGovernor.ts";
import * as NativeTelemetryClient from "../../resourceTelemetry/NativeTelemetryClient.ts";
import * as ResourceMonitorBinary from "../../resourceTelemetry/ResourceMonitorBinary.ts";
import * as ServerSettings from "../../serverSettings.ts";

const MONITOR = "t3-resource-monitor";
const version = RESOURCE_MONITOR_PROTOCOL_VERSION;
const codexSettings = Schema.decodeSync(CodexSettings)({});

/** Stands in for the two programs the server starts: the resource monitor and Codex. */
const makePrograms = Effect.gen(function* () {
  const launched: Array<ChildProcess.StandardCommand> = [];
  const received: Array<ResourceMonitorCommand> = [];
  const monitorReady = yield* Deferred.make<void>();
  const codexExit = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
  const output = yield* Queue.unbounded<Uint8Array>();
  const emit = (event: ResourceMonitorEvent) =>
    Queue.offer(output, new TextEncoder().encode(`${JSON.stringify(event)}\n`));

  yield* emit({
    version,
    type: "hello",
    sidecarVersion: "1.0.0",
    sidecarPid: 1,
    platform: "test",
    arch: "test",
    capabilities: {
      cumulativeCpuTime: true,
      currentCpuPercent: true,
      residentMemory: true,
      virtualMemory: true,
      ioBytes: true,
      processStartTime: true,
      processTree: true,
      processSuspendResume: true,
    },
  });

  const monitorInput = Sink.forEach((chunk: Uint8Array) => {
    const command = JSON.parse(new TextDecoder().decode(chunk)) as ResourceMonitorCommand;
    received.push(command);
    if (command.type === "setExternalProcesses") return Deferred.succeed(monitorReady, undefined);
    if (command.type !== "setStreaming" || !command.enabled) return Effect.void;
    return emit({
      version,
      type: "snapshot",
      sequence: 1,
      sampledAtUnixMs: 1,
      collectionDurationMicros: 1,
      scannedProcessCount: 0,
      retainedProcessCount: 0,
      inaccessibleProcessCount: 0,
      memory: {
        totalBytes: 64 * 1024 ** 3,
        availableBytes: 48 * 1024 ** 3,
        swapTotalBytes: 0,
        swapFreeBytes: 0,
      },
      processes: [],
    });
  });

  const spawner = ChildProcessSpawner.make((command) => {
    if (command._tag !== "StandardCommand") return Effect.die("Nothing here starts a pipeline.");
    launched.push(command);
    const monitor = command.command === MONITOR;
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        // The monitor never lists this process, so the protection finds nothing to pause.
        pid: ChildProcessSpawner.ProcessId(process.pid),
        exitCode: monitor ? Effect.never : Deferred.await(codexExit),
        exitStatus: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: monitor ? monitorInput : Sink.drain,
        stdout: monitor ? Stream.fromQueue(output) : Stream.never,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    );
  });
  return { launched, received, monitorReady, codexExit, spawner };
});

const layerServer = CodexAdapterV2.layerAppServerClientFactory.pipe(
  Layer.provideMerge(SubagentResourceGovernor.layerLive),
  Layer.provideMerge(NativeTelemetryClient.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      McpProviderSessions.layer,
      PortScanner.layerTest,
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-protection-test-" }),
      ServerSettings.layerTest({
        betterT3Environment: { flags: { "resource.processSuspension": true } },
      }),
      Layer.succeed(
        ProviderEventLoggers.ProviderEventLoggers,
        ProviderEventLoggers.NoOpProviderEventLoggers,
      ),
      Layer.succeed(ResourceMonitorBinary.ResourceMonitorBinary, {
        resolve: Effect.succeed(MONITOR),
      }),
    ),
  ),
);

/** Starts from a timer, so the adjust also waits for all the work this wakes elsewhere. */
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* effect.pipe(Effect.delay("1 millis"), Effect.forkChild);
    yield* TestClock.adjust("1 millis");
    return yield* Fiber.join(fiber);
  });

it.effect("protects the machine from Codex while the diagnostics page is closed", () =>
  Effect.gen(function* () {
    const programs = yield* makePrograms;
    yield* Effect.gen(function* () {
      const telemetry = yield* NativeTelemetryClient.NativeTelemetryClient;
      const governor = yield* SubagentResourceGovernor.SubagentResourceGovernor;
      const codex = yield* CodexAdapterV2.CodexAppServerClientFactory;
      const threadId = ThreadId.make("thread");
      const instanceId = ProviderInstanceId.make("codex");
      const providerSessionId = ProviderSessionId.make("session");
      yield* (yield* McpProviderSessions.McpProviderSessions).set({
        environmentId: EnvironmentId.make("environment"),
        threadId,
        providerSessionId,
        providerInstanceId: instanceId,
        endpoint: "http://127.0.0.1:3773/mcp",
        authorizationHeader: "Bearer secret",
        browserToolsAvailable: false,
      });
      yield* Deferred.await(programs.monitorReady);
      yield* settled(
        telemetry.setHostPowerState({
          source: "electron-main",
          idle: "false",
          idleSeconds: 0,
          locked: "true",
          suspended: false,
          onBattery: "true",
          lowPowerMode: "true",
          thermalState: "nominal",
          stale: false,
          updatedAt: DateTime.makeUnsafe(0),
        }),
      );
      const demands = () =>
        programs.received.flatMap((command): Array<number | boolean> => {
          if (command.type === "setSampleInterval") return [command.sampleIntervalMs];
          return command.type === "setStreaming" ? [command.enabled] : [];
        });
      assert.deepEqual(demands(), []);
      assert.equal((yield* governor.latest).state, "unavailable");

      yield* settled(
        codex.open({
          instanceId,
          threadId,
          providerSessionId,
          runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: "/" },
          settings: codexSettings,
          environment: {},
        }),
      );
      const launch = programs.launched.at(-1);
      assert.equal(
        launch?.options.env?.T3_RESOURCE_PROTECTION_URL,
        "http://127.0.0.1:3773/internal/resource-protection/codex-admit",
      );
      assert.equal(launch?.options.env?.T3_MCP_BEARER_TOKEN, "secret");
      assert.lengthOf(
        launch?.args.filter((arg) => `${arg}`.startsWith("hooks.UserPromptSubmit=")) ?? [],
        1,
      );
      assert.deepEqual(demands(), [1_000, true]);
      assert.equal((yield* governor.latest).state, "normal");

      yield* settled(Deferred.succeed(programs.codexExit, ChildProcessSpawner.ExitCode(0)));
      assert.deepEqual(demands(), [1_000, true, 0, false]);
    }).pipe(
      Effect.provide(layerServer),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, programs.spawner),
    );
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, NodeCrypto.layer])),
);
