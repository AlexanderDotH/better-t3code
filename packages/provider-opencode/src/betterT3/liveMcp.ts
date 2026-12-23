import type { OpencodeClient } from "@opencode-ai/sdk/v2";
import type { OpenCodeClient } from "@opencode/client/effect";
import { Mcp } from "@opencode/schema/mcp";
import type { ProviderDriverKind, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { OpenCodeMcpServerConfig } from "@t3tools/provider-core/server/mcpConfiguration";
import type {
  ProviderAdapterV2OpenSessionInput,
  ProviderAdapterV2RuntimePolicy,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";

import {
  createOpenCode1McpClient,
  createOpenCode2McpClient,
  openCodeMcpSessionConfiguration,
} from "../server/OpenCodeMcpClients.ts";
import * as OpenCodeMcpRuntime from "../server/OpenCodeMcpRuntime.ts";
import { betterT3TurnSession, withholdsBetterT3Servers } from "./sessionTools.ts";

type Configuration = Readonly<Record<string, OpenCodeMcpServerConfig>>;

/** What opening, resuming and starting a turn know about their thread. */
interface Target {
  readonly threadId?: ThreadId;
  readonly providerThread?: { readonly appThreadId: ThreadId | null };
  readonly runtimePolicy?: ProviderAdapterV2RuntimePolicy;
}

const resolveTarget = (input: ProviderAdapterV2OpenSessionInput, target: Target) => ({
  threadId: target.threadId ?? target.providerThread?.appThreadId ?? input.threadId,
  policy: target.runtimePolicy ?? input.runtimePolicy,
});

const makeRuntime = Effect.fn("BetterT3LiveMcp.makeRuntime")(function* (
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
) {
  const host = yield* ProviderHost.ProviderHost;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const live = yield* OpenCodeMcpRuntime.make(host, instanceId, driver);
  const configuration = Effect.fn("BetterT3LiveMcp.configuration")(function* (
    threadId: ThreadId,
    policy: ProviderAdapterV2RuntimePolicy,
  ) {
    const session = yield* mcpSessions.read(threadId);
    return withholdsBetterT3Servers(session, policy)
      ? {}
      : openCodeMcpSessionConfiguration(session?.tools);
  });
  return { host, mcpSessions, live, configuration };
});

/** Lists an OpenCode 1.x session's MCP servers in T3. Returns the call that adds a thread to it. */
export const makeBetterT3LiveMcp = Effect.fn("makeBetterT3LiveMcp")(function* (
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
) {
  const { host, live, configuration } = yield* makeRuntime(instanceId, driver);
  return Effect.fn("BetterT3LiveMcp.openSession")(function* (
    input: ProviderAdapterV2OpenSessionInput,
    server: {
      readonly client: OpencodeClient;
      readonly external: boolean;
      readonly hasT3Mcp: boolean;
    },
  ) {
    const scope = yield* Effect.scope;
    const attach = Effect.fn("BetterT3LiveMcp.attach")(function* (target: Target) {
      const { threadId, policy } = resolveTarget(input, target);
      const directory = policy.cwd ?? input.runtimePolicy.cwd ?? host.paths.cwd;
      const resolveConfiguration: Effect.Effect<Configuration> = server.external
        ? Effect.succeed({})
        : configuration(threadId, policy);
      let configured = yield* resolveConfiguration;
      yield* live
        .attach({
          threadId,
          providerSessionId: input.providerSessionId,
          cwd: directory,
          model: input.modelSelection.model,
          runtimeMode: policy.runtimeMode,
          client: createOpenCode1McpClient(server.client, directory),
          builtInNames: new Set(server.hasT3Mcp ? ["t3-code"] : []),
          configured: () => configured,
          setConfigured: (next) => {
            configured = next;
          },
          resolveConfiguration,
        })
        .pipe(Effect.provideService(Scope.Scope, scope));
    });
    yield* attach(input);
    return attach;
  });
});

interface OpenCode2Session {
  readonly client: () => OpenCodeClient;
  readonly isExternal: () => boolean;
  readonly directoryOf: (threadId: ThreadId) => string | undefined;
  readonly t3ServerName: (threadId: ThreadId) => Effect.Effect<string>;
  readonly userServerPrefix: (threadId: ThreadId) => Effect.Effect<string>;
}

/** The same for OpenCode 2, where servers are registered per directory and re-added every turn. */
export const makeBetterT3LiveMcp2 = Effect.fn("makeBetterT3LiveMcp2")(function* (
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
) {
  const { host, mcpSessions, live, configuration } = yield* makeRuntime(instanceId, driver);
  return Effect.fn("BetterT3LiveMcp2.openSession")(function* (
    input: ProviderAdapterV2OpenSessionInput,
    session: OpenCode2Session,
  ) {
    const scope = yield* Effect.scope;
    const configured = new Map<ThreadId, Configuration>();
    const builtIns = new Map<ThreadId, Set<string>>();
    const policies = new Map<ThreadId, ProviderAdapterV2RuntimePolicy>();
    const prefixed = Effect.fn("BetterT3LiveMcp2.configuration")(function* (
      threadId: ThreadId,
      policy: ProviderAdapterV2RuntimePolicy,
    ) {
      const servers = Object.entries(yield* configuration(threadId, policy));
      if (servers.length === 0) return {};
      const prefix = yield* session.userServerPrefix(threadId);
      return Object.fromEntries(servers.map(([name, config]) => [`${prefix}-${name}`, config]));
    });
    const attach = Effect.fn("BetterT3LiveMcp2.attach")(function* (target: Target) {
      const { threadId, policy } = resolveTarget(input, target);
      policies.set(threadId, policy);
      const builtInNames = builtIns.get(threadId) ?? new Set<string>();
      builtIns.set(threadId, builtInNames);
      const directory = () =>
        session.directoryOf(threadId) ??
        policies.get(threadId)?.cwd ??
        input.runtimePolicy.cwd ??
        host.paths.cwd;
      const client = createOpenCode2McpClient(session.client, directory);
      yield* live
        .attach({
          threadId,
          providerSessionId: input.providerSessionId,
          cwd: directory(),
          model: input.modelSelection.model,
          runtimeMode: policy.runtimeMode,
          client: {
            ...client,
            statuses: client.statuses.pipe(
              Effect.map((statuses) =>
                statuses.filter(
                  ({ name }) =>
                    !name.startsWith("t3-code-") ||
                    builtInNames.has(name) ||
                    Object.hasOwn(configured.get(threadId) ?? {}, name),
                ),
              ),
            ),
          },
          builtInNames,
          configured: () => configured.get(threadId) ?? {},
          setConfigured: (next) => {
            configured.set(threadId, next);
          },
          resolveConfiguration: Effect.suspend(() =>
            prefixed(threadId, policies.get(threadId) ?? policy),
          ),
        })
        .pipe(Effect.provideService(Scope.Scope, scope));
    });
    yield* attach(input);

    return {
      attach,
      /** The thread's MCP session for this turn. */
      prepareTurn: Effect.fn("BetterT3LiveMcp2.prepareTurn")(function* (
        turn: Required<Pick<Target, "threadId" | "runtimePolicy">>,
      ) {
        yield* attach(turn);
        const current = yield* mcpSessions.read(turn.threadId);
        const name = yield* session.t3ServerName(turn.threadId);
        const builtInNames = builtIns.get(turn.threadId);
        if (current !== undefined && !session.isExternal()) builtInNames?.add(name);
        else builtInNames?.delete(name);
        return betterT3TurnSession(current, turn.runtimePolicy);
      }),
      /** Call once OpenCode has the turn's servers. */
      rememberServers: Effect.fn("BetterT3LiveMcp2.rememberServers")(function* (
        turn: Required<Pick<Target, "threadId" | "runtimePolicy">>,
      ) {
        configured.set(turn.threadId, yield* prefixed(turn.threadId, turn.runtimePolicy));
      }),
    };
  });
});

/** Registers a user's server without OpenCode's own OAuth, like a change from T3's settings does. */
export const betterT3UserMcp = (client: OpenCodeClient) => ({
  add: (request: Parameters<OpenCodeClient["mcp"]["add"]>[0]) =>
    client.mcp.add({
      ...request,
      config:
        request.config.type === "local"
          ? new Mcp.LocalConfig({ disabled: false, ...request.config })
          : new Mcp.RemoteConfig({ disabled: false, oauth: false, ...request.config }),
    }),
});
