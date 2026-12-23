import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  isDeepPlanToolForPhase,
  isDeepPlanToolName,
} from "../../mcp/toolkits/deep-plan/toolNames.ts";
import * as ResourceProtection from "../../resourceProtection/SubagentResourceGovernor.ts";
import type { BetterT3TurnInput } from "./adapterTypes.ts";

const CLAUDE_PROVIDER = ProviderDriverKind.make("claudeAgent");

// Claims and messages between a project's chats change nothing in the workspace, so Plan mode
// and read-only sandboxes run them without an approval card.
const COORDINATION_TOOLS: ReadonlySet<string> = new Set([
  "mcp__t3-code__project_agent_list",
  "mcp__t3-code__project_agent_claim",
  "mcp__t3-code__project_agent_send",
  "mcp__t3-code__project_agent_inbox",
]);

type ToolCallOptions = Parameters<CanUseTool>[2];

const deny = (message: string, { toolUseID }: ToolCallOptions): PermissionResult => ({
  behavior: "deny",
  message,
  toolUseID,
});

const allow = (
  toolInput: Parameters<CanUseTool>[1],
  { toolUseID }: ToolCallOptions,
): PermissionResult => ({ behavior: "allow", updatedInput: toolInput, toolUseID });

const cancelledBy = (signal: AbortSignal) =>
  Effect.callback<boolean>((resume) => {
    const abort = () => resume(Effect.succeed(false));
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });

/** The answers to Claude's permission requests that depend on the thread's mode or role. */
export const makeBetterT3ToolPermissions = Effect.fn("makeBetterT3ToolPermissions")(function* (
  instanceId: ProviderInstanceId,
  classifyTool: (toolName: string) => { readonly itemType: string; readonly requestKind: string },
) {
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const resourceGovernor = Option.getOrUndefined(
    yield* Effect.serviceOption(ResourceProtection.SubagentResourceGovernor),
  );

  return {
    /** Refuses a call before its tool item starts. A subagent waits here for free resources. */
    refuse: Effect.fn("BetterT3ToolPermissions.refuse")(function* (
      turnInput: BetterT3TurnInput,
      toolName: string,
      options: ToolCallOptions,
    ) {
      if (turnInput.runtimePolicy.interactionMode === "chat") {
        return deny("Chat mode only reads. Switch to Build to perform work.", options);
      }
      if (toolName !== "Agent" || resourceGovernor === undefined) return undefined;
      const admitted = yield* Effect.raceFirst(
        resourceGovernor.awaitAdmission({
          threadId: turnInput.threadId,
          provider: CLAUDE_PROVIDER,
          providerInstanceId: instanceId,
          configurationKey: ResourceProtection.resourceConfigurationKey([
            CLAUDE_PROVIDER,
            instanceId,
            turnInput.modelSelection,
          ]),
        }),
        cancelledBy(options.signal),
      );
      return admitted && !options.signal.aborted
        ? undefined
        : deny("Subagent execution was cancelled.", options);
    }),

    /** Decides a call without asking the user, or leaves it to the thread's access mode. */
    decide: Effect.fn("BetterT3ToolPermissions.decide")(function* (
      turnInput: BetterT3TurnInput,
      toolName: string,
      toolInput: Parameters<CanUseTool>[1],
      options: ToolCallOptions,
    ) {
      const { appThread, runId, threadId } = turnInput;
      const chatRead = toolName === "mcp__t3-code__t3_thread_read";
      if (
        options.matchedAskRule === undefined &&
        toolName.startsWith("mcp__t3-code__") &&
        (chatRead || isDeepPlanToolName(toolName))
      ) {
        const session = yield* mcpSessions.read(threadId);
        const grant = session?.deepPlan;
        const boundTool =
          grant?.turnId === runId &&
          (isDeepPlanToolForPhase(grant.phase, toolName) ||
            (chatRead && grant.phase === "planning"));
        const explorerChatRead =
          chatRead &&
          appThread.fetchWorker?.deepPlanRunId !== undefined &&
          session?.capabilities?.has("deep-plan-chat-read") === true;
        if (session?.providerInstanceId === instanceId && (boundTool || explorerChatRead)) {
          return allow(toolInput, options);
        }
      }

      const { itemType, requestKind } = classifyTool(toolName);
      // The approval guard accepts every command request from a reviewer.
      if (
        appThread.deepPlanExecution?.phase === "review" &&
        requestKind === "command" &&
        itemType !== "command_execution"
      ) {
        return deny("Deep Plan reviewers can only read files and run shell checks.", options);
      }

      return options.matchedAskRule === undefined && COORDINATION_TOOLS.has(toolName)
        ? allow(toolInput, options)
        : undefined;
    }),
  };
});
