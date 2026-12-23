import type { ModelSelection, ThreadId } from "@t3tools/contracts";
import { buildChatModeInstructions } from "@t3tools/provider-core/server/chatModeInstructions";
import * as McpProviderSession from "@t3tools/provider-core/server/mcpSession";
import { resolveCodexContextWindowTokens } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { codexManagedMcpConfiguration } from "../../provider/CodexMcpConfiguration.ts";
import type { BetterT3RuntimePolicy } from "./adapterTypes.ts";
import type { BetterT3CodexTurnTools } from "./codexContext.ts";

type McpSession = McpProviderSession.McpProviderSessionConfig;
type CodexConfig = Readonly<Record<string, Schema.Json>>;

const T3_SERVER = "t3-code";

// Read-only workspace tools a Fetch worker may call; the worker prompt names these.
export const CODEX_FETCH_WORKER_T3_TOOLS = [
  "project_knowledge",
  "workspace_find",
  "workspace_read",
  "workspace_context",
];

export const isCodexFetchWorker = (policy: BetterT3RuntimePolicy | undefined) =>
  policy?.commandExecutionPolicy === "deny";

/** A Fetch worker or a Chat turn: the sandbox is read-only and every request to change it is declined. */
export const isCodexReadOnlyTurn = (policy: BetterT3RuntimePolicy | undefined) =>
  isCodexFetchWorker(policy) || policy?.interactionMode === "chat";

interface CodexMcpServers {
  readonly all: ReadonlyArray<string>;
  readonly stdio: ReadonlyArray<string>;
}

const NO_SERVERS: CodexMcpServers = { all: [], stdio: [] };

function codexMcpServers(mcpServers: unknown): CodexMcpServers {
  if (mcpServers === null || typeof mcpServers !== "object") return NO_SERVERS;
  return {
    all: Object.keys(mcpServers),
    // Codex splits config override keys on every dot.
    stdio: Object.entries(mcpServers)
      .filter(
        ([name, server]) =>
          !name.includes(".") &&
          server !== null &&
          typeof server === "object" &&
          typeof Reflect.get(server, "command") === "string",
      )
      .map(([name]) => name),
  };
}

const serversByNames = new WeakMap<object, CodexMcpServers>();

/** Upstream's result leaves servers out that a read-only turn must still switch off. */
export const rememberBetterT3McpServers =
  <Config, Names extends object>(
    upstreamNames: (config: Config) => Names,
    mcpServers: (config: Config) => unknown,
  ) =>
  (config: Config): Names => {
    const names = upstreamNames(config);
    serversByNames.set(names, codexMcpServers(mcpServers(config)));
    return names;
  };

function codexMcpAccess(
  servers: CodexMcpServers,
  session: McpSession | undefined,
  policy: BetterT3RuntimePolicy | undefined,
) {
  const restricted = isCodexReadOnlyTurn(policy) || session?.deepPlan?.phase === "review";
  // A disable override for an absent server creates a transportless entry that Codex rejects.
  const disabled = restricted
    ? servers.all.filter((name) => name !== T3_SERVER)
    : (session?.tools?.disabledServers ?? []).filter((name) => servers.all.includes(name));
  return {
    restricted,
    disabled,
    stdio: restricted ? [] : servers.stdio.filter((name) => !disabled.includes(name)),
    fingerprint: session?.tools?.fingerprint ?? "",
  };
}

export type CodexMcpAccess = ReturnType<typeof codexMcpAccess>;

export interface CodexThreadLoad {
  readonly threadId: ThreadId | null;
  readonly modelSelection: ModelSelection | undefined;
  readonly runtimePolicy: BetterT3RuntimePolicy | undefined;
  readonly mcpAccess: CodexMcpAccess;
  /** The load must switch servers off by name, but Codex did not return its server list. */
  readonly unprotected: boolean;
}

const loads = new WeakMap<object, CodexThreadLoad>();

/** The load a request belongs to, found through the config object made for it. */
export const codexThreadLoad = (params: unknown): CodexThreadLoad | undefined => {
  const config =
    params !== null && typeof params === "object" ? Reflect.get(params, "config") : null;
  return config !== null && typeof config === "object" ? loads.get(config) : undefined;
};

