import {
  ProjectKnowledgeError,
  type ProjectKnowledgeToolInput,
  type ProjectKnowledgeToolResult,
  type WorkspaceContextUnavailableError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { resolveWorkspaceMcpScope } from "../../WorkspaceMcpScope.ts";
import type { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import type { ProjectStoreV2 } from "../../../orchestration-v2/ProjectStore.ts";
import {
  ProjectKnowledge,
  type ProjectKnowledgeWorkspace,
} from "../../../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryPolicy from "../../../projectMemory/ProjectMemoryPolicy.ts";
import { ProjectKnowledgeToolkit } from "./tools.ts";

export const invokeProjectKnowledge = Effect.fn("ProjectKnowledgeToolkit.invoke")(function* (
  input: ProjectKnowledgeToolInput,
): Effect.fn.Return<
  ProjectKnowledgeToolResult,
  ProjectKnowledgeError | WorkspaceContextUnavailableError,
  | McpInvocationContext.McpInvocationContext
  | OrchestratorV2
  | ProjectStoreV2
  | ProjectMemoryPolicy.ProjectMemoryPolicy
  | ProjectKnowledge
> {
  const invocation = yield* McpInvocationContext.requireWorkspaceMcpCapability();
  if (invocation.projectKnowledgeEnabled === false) {
    return yield* new ProjectKnowledgeError({
      reason: "disabled",
      detail: "Project knowledge is switched off on this environment.",
    });
  }
  const context = yield* resolveWorkspaceMcpScope(invocation.threadId);
  const access = yield* (yield* ProjectMemoryPolicy.ProjectMemoryPolicy)
    .resolve({
      threadId: invocation.threadId,
      ...(invocation.ownerThreadId === undefined
        ? {}
        : { ownerThreadId: invocation.ownerThreadId }),
      providerSessionId: invocation.providerSessionId,
      providerInstanceId: invocation.providerInstanceId,
    })
    .pipe(Effect.mapError(() => new ProjectKnowledgeError({ reason: "workspace_unavailable" })));
  const workspace: ProjectKnowledgeWorkspace = {
    workspaceRoot: context.workspaceRoot,
    memory: {
      projectId: context.thread.projectId,
      workspaceRoot: context.project.workspaceRoot,
      threadId: invocation.threadId,
      actor: access.actor,
    },
  };
  const knowledge = yield* ProjectKnowledge;
  switch (input.action) {
    case "find": {
      const { action, ...query } = input;
      return { action, result: yield* knowledge.find(workspace, query) };
    }
    case "place": {
      const { action, ...query } = input;
      return { action, result: yield* knowledge.place(workspace, query) };
    }
    case "map": {
      const { action, ...query } = input;
      return { action, result: yield* knowledge.map(workspace, query) };
    }
    case "graph": {
      const { action, ...query } = input;
      return { action, result: yield* knowledge.graph(workspace, query) };
    }
  }
});

export const ProjectKnowledgeToolkitHandlersLive = McpToolAccess.toLayer(ProjectKnowledgeToolkit, {
  project_knowledge: McpToolAccess.readsAsCaller(invokeProjectKnowledge),
});
