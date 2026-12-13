import {
  OrchestratorMcpFailure,
  ProjectKnowledgeError,
  ProjectKnowledgeToolInput,
  ProjectKnowledgeToolResult,
  WorkspaceContextUnavailableError,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { OrchestratorV2 } from "../../../orchestration-v2/Orchestrator.ts";
import { ProjectStoreV2 } from "../../../orchestration-v2/ProjectStore.ts";
import { ProjectKnowledge } from "../../../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryPolicy from "../../../projectMemory/ProjectMemoryPolicy.ts";

const ProjectKnowledgeTool = Tool.make("project_knowledge", {
  description:
    'Find where things live in this workspace. Ask here before creating a file and whenever you do not know where something lives. action "find" takes `query` (keywords) and returns ranked files with reasons and matching lines, the main folders, and saved notes; `path` narrows to a folder. action "place" takes `description` of what you will add and returns up to three folders with example files, the naming pattern and the instruction files that apply. action "map" lists folders below `path` with file counts. Use action "graph" to connect concepts. Supply a query, an exact workspace-relative file, or neither for an overview. Distinct keyword nodes can point to the same file. Edges identify filenames, symbols, mentions, notes and local imports. A related edge links two keywords directly through a note. Import lines refer to the importing file. Follow up on a file to explore its neighbours. Results are leads. Verify them in the files.',
  parameters: ProjectKnowledgeToolInput,
  success: ProjectKnowledgeToolResult,
  failure: Schema.Union([
    OrchestratorMcpFailure,
    Schema.Union([ProjectKnowledgeError, WorkspaceContextUnavailableError]),
  ]),
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    OrchestratorV2,
    ProjectStoreV2,
    ProjectMemoryPolicy.ProjectMemoryPolicy,
    ProjectKnowledge,
  ],
})
  .annotate(Tool.Title, "Find where things live")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hasProjectKnowledgeCapability);

export const ProjectKnowledgeToolkit = Toolkit.make(ProjectKnowledgeTool);