function shellEnvironment(session: McpSession | undefined): CodexConfig {
  if (McpProviderSession.agentEnvironmentForSession(session) === undefined) return {};
  return Object.fromEntries(
    Object.entries(
      McpProviderSession.withAgentEnvironment(
        { PATH: process.env.PATH ?? process.env.Path },
        session,
      ),
    ).flatMap(([name, value]) =>
      name === "PATH_SEPARATOR" || value === undefined
        ? []
        : [[`shell_environment_policy.set.${name}`, value]],
    ),
  );
}

/** Replaces the server table, so no server but T3's own starts for a read-only turn or a review. */
function restrictedServers(
  config: CodexConfig,
  input: {
    readonly session: McpSession | undefined;
    readonly policy: BetterT3RuntimePolicy | undefined;
  },
  disabled: ReadonlyArray<string>,
): CodexConfig {
  const { disabled_tools: _disabledTools, ...t3Server } = (config[`mcp_servers.${T3_SERVER}`] ??
    {}) as Record<string, Schema.Json>;
  return {
    ...Object.fromEntries(
      Object.entries(config).filter(([key]) => !key.startsWith("mcp_servers.")),
    ),
    "features.multi_agent": false,
    mcp_servers: {
      ...Object.fromEntries(disabled.map((name) => [name, { enabled: false }])),
      ...(input.session === undefined
        ? {}
        : {
            [T3_SERVER]: {
              ...t3Server,
              ...(isCodexFetchWorker(input.policy)
                ? {
                    enabled_tools: input.session.capabilities?.has("deep-plan-chat-read")
                      ? [...CODEX_FETCH_WORKER_T3_TOOLS, "t3_thread_read"]
                      : CODEX_FETCH_WORKER_T3_TOOLS,
                  }
                : {}),
            },
          }),
    },
  };
}

function managedServers(
  config: CodexConfig,
  session: McpSession | undefined,
  disabled: ReadonlyArray<string>,
): CodexConfig {
  const isDisabled = (key: string) =>
    disabled.some((name) => key.startsWith(`mcp_servers.${name}.`));
  return {
    ...Object.fromEntries(disabled.map((name) => [`mcp_servers.${name}.enabled`, false])),
    ...codexManagedMcpConfiguration(session?.tools?.legacyServers ?? []),
    ...Object.fromEntries(Object.entries(config).filter(([key]) => !isDisabled(key))),
  };
}

interface CodexThreadParamsInput {
  readonly threadId: ThreadId | null;
  readonly mcpSession: McpSession | undefined;
  readonly modelSelection?: { readonly model: string };
  readonly runtimePolicy?: BetterT3RuntimePolicy;
}

/** Adds the context window, project memory, agent environment and MCP access to a thread's config. */
export const betterT3CodexThreadParams =
  <Input extends CodexThreadParamsInput, Params extends { readonly config: CodexConfig }>(
    upstreamParams: (input: Input) => Params,
    serverNames: (input: Input) => object | undefined,
  ) =>
  (input: Input & { readonly modelSelection?: ModelSelection }): Params => {
    const params = upstreamParams(input);
    const names = serverNames(input);
    const servers = names === undefined ? undefined : serversByNames.get(names);
    const { mcpSession: session, runtimePolicy: policy, modelSelection } = input;
    const mcpAccess = codexMcpAccess(servers ?? NO_SERVERS, session, policy);
    const contextWindow = resolveCodexContextWindowTokens(modelSelection);
    const memoryMode = policy?.projectMemoryMode;
    const config = {
      ...(mcpAccess.restricted
        ? restrictedServers(params.config, { session, policy }, mcpAccess.disabled)
        : managedServers(params.config, session, mcpAccess.disabled)),
      ...(contextWindow === undefined
        ? {}
        : {
            model_context_window: contextWindow,
            model_auto_compact_token_limit_scope: "body_after_prefix",
            model_auto_compact_token_limit: Math.max(1, Math.floor(contextWindow * 0.8)),
          }),
      ...(memoryMode === "project" || memoryMode === "off"
        ? { "memories.use_memories": false, "memories.generate_memories": false }
        : {}),
      ...shellEnvironment(session),
    };
    loads.set(config, {
      threadId: input.threadId,
      modelSelection,
      runtimePolicy: policy,
      mcpAccess,
      unprotected:
        servers === undefined &&
        (mcpAccess.restricted || (session?.tools?.disabledServers?.length ?? 0) > 0),
    });
    return { ...params, config };
  };

