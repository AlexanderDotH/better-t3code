import {
  EnvironmentId,
  ProviderInstanceId,
  type ServerConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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
import { createServerEnvironmentAtoms } from "../state/server.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});

const CONFIG = {
  providers: [],
  settings: {
    disabledSkills: [],
    mcpServers: {},
    projectSettingsOverrides: {},
    mcpGatewayEnabled: false,
    secretProviders: [],
  },
  environment: { capabilities: {} },
} as unknown as ServerConfig;

describe("derived server query triggers", () => {
  it.effect("refetches toolsList alone when MCP provider scopes or shared skills change", () =>
    Effect.gen(function* () {
      let toolsCalls = 0;
      let gatewayCalls = 0;
      const client = {
        [WS_METHODS.toolsList]: () =>
          Effect.sync(() => {
            toolsCalls += 1;
            return { tools: [], mcpServers: [] };
          }),
        [WS_METHODS.mcpGatewayServers]: () =>
          Effect.sync(() => {
            gatewayCalls += 1;
            return { enabled: false, servers: [] };
          }),
      } as unknown as WsRpcProtocolClient;
      const session: RpcSession = {
        client,
        initialConfig: Effect.succeed(CONFIG),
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
                Effect.provideService(
                  effect,
                  EnvironmentSupervisor.EnvironmentSupervisor,
                  supervisor,
                ),
              followStream: (_environmentId, stream) =>
                Stream.provideService(
                  stream,
                  EnvironmentSupervisor.EnvironmentSupervisor,
                  supervisor,
                ),
            } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
          ),
          Layer.succeed(
            Persistence.EnvironmentCacheStore,
            Persistence.EnvironmentCacheStore.of({
              loadServerConfig: () => Effect.succeedNone,
            } as Partial<
              Persistence.EnvironmentCacheStore["Service"]
            > as Persistence.EnvironmentCacheStore["Service"]),
          ),
        ),
      );
      const config = Atom.make(CONFIG).pipe(Atom.keepAlive);
      const atoms = createServerEnvironmentAtoms(runtime, { initialConfigValueAtom: () => config });
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (opened) =>
        Effect.sync(() => opened.dispose()),
      );
      const { environmentId } = TARGET;
      const toolsAtom = atoms.toolsList({ environmentId, input: {} });
      const gatewayAtom = atoms.mcpGatewayServers({ environmentId, input: {} });
      yield* Effect.acquireRelease(
        Effect.sync(() => [registry.mount(toolsAtom), registry.mount(gatewayAtom)]),
        (unmounts) => Effect.sync(() => unmounts.forEach((unmount) => unmount())),
      );
      const settled = Effect.all([
        AtomRegistry.getResult(registry, toolsAtom, { suspendOnWaiting: true }),
        AtomRegistry.getResult(registry, gatewayAtom, { suspendOnWaiting: true }),
      ]);
      const change = (settings: Partial<ServerConfig["settings"]>) =>
        Effect.sync(() =>
          registry.set(config, { ...CONFIG, settings: { ...CONFIG.settings, ...settings } }),
        );

      yield* settled;
      expect([toolsCalls, gatewayCalls]).toEqual([1, 1]);

      const codex = ProviderInstanceId.make("codex");
      const mcpServerProviders = { rider: [codex] };
      yield* change({ mcpServerProviders });
      yield* settled;
      expect([toolsCalls, gatewayCalls]).toEqual([2, 1]);

      const disabledSkillIds = ["global:/skills/check/SKILL.md"];
      yield* change({ mcpServerProviders, skills: { disabledSkillIds } });
      yield* settled;
      expect([toolsCalls, gatewayCalls]).toEqual([3, 1]);

      const providerCopies = [{ name: "check", providers: [codex] }];
      yield* change({ mcpServerProviders, skills: { disabledSkillIds, providerCopies } });
      yield* settled;
      expect([toolsCalls, gatewayCalls]).toEqual([4, 1]);
    }),
  );
});
