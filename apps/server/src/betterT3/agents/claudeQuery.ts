import type {
  Options as ClaudeQueryOptions,
  PermissionMode,
  Settings as ClaudeSdkSettings,
} from "@anthropic-ai/claude-agent-sdk";
import type { ModelSelection, ProviderInteractionMode, ThreadId } from "@t3tools/contracts";
import {
  buildDeepPlanInstructions,
  type DeepPlanInstructionContext,
} from "@t3tools/provider-core/server/deepPlanInstructions";
import { toClaudeMcpServers } from "@t3tools/provider-core/server/mcpConfiguration";
import type { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import {
  EMPTY_MCP_PROVIDER_SESSION_TOOLS,
  type McpProviderSessionConfig,
  withAgentDeviceEnvironment,
} from "@t3tools/provider-core/server/mcpSession";
import { T3_CODE_VAULT_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH } from "@t3tools/provider-core/server/orchestrationInstructions";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import * as Effect from "effect/Effect";

import {
  compileClaudeModelSelection,
  type CompiledClaudeModelSelection,
} from "../../claudeModelOptions.ts";
import { deepPlanToolNamesForPhase } from "../../mcp/toolkits/deep-plan/toolNames.ts";
import type { ClaudeAgentSdkQueryOptions } from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import type { ClaudeModelCatalog } from "../../provider/ClaudeModelCatalog.ts";
import type { ClaudeGatewayModelProfile } from "../../provider/Drivers/ClaudeGatewayCatalog.ts";
import type { BetterT3RuntimePolicy, BetterT3TurnInput } from "./adapterTypes.ts";

export type BetterT3ResolveGatewayProfile = (
  model: string,
) => ClaudeGatewayModelProfile | undefined;

/** Compiles a selection with what the instance's gateway reports about its model. */
export const betterT3CompileSelection =
  (
    currentCatalog: () => ClaudeModelCatalog,
    resolveProfile: BetterT3ResolveGatewayProfile | undefined,
  ) =>
  (selection: ModelSelection, catalog = currentCatalog()) =>
    compileClaudeModelSelection(selection, catalog, resolveProfile?.(selection.model));

/** Chat and Fetch only read, whatever access the thread has. */
export const betterT3ReadOnlyQueryPolicy = (
  runtimePolicy: BetterT3RuntimePolicy,
  readTools: ReadonlyArray<string>,
) => {
  const deniesCommands = runtimePolicy.commandExecutionPolicy === "deny";
  if (runtimePolicy.interactionMode !== "chat" && !deniesCommands) return undefined;
  const tools = deniesCommands ? readTools : [...readTools, "WebSearch", "WebFetch"];
  return {
    permissionMode: "dontAsk" as const,
    tools,
    allowedTools: tools,
    installPermissionCallback: true,
  };
};

interface ClaudeMcpOverridesInput {
  readonly mcpSession: McpProviderSessionConfig | undefined;
  readonly readOnlySandbox: boolean;
  readonly allowedTools?: ReadonlyArray<string>;
}

interface ClaudeMcpOverrides {
  readonly allowedTools?: ReadonlyArray<string>;
  readonly mcpServers?: ClaudeQueryOptions["mcpServers"];
  readonly sdkSettings?: ClaudeSdkSettings;
}

export type BetterT3ClaudeMcpOverrides = ClaudeMcpOverrides & {
  readonly deepPlanInstructions?: string;
};

const t3ToolName = (tool: string) => `mcp__t3-code__${tool}`;

/** Adds the thread's managed servers, switched-off servers and Deep Plan tools. */
export const betterT3ClaudeMcpOverrides =
  (upstreamOverrides: (input: ClaudeMcpOverridesInput) => ClaudeMcpOverrides) =>
  (input: ClaudeMcpOverridesInput): BetterT3ClaudeMcpOverrides => {
    const session = input.mcpSession;
    if (session === undefined) return upstreamOverrides(input);
    const { deepPlan } = session;
    const tools = session.tools ?? EMPTY_MCP_PROVIDER_SESSION_TOOLS;
    const withholdsServers = input.readOnlySandbox || deepPlan?.phase === "review";
    const overrides = upstreamOverrides(
      withholdsServers
        ? { ...input, mcpSession: { ...session, tools: { ...tools, servers: [] } } }
        : input,
    );
    const readsChats =
      session.capabilities?.has("deep-plan-chat-read") === true || deepPlan?.phase === "planning";
    const readOnlyTools = input.readOnlySandbox
      ? [
          ...(readsChats ? ["t3_thread_read"] : []),
          ...(deepPlan === undefined ? [] : deepPlanToolNamesForPhase(deepPlan.phase)),
        ].map(t3ToolName)
      : [];
    return {
      ...overrides,
      allowedTools: [...new Set([...(overrides.allowedTools ?? []), ...readOnlyTools])],
      mcpServers: {
        ...(withholdsServers ? {} : toClaudeMcpServers(tools.legacyServers ?? [])),
        ...overrides.mcpServers,
      },
      ...(tools.disabledServers?.length
        ? {
            sdkSettings: {
              deniedMcpServers: tools.disabledServers.map((serverName) => ({ serverName })),
              ...overrides.sdkSettings,
            },
          }
        : {}),
      ...(deepPlan === undefined
        ? {}
        : { deepPlanInstructions: buildDeepPlanInstructions(deepPlan) }),
    };
  };

/** A query keeps the Deep Plan role it started with, so another role needs a new query. */
export const betterT3ClaudeQueryPolicyKey =
  <Policy, Workspace>(
    upstreamKey: (policy: Policy, overrides: ClaudeMcpOverrides, workspace?: Workspace) => string,
  ) =>
  (
    policy: Policy,
    overrides: BetterT3ClaudeMcpOverrides,
    workspace?: Workspace,
    deepPlan?: DeepPlanInstructionContext,
  ): string =>
    JSON.stringify([
      upstreamKey(policy, overrides, workspace),
      deepPlan === undefined ? overrides.deepPlanInstructions : buildDeepPlanInstructions(deepPlan),
    ]);

/** Leaves out the skills the thread has switched off. */
export const betterT3EnabledSkills =
  (mcpSessions: McpProviderSessions["Service"], threadId: ThreadId) =>
  <Skill, E, R>(skills: Effect.Effect<Map<string, Skill>, E, R>) =>
    Effect.flatMap(mcpSessions.read(threadId), (session) => {
      const disabled = session?.tools?.disabledSkills ?? [];
      return Effect.map(
        skills,
        (found) => new Map([...found].filter(([name]) => !isSkillDisabled(disabled, name))),
      );
    });

export interface BetterT3ClaudeQueryInput {
  /** The thread's T3 MCP session, for the variables its shell commands get. */
  readonly agentSession?: McpProviderSessionConfig | undefined;
  readonly deepPlan?: DeepPlanInstructionContext | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
  readonly restrictMcp?: boolean;
  /** The thread's T3 MCP session holds the `vault` capability. */
  readonly vaultToolsAvailable?: boolean;
}

export const betterT3VaultInstructions = (input: BetterT3ClaudeQueryInput) =>
  input.vaultToolsAvailable === true
    ? `\n${T3_CODE_VAULT_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH}\n`
    : "";

/** Chat, Fetch and review threads get only what T3 Code passes: no settings files, plugins or launch arguments. */
export const betterT3ClaudeQueryOptions = (
  upstreamOptions: ClaudeAgentSdkQueryOptions,
  input: BetterT3ClaudeQueryInput & { readonly permissionMode?: PermissionMode },
): ClaudeAgentSdkQueryOptions => {
  const options =
    upstreamOptions.env === undefined
      ? upstreamOptions
      : {
          ...upstreamOptions,
          env: withAgentDeviceEnvironment(upstreamOptions.env, input.agentSession),
        };
  if (input.restrictMcp !== true && input.interactionMode !== "chat") return options;
  const {
    allowDangerouslySkipPermissions: _skipPermissions,
    plugins: _plugins,
    extraArgs: _extraArgs,
    ...restricted
  } = options;
  return {
    ...restricted,
    strictMcpConfig: true,
    settingSources: [],
    permissionMode: input.permissionMode ?? "dontAsk",
  };
};

export const betterT3RestrictsClaude = (
  { runtimePolicy }: BetterT3TurnInput,
  mcpSession: McpProviderSessionConfig | undefined,
) =>
  runtimePolicy.interactionMode === "chat" ||
  runtimePolicy.commandExecutionPolicy === "deny" ||
  mcpSession?.deepPlan?.phase === "review";

// Deny rules beat allow rules from the user's settings, which would skip canUseTool.
const CLAUDE_FILE_EDIT_TOOLS = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

/** What the turn's thread adds to the input of its Claude query. */
export const betterT3ClaudeTurnQuery = (
  turnInput: BetterT3TurnInput,
  mcpSession: McpProviderSessionConfig | undefined,
  compiledSelection: CompiledClaudeModelSelection,
) => ({
  compiledSelection,
  agentSession: mcpSession,
  deepPlan: mcpSession?.deepPlan,
  interactionMode: turnInput.runtimePolicy.interactionMode,
  restrictMcp: betterT3RestrictsClaude(turnInput, mcpSession),
  vaultToolsAvailable: mcpSession?.capabilities?.has("vault") === true,
  ...(turnInput.appThread.deepPlanExecution?.phase === "review"
    ? { disallowedTools: CLAUDE_FILE_EDIT_TOOLS }
    : {}),
});