/** What a turn's own tools add to Codex's context. */
export const betterT3CodexTurnTools = (
  session: McpSession | undefined,
): BetterT3CodexTurnTools => ({
  vault: session?.capabilities?.has("vault") === true,
  ...(session?.deepPlan === undefined ? {} : { deepPlan: session.deepPlan }),
});

/** Read-only turns ask before every unsafe command, and the adapter declines each request. */
export function betterT3CodexTurnPolicy<Policy extends BetterT3RuntimePolicy>(
  policy: Policy,
): Policy {
  if (!isCodexReadOnlyTurn(policy)) return policy;
  const { approvalPolicy: _approvalPolicy, sandboxPolicy: _sandboxPolicy, ...rest } = policy;
  return { ...rest, runtimeMode: "approval-required" } as Policy;
}

interface CodexTurnStartInput {
  readonly runtimePolicy: BetterT3RuntimePolicy;
  readonly betterT3Tools?: BetterT3CodexTurnTools;
}

interface CodexTurnStartParams {
  readonly collaborationMode?: { readonly settings: object } | null | undefined;
}

/** Codex knows no Chat mode: the turn runs in its default mode with T3's Chat instructions. */
export const betterT3CodexTurnStartParams =
  <Input extends CodexTurnStartInput, Params extends CodexTurnStartParams, E, R>(
    upstreamParams: (input: Input) => Effect.Effect<Params, E, R>,
  ) =>
  (input: Input): Effect.Effect<Params, E, R> => {
    const { interactionMode } = input.runtimePolicy;
    const readOnly = isCodexReadOnlyTurn(input.runtimePolicy);
    const isChat = interactionMode === "chat";
    return upstreamParams({
      ...input,
      runtimePolicy: {
        ...betterT3CodexTurnPolicy(input.runtimePolicy),
        ...(isChat ? { interactionMode: "default" as const } : {}),
      },
      betterT3Tools: {
        ...input.betterT3Tools,
        vault: input.betterT3Tools?.vault === true && !readOnly,
        readOnly,
        interactionMode,
      },
    }).pipe(
      Effect.map((params) =>
        isChat && params.collaborationMode
          ? {
              ...params,
              collaborationMode: {
                ...params.collaborationMode,
                settings: {
                  ...params.collaborationMode.settings,
                  developer_instructions: buildChatModeInstructions("chat"),
                },
              },
            }
          : params,
      ),
    );
  };

/** Whether the loaded thread still has the servers and rules this turn needs. */
export function codexMcpAccessForTurn(input: {
  /** Undefined when Codex did not return its config. */
  readonly config: Readonly<Record<string, unknown>> | undefined;
  readonly session: McpSession | undefined;
  readonly policy: BetterT3RuntimePolicy;
  readonly loaded: CodexMcpAccess | undefined;
}): "unreadable" | "stale" | "current" {
  const { config, session, loaded } = input;
  const access = codexMcpAccess(codexMcpServers(config?.mcp_servers), session, input.policy);
  if (
    config === undefined &&
    (access.restricted || session?.tools?.disabledServers?.length || loaded?.disabled.length)
  ) {
    return "unreadable";
  }
  const isStale =
    (loaded?.restricted ?? false) !== access.restricted ||
    (loaded !== undefined && loaded.fingerprint !== access.fingerprint) ||
    (config !== undefined &&
      (loaded?.stdio.some((name) => !access.stdio.includes(name)) === true ||
        (loaded?.disabled.length ?? 0) !== access.disabled.length ||
        loaded?.disabled.some((name) => !access.disabled.includes(name)) === true));
  return isStale ? "stale" : "current";
}
