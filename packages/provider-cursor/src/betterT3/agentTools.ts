import type { AgentOptions, McpServerConfig } from "@cursor/sdk";
import type { ServerProviderSkill } from "@t3tools/contracts";
import { toClaudeMcpServers } from "@t3tools/provider-core/server/mcpConfiguration";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import type { ProviderAdapterV2RuntimePolicy } from "@t3tools/provider-core/server/ProviderAdapter";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import * as Effect from "effect/Effect";

type Session = McpProviderSessionConfig | undefined;
type Servers = Record<string, McpServerConfig>;

const READ_ONLY_TOOLS = ["read", "glob", "grep", "ls"] as const;

const RESTRICTED_TOOLS = {
  "read-only-worker": READ_ONLY_TOOLS,
  // Chat attaches only T3's server, which refuses a chat thread's writes itself.
  chat: [...READ_ONLY_TOOLS, "webSearch", "webFetch", "mcp"],
  reviewer: [...READ_ONLY_TOOLS, "mcp"],
} as const;

/** Cursor raises no approval requests, so only its toolset can keep a reviewer from editing. */
const toolPolicy = (policy: ProviderAdapterV2RuntimePolicy, session: Session) => {
  if (policy.commandExecutionPolicy === "deny") return "read-only-worker";
  if (policy.interactionMode === "chat") return "chat";
  return session?.deepPlan?.phase === "review" ? "reviewer" : "agent";
};

export const withBetterT3ToolPolicy =
  <Input extends { readonly runtimePolicy: ProviderAdapterV2RuntimePolicy }>(
    makeOptions: (input: Input) => AgentOptions,
  ) =>
  (input: Input & { readonly mcpSession?: Session }): AgentOptions => {
    const options = makeOptions(input);
    const policy = toolPolicy(input.runtimePolicy, input.mcpSession);
    return policy === "agent"
      ? options
      : {
          ...options,
          tools: [...RESTRICTED_TOOLS[policy]],
          local: { ...options.local, settingSources: [] },
        };
  };

export type BetterT3AgentTools = ReturnType<typeof betterT3AgentTools>;

/** An agent keeps the tools and servers it was opened with; a new `key` needs a new agent. */
export const betterT3AgentTools = (policy: ProviderAdapterV2RuntimePolicy, opened: Session) => {
  const tools = toolPolicy(policy, opened);
  const allowsServers = tools === "agent";
  return {
    key: `${tools}:${opened?.tools?.fingerprint ?? ""}`,
    mcpServers: (
      upstreamServers: (session: Session) => Servers | undefined,
      session: Session,
    ): Servers | undefined => {
      if (session?.tools === undefined) return upstreamServers(session);
      return allowsServers
        ? {
            ...toClaudeMcpServers(session.tools.legacyServers ?? []),
            ...upstreamServers(session),
          }
        : upstreamServers({ ...session, tools: { ...session.tools, servers: [] } });
    },
    workspaceServers: <E, R>(servers: Effect.Effect<Servers, E, R>) =>
      allowsServers ? servers : Effect.succeed<Servers>({}),
  };
};

export const dropBetterT3DisabledServers = (servers: Servers, session: Session) => {
  for (const name of session?.tools?.disabledServers ?? []) delete servers[name];
};

export const betterT3EnabledSkills = (
  skills: ReadonlyMap<string, ServerProviderSkill>,
  disabled: ReadonlyArray<string>,
) =>
  disabled.length === 0
    ? skills
    : new Map([...skills].filter(([name]) => !isSkillDisabled(disabled, name)));

export const betterT3DeepPlan = (
  session: Session,
  t3Servers: Servers | undefined,
  policy: ProviderAdapterV2RuntimePolicy,
) =>
  t3Servers !== undefined && policy.interactionMode !== "chat" ? (session?.deepPlan ?? null) : null;
