import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ServerConfig,
  type ServerConfigStreamEvent,
  type ServerSettings,
  type ServerSettingsPatch,
  WS_METHODS,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import { EnvironmentQueryStore } from "../state/queryPersistence.ts";
import { createServerEnvironmentAtoms } from "../state/server.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("settings-environment"),
  label: "Settings environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const PROJECT_ID = ProjectId.make("project");

const connectedClient = Effect.gen(function* () {
  const events = yield* Queue.unbounded<ServerConfigStreamEvent>();
  let stored: ServerSettings = DEFAULT_SERVER_SETTINGS;
  const config = {
    settings: stored,
    environment: { serverVersion: "0.0.1", capabilities: { projectChatSettings: true } },
    providers: [] as ServerConfig["providers"],
  } as ServerConfig;
  const client = {
    [WS_METHODS.subscribeServerConfig]: () =>
      Stream.concat(
        Stream.make({ version: 1 as const, type: "snapshot" as const, config }),
        Stream.fromQueue(events),
      ),
    [WS_METHODS.serverUpdateSettings]: ({ patch }: { readonly patch: ServerSettingsPatch }) =>
      Effect.gen(function* () {
        // The server answers after the next save was already asked for.
        yield* Effect.yieldNow;
        stored = applyServerSettingsPatch(stored, patch);
        yield* Queue.offer(events, {
          version: 1,
          type: "settingsUpdated",
          payload: { settings: stored },
        });
        return stored;
      }),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession = {
    client,
    initialConfig: Effect.succeed(config),
    subscribeServerConfig: (input = {}) => client.subscribeServerConfig(input),
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connected",
    }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(
        EnvironmentRegistry.EnvironmentRegistry,
        EnvironmentRegistry.EnvironmentRegistry.of({
          run: (_environmentId, effect) =>
            Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          followStream: (_environmentId, stream) =>
            Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
        } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
      ),
      Layer.succeed(
        Persistence.EnvironmentCacheStore,
        Persistence.EnvironmentCacheStore.of({
          loadServerConfig: () => Effect.succeedNone,
          saveServerConfig: () => Effect.void,
        } as Partial<
          Persistence.EnvironmentCacheStore["Service"]
        > as Persistence.EnvironmentCacheStore["Service"]),
      ),
      Layer.succeed(EnvironmentQueryStore, null),
    ),
  );
  const initialConfig = Atom.make(config);
  const atoms = createServerEnvironmentAtoms(runtime, {
    initialConfigValueAtom: () => initialConfig,
  });
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (opened) =>
    Effect.sync(() => opened.dispose()),
  );
  return { atoms, registry, stored: () => stored };
});

it.effect("finishes a settings save and a chat choice made right after it", () =>
  Effect.gen(function* () {
    const { atoms, registry, stored } = yield* connectedClient;
    const { environmentId } = TARGET;

    yield* Effect.all(
      [
        atoms.updateSettings.run(registry, {
          environmentId,
          input: { patch: { betterT3Environment: { flags: { "agent.fetch": true } } } },
        }),
        atoms.rememberProjectChatSettings.run(registry, {
          environmentId,
          projectId: PROJECT_ID,
          settings: {
            modelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
            runtimeMode: "full-access",
            composerMode: "default",
          },
        }),
        atoms.updateSettings.run(registry, {
          environmentId,
          input: { patch: { defaultAutoPull: true } },
        }),
      ],
      { concurrency: "unbounded" },
    );

    expect(stored().betterT3Environment.flags["agent.fetch"]).toBe(true);
    expect(stored().defaultAutoPull).toBe(true);
    expect(stored().projectChatSettings[PROJECT_ID]).toBeDefined();
  }),
);
