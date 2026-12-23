import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentApps from "../agentApps/AgentApps.ts";
import * as AgentArchive from "../agentArchive/AgentArchive.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as DeepPlanWorkflow from "../deepPlanning/DeepPlanWorkflow.ts";
import * as Extensions from "../extensions/Extensions.ts";
import * as GitWorkbenchService from "../git-workbench/GitWorkbenchService.ts";
import * as McpConfigEngine from "../mcp/McpConfigEngine.ts";
import * as McpConfigurationReconciler from "../mcp/McpConfigurationReconciler.ts";
import * as McpRuntimeRegistry from "../mcp/McpRuntimeRegistry.ts";
import * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadAiSearch from "../orchestration-v2/ThreadAiSearch.ts";
import * as ProjectionHarnessChatSyncRepository from "../persistence/Services/ProjectionHarnessChatSync.ts";
import * as PlanParallelismReview from "../plan/PlanParallelismReview.ts";
import * as ProjectKnowledge from "../projectKnowledge/ProjectKnowledge.ts";
import * as ProjectMemoryStore from "../projectMemory/ProjectMemoryStore.ts";
import * as AiEndpointDiscovery from "../provider/discovery/AiEndpointDiscovery.ts";
import * as VoiceModelRanking from "../provider/modelRanking/VoiceModelRanking.ts";
import * as SubagentResourceGovernor from "../resourceProtection/SubagentResourceGovernor.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import * as SkillEngine from "../skills/Services/SkillEngine.ts";
import * as AssemblyAiDictation from "../speech/AssemblyAiDictation.ts";
import * as AssemblyAiStreamingToken from "../speech/Layers/AssemblyAiStreamingToken.ts";
import * as ProjectSpeechProfileStore from "../speech/ProjectSpeechProfileStore.ts";
import * as ProjectSpeechVocabulary from "../speech/ProjectSpeechVocabulary.ts";
import * as ProjectSpeechWorkspaceScanner from "../speech/ProjectSpeechWorkspaceScanner.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

/** What the fork's RPC handlers need; a test that calls one of these services fails. */
export const layerUnusedBetterT3RpcServices = Layer.mergeAll(
  Layer.mock(AgentApps.AgentApps)({}),
  Layer.mock(AgentArchive.AgentArchive)({ prepareRemoval: () => Effect.void }),
  Layer.mock(AiEndpointDiscovery.AiEndpointDiscovery)({}),
  Layer.mock(AssemblyAiDictation.AssemblyAiDictation)({}),
  Layer.mock(DeepPlanWorkflow.DeepPlanWorkflow)({}),
  Layer.mock(Extensions.Extensions)({}),
  Layer.mock(GitWorkbenchService.GitWorkbenchService)({}),
  IdAllocator.layer,
  Layer.mock(McpConfigEngine.McpConfigEngine)({}),
  Layer.mock(McpConfigurationReconciler.McpConfigurationReconciler)({}),
  Layer.mock(McpRuntimeRegistry.McpRuntimeRegistry)({}),
  Layer.mock(OnePasswordVault.OnePasswordVault)({}),
  Layer.mock(PlanParallelismReview.PlanParallelismReview)({}),
  Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
  Layer.mock(ProjectKnowledge.ProjectKnowledge)({}),
  Layer.mock(ProjectMemoryStore.ProjectMemoryStore)({}),
  Layer.mock(ProjectSpeechProfileStore.ProjectSpeechProfileStore)({}),
  Layer.mock(ProjectSpeechWorkspaceScanner.ProjectSpeechWorkspaceScanner)({}),
  Layer.mock(ProjectionHarnessChatSyncRepository.ProjectionHarnessChatSyncRepository)({}),
  Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({}),
  Layer.mock(SkillEngine.SkillEngine)({}),
  Layer.mock(SubagentResourceGovernor.SubagentResourceGovernor)({}),
  Layer.mock(TextGeneration.TextGeneration)({}),
  Layer.mock(ThreadAiSearch.ThreadAiSearch)({}),
  Layer.mock(VoiceModelRanking.VoiceModelRanking)({}),
);

/** For tests without an event store of their own. */
export const layerUnusedBetterT3RouteServices = Layer.mergeAll(
  layerUnusedBetterT3RpcServices,
  Layer.mock(AssemblyAiStreamingToken.AssemblyAiStreamingToken)({}),
  Layer.mock(EventSink.EventSinkV2)({}),
  Layer.mock(HostPowerMonitor.HostPowerMonitor)({}),
  Layer.mock(ProjectSpeechVocabulary.ProjectSpeechVocabulary)({}),
  Layer.mock(ProjectionStore.ProjectionStoreV2)({}),
);
