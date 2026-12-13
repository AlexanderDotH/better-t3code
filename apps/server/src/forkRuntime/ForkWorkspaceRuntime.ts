import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../config.ts";
import { McpConfigEngineLive } from "../mcp/McpConfigEngine.ts";
import { McpConfigurationReconcilerLive } from "../mcp/McpConfigurationReconcilerLive.ts";
import { McpRuntimeRegistryLive } from "../mcp/McpRuntimeRegistry.ts";
import * as TurnPromptContext from "../orchestration-v2/TurnPromptContext.ts";
import * as ProjectKnowledge from "../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryPolicy from "../projectMemory/ProjectMemoryPolicy.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as SubagentResourceGovernor from "../resourceProtection/SubagentResourceGovernor.ts";
import { SkillEngineLive } from "../skills/Layers/SkillEngine.ts";
import * as WorkspaceContext from "../workspace/WorkspaceContext.ts";
import { WorkspaceSearchIndexMap } from "../workspace/WorkspaceSearchIndex.ts";

export const resourceProtectionLayer = SubagentResourceGovernor.layerLive;

const memory = Layer.unwrap(
  Effect.map(ServerConfig, (config) => ProjectMemoryStore.layer({ t3Home: config.baseDir })),
);
export const mcpConfigurationLayer = McpConfigEngineLive.pipe(
  Layer.provideMerge(
    McpConfigurationReconcilerLive.pipe(Layer.provideMerge(McpRuntimeRegistryLive)),
  ),
);
const skills = SkillEngineLive.pipe(Layer.provideMerge(mcpConfigurationLayer));
// Built below the orchestration runtime, so nothing in it may require OrchestratorV2.
export const turnPromptContextLayer = TurnPromptContext.layer.pipe(
  Layer.provide(Layer.mergeAll(skills, memory)),
);
// The same map reference as WorkspaceEntries', so both share one index and watcher per root.
const projectKnowledge = ProjectKnowledge.layer.pipe(
  Layer.provide(WorkspaceSearchIndexMap.layer),
  Layer.provideMerge(memory),
);

export const layer = Layer.mergeAll(
  skills,
  projectKnowledge,
  ProjectMemoryPolicy.layer,
  memory,
).pipe(Layer.provideMerge(WorkspaceContext.layer), Layer.provideMerge(resourceProtectionLayer));
