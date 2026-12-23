import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

import * as AgentApps from "../agentApps/AgentApps.ts";
import * as AgentAppsHttp from "../agentApps/AgentAppsHttp.ts";
import * as AgentArchive from "../agentArchive/AgentArchive.ts";
import * as AgentArchiveHttp from "../agentArchive/AgentArchiveHttp.ts";
import * as ArchiveDatabase from "../agentArchive/ArchiveDatabase.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as Extensions from "../extensions/Extensions.ts";
import * as ExtensionModelGateway from "../extensions/ModelGateway.ts";
import * as ForkWorkspaceRuntime from "../forkRuntime/ForkWorkspaceRuntime.ts";
import * as GitWorkbenchLayer from "../git-workbench/GitWorkbenchLayer.ts";
import * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
import * as BetterT3Runtime from "../orchestration-v2/BetterT3Runtime.ts";
import * as EventStoreV2 from "../orchestration-v2/EventStore.ts";
import * as ProjectionStoreV2 from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as ThreadAiSearch from "../orchestration-v2/ThreadAiSearch.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import { ProjectionHarnessChatSyncRepositoryLive } from "../persistence/Layers/ProjectionHarnessChatSync.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AiEndpointDiscovery from "../provider/discovery/AiEndpointDiscovery.ts";
import * as VoiceModelRanking from "../provider/modelRanking/VoiceModelRanking.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import * as SpeechRuntime from "../speech/SpeechRuntime.ts";
import * as WorkspaceContext from "../workspace/WorkspaceContext.ts";
import * as AnalyticsDisabled from "./analyticsDisabled.ts";

export const layerBetterT3Services = Layer.mergeAll(
  BetterT3Runtime.layer.pipe(Layer.provide(ForkWorkspaceRuntime.layer)),
  Extensions.events,
  AiEndpointDiscovery.layer.pipe(Layer.provide(FetchHttpClient.layer)),
  SpeechRuntime.layer,
  ThreadAiSearch.layer,
  ForkWorkspaceRuntime.layer,
  GitWorkbenchLayer.layer,
  OnePasswordVault.layer,
  // Both use the one ArchiveDatabase, so deleting an app closes the archive its jobs work on.
  AgentArchive.layer.pipe(
    Layer.provideMerge(AgentApps.layer),
    Layer.provide(ArchiveDatabase.layer),
    Layer.provide(ServerSecretStore.layer),
  ),
);

export const layerBetterT3Routes = Layer.mergeAll(
  AgentAppsHttp.layerUploadRoute,
  AgentAppsHttp.layerDownloadRoute,
  AgentArchiveHttp.layerMediaRoute,
);

export const layerAnalyticsDisabled = AnalyticsDisabled.layer;

export const layerTurnPromptContext = ForkWorkspaceRuntime.turnPromptContextLayer;

/** The provider host also reads the assigned MCP servers and the projects behind them. */
export const withAssignedMcpServers = <A1, E1, R1, A2, E2, R2>(
  layerProviderHost: Layer.Layer<A1, E1, R1>,
  layerServerSettings: Layer.Layer<A2, E2, R2>,
) =>
  layerProviderHost.pipe(
    Layer.provide(
      ForkWorkspaceRuntime.mcpConfigurationLayer.pipe(Layer.provide(layerServerSettings)),
    ),
    Layer.provide(
      Layer.merge(ProjectionStoreV2.layer, ProjectStore.layer).pipe(
        Layer.provide(SqlitePersistence.layerConfig),
      ),
    ),
    Layer.provide(ServerSecretStore.layer),
  );

/** Text generation comes with git, so the gateway sits right below it. */
export const withModelGateway = <A1, E1, R1, A2, E2, R2>(
  layerGit: Layer.Layer<A1, E1, R1>,
  layerServerSettings: Layer.Layer<A2, E2, R2>,
) =>
  layerGit.pipe(
    Layer.provideMerge(
      ExtensionModelGateway.layer.pipe(Layer.provide(layerGit), Layer.provide(layerServerSettings)),
    ),
  );

const layerPeerEnvironments = PeerForwarding.layer.pipe(
  Layer.provideMerge(PeerMcpClient.layer),
  Layer.provideMerge(PeerLinks.layer),
);

/** Linked environments use the runtime; extensions and the voice ranking are used by it. */
export const aroundOrchestration = <A, E, R>(layerOrchestration: Layer.Layer<A, E, R>) =>
  layerPeerEnvironments.pipe(
    Layer.provideMerge(layerOrchestration),
    Layer.provideMerge(VoiceModelRanking.layer),
    Layer.provideMerge(Extensions.layer),
  );

/** Upstream's event infrastructure and the parts of the runtime the fork's services read directly. */
export const layerEventInfrastructure = Layer.mergeAll(
  RuntimeLayer.layerEventInfrastructure,
  EventStoreV2.layerFromOrchestrationEventStore.pipe(
    Layer.provide(RuntimeLayer.layerEventInfrastructure),
  ),
  RuntimeLayer.layerEventSink,
  IdAllocator.layer,
  ProjectionStoreV2.layer,
  ProviderAdapterRegistry.layerFromProviderInstanceRegistry,
  ProjectionHarnessChatSyncRepositoryLive,
  PreviewAutomationBroker.layer,
);

/** Below provider hydration, whose adapters read the workspace, the MCP servers and the limits. */
export const layerProviderRuntime = <A1, E1, R1, A2, E2, R2, A3, E3, R3>(input: {
  readonly layerServerSettings: Layer.Layer<A1, E1, R1>;
  readonly layerNativeTelemetry: Layer.Layer<A2, E2, R2>;
  readonly layerWorkspace: Layer.Layer<A3, E3, R3>;
}) =>
  WorkspaceContext.layer.pipe(
    Layer.provide(input.layerWorkspace),
    Layer.provideMerge(
      ForkWorkspaceRuntime.mcpConfigurationLayer.pipe(Layer.provide(input.layerServerSettings)),
    ),
    Layer.provideMerge(
      ForkWorkspaceRuntime.resourceProtectionLayer.pipe(
        Layer.provide(input.layerServerSettings),
        Layer.provide(input.layerNativeTelemetry),
      ),
    ),
  );
