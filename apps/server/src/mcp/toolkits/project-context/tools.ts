import { OrchestratorMcpFailure } from "@t3tools/contracts";
import {
  ProjectContextInput,
  ProjectIndexOperationError,
  ProjectIndexQueryResultV1,
  WorkspaceContextUnavailableError,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import * as ProjectContextQuery from "../../../projectIndexing/query/ProjectContextQuery.ts";

const ProjectContextTool = Tool.make("project_context", {
  description:
    "Query the authenticated worktree. Start with task and the user's request in text. Use overview, architecture, feature, search, similar, tests, conventions, history, changes (optional gitRef) or gaps. For entity, callers, callees and impact supply entityId. Use trace with entityId and optional targetEntityId to follow directed paths. Task and impact include graph evidence by default. Set includeGraph to request it elsewhere. Task scopes narrow initial matches. Check freshness and provenance. Static calls and inferred associations do not prove execution. Follow nextCursor within this revision. Default 6000 tokens, maximum 24000 including metadata. Verify source and AGENTS.md with workspace_read. If unavailable use workspace_find and workspace_read. No model calls or file changes.",
  parameters: ProjectContextInput,
  success: ProjectIndexQueryResultV1,
  failure: Schema.Union([
    OrchestratorMcpFailure,
    Schema.Union([ProjectIndexOperationError, WorkspaceContextUnavailableError]),
  ]),
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    OrchestratorV2,
    ProjectContextQuery.ProjectContextQuery,
  ],
})
  .annotate(Tool.Title, "Read indexed project context")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasThreadCapability("workspace"));

export const ProjectContextToolkit = Toolkit.make(ProjectContextTool);
