import * as Projection from "./ProjectGraphProjection.ts";
import { KnowledgeGraphRepositoryKvLive } from "../../knowledge-graph/persistence/KnowledgeGraphKvRepository.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as Intelligence from "./ProjectIntelligence.ts";
import * as Semantic from "../semantic/ProjectIntelligenceSemantic.ts";
import { McpConfigEngineLive } from "../../mcp/McpConfigEngine.ts";
import { McpConfigurationReconcilerLive } from "../../mcp/McpConfigurationReconcilerLive.ts";
import { McpRuntimeRegistryLive } from "../../mcp/McpRuntimeRegistry.ts";
import { SkillEngineLive } from "../../skills/Layers/SkillEngine.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../config.ts";
import * as DecisionGeneration from "../../decisionGeneration/DecisionGeneration.ts";
import * as TurnPromptContext from "../../orchestration-v2/TurnPromptContext.ts";
import * as KnowledgeGraphLive from "../../knowledge-graph/KnowledgeGraphLive.ts";
import * as KnowledgeGraphScopeCatalog from "../../knowledge-graph/runtime/KnowledgeGraphScopeCatalog.ts";
import * as KnowledgeGraphWatcherMultiplexer from "../../knowledge-graph/runtime/KnowledgeGraphWatcherMultiplexer.ts";
import * as ProjectMemoryPolicy from "../../projectMemory/ProjectMemoryPolicy.ts";
import * as ProjectMemoryStore from "../../projectMemory/ProjectMemoryStore.ts";
import * as SubagentResourceGovernor from "../../resourceProtection/SubagentResourceGovernor.ts";
import * as WorkspaceContext from "../../workspace/WorkspaceContext.ts";
import * as ProjectContextQuery from "../query/ProjectContextQuery.ts";
import * as ProjectIndexingRuntime from "../runtime/ProjectIndexingRuntime.ts";
import * as ProjectIndexingRecovery from "../runtime/ProjectIndexingRecovery.ts";
import * as ProjectIndexingBridgeLive from "./ProjectIndexingBridgeLive.ts";

export const resourceProtectionLayer = SubagentResourceGovernor.layerLive;

const scopeDependencies = Layer.mergeAll(
  KnowledgeGraphRepositoryKvLive,
  KnowledgeGraphScopeCatalog.layer,
  KnowledgeGraphWatcherMultiplexer.layer,
);
const indexingBridge = ProjectIndexingBridgeLive.layer.pipe(Layer.provideMerge(scopeDependencies));
const semantic = Semantic.layer.pipe(Layer.provide(ServerSecretStore.layer));
const intelligence = Intelligence.layer.pipe(
  Layer.provideMerge(semantic),
  Layer.provide(ProjectContextQuery.layer),
  Layer.provideMerge(indexingBridge),
);
const indexing = ProjectIndexingRuntime.layer.pipe(
  Layer.provideMerge(Intelligence.lifecycleLayer.pipe(Layer.provideMerge(intelligence))),
);
const localGraph = KnowledgeGraphLive.layer.pipe(
  Layer.provideMerge(Projection.layer.pipe(Layer.provideMerge(indexing))),
);
const queries = Intelligence.toolQueryLayer.pipe(Layer.provideMerge(localGraph));
const turnIndex = Intelligence.turnQueryLayer.pipe(Layer.provideMerge(indexing));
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
  Layer.provide(Layer.mergeAll(skills, turnIndex, memory, DecisionGeneration.layer)),
);
const services = Layer.mergeAll(skills, queries, ProjectMemoryPolicy.layer, memory).pipe(
  Layer.provideMerge(WorkspaceContext.layer),
  Layer.provideMerge(resourceProtectionLayer),
);

export const layer = ProjectIndexingRecovery.layer.pipe(Layer.provideMerge(services));
