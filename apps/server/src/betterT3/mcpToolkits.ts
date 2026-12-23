import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type { McpServer } from "effect/ai";

import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import type * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpInvocationPolicy from "../mcp/McpInvocationPolicy.ts";
import * as AgentUiHandlers from "../mcp/toolkits/agent-ui/handlers.ts";
import { AgentUiToolkit } from "../mcp/toolkits/agent-ui/tools.ts";
import { CoordinationToolkitHandlersLive } from "../mcp/toolkits/coordination/handlers.ts";
import { CoordinationToolkit } from "../mcp/toolkits/coordination/tools.ts";
import { DeepPlanToolkitHandlersLive } from "../mcp/toolkits/deep-plan/handlers.ts";
import { DeepPlanToolkit } from "../mcp/toolkits/deep-plan/tools.ts";
import * as ExtensionsHandlers from "../mcp/toolkits/extensions/handlers.ts";
import { ExtensionsToolkit } from "../mcp/toolkits/extensions/tools.ts";
import { ProjectKnowledgeToolkitHandlersLive } from "../mcp/toolkits/project-knowledge/handlers.ts";
import { ProjectKnowledgeToolkit } from "../mcp/toolkits/project-knowledge/tools.ts";
import { ProjectMemoryToolkitHandlersLive } from "../mcp/toolkits/project-memory/handlers.ts";
import { ProjectMemoryToolkit } from "../mcp/toolkits/project-memory/tools.ts";
import { GeneralSubagentToolkitHandlersLive } from "../mcp/toolkits/subagents/handlers.ts";
import { GeneralSubagentToolkit } from "../mcp/toolkits/subagents/tools.ts";
import { ThreadContextToolkitHandlersLive } from "../mcp/toolkits/thread-context/handlers.ts";
import { ThreadContextToolkit } from "../mcp/toolkits/thread-context/tools.ts";
import * as VaultHandlers from "../mcp/toolkits/vault/handlers.ts";
import { VaultToolkit } from "../mcp/toolkits/vault/tools.ts";
import {
  WorkspaceEditToolkitHandlersLive,
  WorkspaceToolkitHandlersLive,
} from "../mcp/toolkits/workspace/handlers.ts";
import { WorkspaceEditToolkit, WorkspaceToolkit } from "../mcp/toolkits/workspace/tools.ts";
import * as PlanModeTool from "./planModeTool.ts";

/** Takes upstream's registration as a value: its file builds the tool list from this one while it loads. */
export const layerBetterT3Toolkits = (register: typeof McpHttpServer.toolkitRegistration) =>
  Layer.mergeAll(
    register(VaultToolkit, VaultHandlers.layer),
    register(DeepPlanToolkit, DeepPlanToolkitHandlersLive),
    register(GeneralSubagentToolkit, GeneralSubagentToolkitHandlersLive),
    register(CoordinationToolkit, CoordinationToolkitHandlersLive),
    register(ProjectMemoryToolkit, ProjectMemoryToolkitHandlersLive),
    register(ThreadContextToolkit, ThreadContextToolkitHandlersLive),
    register(ProjectKnowledgeToolkit, ProjectKnowledgeToolkitHandlersLive),
    register(WorkspaceEditToolkit, WorkspaceEditToolkitHandlersLive),
    register(WorkspaceToolkit, WorkspaceToolkitHandlersLive),
    register(ExtensionsToolkit, ExtensionsHandlers.layer),
    register(PlanModeTool.PlanModeToolkit, PlanModeTool.layer),
    register(AgentUiToolkit, AgentUiHandlers.layer).pipe(Layer.provide(HtmlRender.layer)),
  );

/** Whether the policy for chat mode, Deep Plan and workers lets the calling request use a tool. */
export const allowsTool = (name: string) => {
  const fiber = Fiber.getCurrent();
  const scope =
    fiber && Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
  return McpInvocationPolicy.denial(scope, name) === undefined;
};

/** The same policy as a check on every list and call request. */
export const isToolRequestAllowed: McpServer.visibility.Check<never, never> = (request) =>
  Effect.withFiber((fiber) => {
    if (request.method !== "tools/list" && request.method !== "tools/call")
      return Effect.succeed(true);
    const scope = Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext);
    return Effect.succeed(
      McpInvocationPolicy.denial(scope, request.target, request.payload) === undefined,
    );
  });
