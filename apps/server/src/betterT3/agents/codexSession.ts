import {
  type ModelSelection,
  ProviderDriverKind,
  type ProviderInstanceId,
  RuntimeSessionId,
  type ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import { ProviderAdapterProtocolError } from "@t3tools/provider-core/server/ProviderAdapter";
import { resolveCodexPersistentOverride } from "@t3tools/shared/model";
import type * as CodexClient from "effect-codex-app-server/client";
import * as CodexErrors from "effect-codex-app-server/errors";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type { ServerConfig } from "../../config.ts";
import { McpRuntimeRegistry } from "../../mcp/McpRuntimeRegistry.ts";
import { makeCodexMcpRuntimeV2 } from "../../provider/CodexMcpRuntimeV2.ts";
import { writeCodexPersistentCatalog } from "../../provider/CodexPersistentMode.ts";
import { providerMcpInventory } from "../../provider/ProviderMcpInventory.ts";
import type {
  BetterT3OpenSessionInput,
  BetterT3RuntimePolicy,
  BetterT3SessionRuntime,
  BetterT3TurnInput,
} from "./adapterTypes.ts";
import {
  type CodexMcpAccess,
  codexMcpAccessForTurn,
  type CodexThreadLoad,
  codexThreadLoad,
} from "./codexThread.ts";

type Client = CodexClient.CodexAppServerClient["Service"];
type RawRequest = Client["raw"]["request"];

const CODEX = ProviderDriverKind.make("codex");
const decodeCodexHome = Schema.decodeUnknownOption(Schema.Struct({ codexHome: Schema.String }));
const decodeStatus = Schema.decodeUnknownOption(Schema.Struct({ status: Schema.String }));
const decodeThreadId = Schema.decodeUnknownOption(Schema.Struct({ threadId: Schema.String }));
const decodeLoadedThread = Schema.decodeUnknownOption(
  Schema.Struct({ thread: Schema.Struct({ id: Schema.String }) }),
);

/**
 * Codex keeps a thread's config from its first load until the thread is unloaded, so the servers a
 * thread was loaded with are remembered per native thread. All loads go through the app-server
 * client, which is why this watches the client instead of the adapter's load sites.
 */
export const makeBetterT3Codex = Effect.fn("makeBetterT3Codex")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly fileSystem: FileSystem.FileSystem;
  readonly serverConfig: ServerConfig["Service"];
}) {
  const { instanceId, fileSystem, serverConfig } = options;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const registry = Option.getOrUndefined(yield* Effect.serviceOption(McpRuntimeRegistry));
  const path = yield* Path.Path;
  const adapterScope = yield* Effect.scope;
  const liveMcp = makeCodexMcpRuntimeV2(instanceId, registry);
  let isRegistered = false;

  const openSession = Effect.fn("BetterT3Codex.openSession")(function* (
    session: BetterT3OpenSessionInput,
  ) {
    const scope = yield* Scope.Scope;
    if (registry && !isRegistered) {
      yield* registry
        .registerAdapter(instanceId, {
          capabilities: { mcp: "sessionConfig" },
          mcpRuntime: liveMcp.adapter,
        })
        .pipe(Effect.provideService(Scope.Scope, adapterScope));
      isRegistered = true;
    }
    const owner = Symbol();
    yield* Effect.addFinalizer(() => liveMcp.release(owner));

    const accessByThread = new Map<string, CodexMcpAccess>();
    const closingThreads = new Set<string>();
    let codexHome: string | undefined;
    let configFailure: CodexErrors.CodexAppServerError | undefined;
    let live = { createdAt: yield* DateTime.now, isRunning: Effect.succeed(false) };

    const bindLiveMcp = Effect.fn("BetterT3Codex.bindLiveMcp")(function* (input: {
      readonly client: Client;
      readonly threadId: ThreadId;
      readonly nativeThreadId: string;
      readonly policy: BetterT3RuntimePolicy;
      readonly selection: ModelSelection;
    }) {
      const mcpSession = yield* mcpSessions.read(input.threadId);
      yield* liveMcp.bind({
        owner,
        target: {
          providerInstanceId: instanceId,
          threadId: input.threadId,
          runtimeSessionId: RuntimeSessionId.make(session.providerSessionId),
        },
        nativeThreadId: input.nativeThreadId,
        cwd: input.policy.cwd ?? serverConfig.cwd,
        model: input.selection.model,
        runtimePolicy: input.policy,
        client: input.client,
        isRunning: live.isRunning,
        configuredServers: providerMcpInventory(mcpSession),
        builtInExpected: mcpSession !== undefined,
        createdAt: live.createdAt,
      });
    });

    const modelCatalogPath = Effect.fn("BetterT3Codex.modelCatalogPath")(function* (
      selection: ModelSelection | undefined,
    ) {
      const override = resolveCodexPersistentOverride(selection);
      if (selection === undefined || override === undefined || codexHome === undefined) {
        return undefined;
      }
      return yield* writeCodexPersistentCatalog({
        codexHome,
        directory: path.join(serverConfig.stateDir, "codex-model-catalogs"),
        instanceId,
        model: selection.model,
        override,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      );
    });

    const prepareLoad = Effect.fnUntraced(function* <Payload>(
      load: CodexThreadLoad,
      payload: Payload,
    ) {
      if (load.unprotected) {
        return yield* (
          configFailure ??
          CodexErrors.CodexAppServerRequestError.internalError(
            "Codex did not return its MCP servers.",
          )
        );
      }
      const catalog = yield* modelCatalogPath(load.modelSelection);
      return catalog === undefined
        ? payload
        : {
            ...payload,
            config: {
              ...(payload as { readonly config: object }).config,
              model_catalog_json: catalog,
            },
          };
    });

    const finishLoad = Effect.fnUntraced(function* (
      client: Client,
      method: string,
      load: CodexThreadLoad,
      nativeThreadId: string,
    ) {
      const previous = accessByThread.get(nativeThreadId);
      accessByThread.set(
        nativeThreadId,
        previous
          ? {
              ...previous,
              stdio: [...new Set([...previous.stdio, ...load.mcpAccess.stdio])],
            }
          : load.mcpAccess,
      );
      if (method === "thread/fork" || load.threadId === null || !load.runtimePolicy) return;
      yield* bindLiveMcp({
        client,
        threadId: load.threadId,
        nativeThreadId,
        policy: load.runtimePolicy,
        selection: load.modelSelection ?? session.modelSelection,
      });
    });

    const watchClient = Effect.fnUntraced(function* <C extends Client>(client: C) {
      const watch =
        (send: RawRequest): RawRequest =>
        (method, payload) => {
          const requestedThreadId = Option.getOrUndefined(decodeThreadId(payload))?.threadId ?? "";
          const load = codexThreadLoad(payload);
          if (load !== undefined) {
            return prepareLoad(load, payload).pipe(
              Effect.flatMap((prepared) => send(method, prepared)),
              Effect.tap((response) => {
                const loadedThreadId =
                  method === "thread/resume"
                    ? requestedThreadId
                    : Option.getOrUndefined(decodeLoadedThread(response))?.thread.id;
                return loadedThreadId === undefined
                  ? Effect.void
                  : finishLoad(watched, method, load, loadedThreadId);
              }),
            );
          }
          switch (method) {
            case "initialize":
              return send(method, payload).pipe(
                Effect.tap((response) =>
                  Effect.sync(() => {
                    codexHome = Option.getOrUndefined(decodeCodexHome(response))?.codexHome;
                  }),
                ),
              );
            case "config/read":
              return send(method, payload).pipe(
                Effect.tapError((cause) => Effect.sync(() => (configFailure = cause))),
              );
            case "thread/archive":
              return send(method, payload).pipe(
                Effect.tap(() => Effect.sync(() => accessByThread.delete(requestedThreadId))),
              );
            case "thread/unsubscribe":
              return Effect.suspend(() => {
                const wasClosing = closingThreads.has(requestedThreadId);
                closingThreads.add(requestedThreadId);
                return send(method, payload).pipe(
                  Effect.tap((response) =>
                    Effect.sync(() => {
                      const status = Option.getOrUndefined(decodeStatus(response))?.status;
                      if (status !== "notLoaded" && (status !== "notSubscribed" || wasClosing))
                        return;
                      closingThreads.delete(requestedThreadId);
                      accessByThread.delete(requestedThreadId);
                    }),
                  ),
                );
              });
            default:
              return send(method, payload);
          }
        };
      const watched: C = {
        ...client,
        request: watch(client.request as RawRequest) as C["request"],
        raw: { ...client.raw, request: watch(client.raw.request) },
      };
      yield* client.handleServerNotification("thread/closed", ({ threadId }) =>
        Effect.sync(() => {
          closingThreads.delete(threadId);
          accessByThread.delete(threadId);
        }),
      );
      // Status refreshes make RPC calls, so they must leave the protocol reader free.
      yield* client.handleServerNotification("mcpServer/startupStatus/updated", (payload) =>
        liveMcp
          .observe(watched, "mcpServer/startupStatus/updated", payload)
          .pipe(Effect.forkIn(scope), Effect.asVoid),
      );
      yield* client.handleServerNotification("mcpServer/oauthLogin/completed", (payload) =>
        liveMcp
          .observe(watched, "mcpServer/oauthLogin/completed", payload)
          .pipe(Effect.forkIn(scope), Effect.asVoid),
      );
      return watched;
    });

    return {
      openClient:
        <Input, C extends Client, E, R>(factory: {
          readonly open: (input: Input) => Effect.Effect<C, E, R>;
        }) =>
        (input: Input) =>
          factory.open(input).pipe(Effect.flatMap(watchClient)),
      bindTurn: (client: Client, nativeThreadId: string, turn: BetterT3TurnInput) =>
        bindLiveMcp({
          client,
          threadId: turn.threadId,
          nativeThreadId,
          policy: turn.runtimePolicy,
          selection: turn.modelSelection,
        }),
      /** An in-place resume keeps the first load's servers, so a change needs a fresh load. */
      mustReloadForTurn: Effect.fn("BetterT3Codex.mustReloadForTurn")(function* (
        nativeThreadId: string,
        turn: BetterT3TurnInput,
        mcpSession: McpProviderSessionConfig | undefined,
        config: Readonly<Record<string, unknown>> | undefined,
      ) {
        const access = codexMcpAccessForTurn({
          config,
          session: mcpSession,
          policy: turn.runtimePolicy,
          loaded: accessByThread.get(nativeThreadId),
        });
        if (access === "unreadable") {
          return yield* new ProviderAdapterProtocolError({
            driver: CODEX,
            detail: "Codex MCP configuration could not be read for this protected turn.",
          });
        }
        return access === "stale";
      }),
      forgetThread: (nativeThreadId: string) => accessByThread.delete(nativeThreadId),
      runtime: (
        runtime: BetterT3SessionRuntime,
        isRunning: Effect.Effect<boolean>,
      ): BetterT3SessionRuntime => {
        live = { createdAt: runtime.providerSession.createdAt, isRunning };
        return {
          ...runtime,
          get providerSession() {
            return runtime.providerSession;
          },
          resumeThread: (input) =>
            runtime.resumeThread({
              ...input,
              runtimePolicy: input.runtimePolicy ?? session.runtimePolicy,
            }),
        };
      },
    };
  });

  return { openSession };
});
