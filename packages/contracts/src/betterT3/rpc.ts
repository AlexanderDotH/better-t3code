import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import {
  AgentAppAgentStatusInput,
  AgentAppAgentStatusResult,
  AgentAppClearCredentialInput,
  AgentAppDataInfo,
  AgentAppDeleteRecordInput,
  AgentAppDeleteRecordResult,
  AgentAppError,
  AgentAppFile,
  AgentAppFileInput,
  AgentAppIdInput,
  AgentAppListFilesResult,
  AgentAppListRecordsInput,
  AgentAppListRecordsResult,
  AgentAppManifest,
  AgentAppPrepareDownloadResult,
  AgentAppPrepareExportInput,
  AgentAppPrepareExportResult,
  AgentAppPrepareUploadInput,
  AgentAppPrepareUploadResult,
  AgentAppReadFileTextInput,
  AgentAppReadFileTextResult,
  AgentAppRecord,
  AgentAppRequestInput,
  AgentAppRequestResult,
  AgentAppSaveInput,
  AgentAppSaveRecordInput,
  AgentAppSetCredentialInput,
  AgentAppSetPreferencesInput,
  AgentAppStartAgentInput,
  AgentAppStartAgentResult,
  AgentAppSummary,
  AgentAppUploadFileInput,
} from "../agentApps.ts";
import {
  AgentAppArchiveCommandInput,
  AgentAppArchiveQueryInput,
  AgentArchiveError,
  ArchiveCommandResult,
  ArchiveQueryResult,
} from "../agentArchive.ts";
import {
  AiEndpointDiscoveryError,
  AiEndpointDiscoveryEvent,
  AiEndpointDiscoveryInput,
} from "../aiEndpoints.ts";
import { EnvironmentAuthorizationError } from "../auth.ts";
import { BackgroundPolicySnapshot, HostPowerSnapshot } from "../background.ts";
import { ThreadId } from "../baseSchemas.ts";
import {
  DEEP_PLAN_WS_METHODS,
  DeepPlanError,
  DeepPlanGetRunInput,
  DeepPlanGetRunResult,
} from "../deepPlanning.ts";
import {
  ExtensionCatalogSearchInput,
  ExtensionCatalogSearchResult,
  SkillRegistryInstallInput,
  SkillRegistryPreviewInput,
  SkillRegistryPreviewResult,
} from "../extensionCatalog.ts";
import {
  ExtensionsCommand,
  ExtensionsError,
  ExtensionsResult,
  ExtensionsSnapshot,
} from "../extensions.ts";
import {
  GitApplyChangeSelectionInput,
  GitApplyChangeSelectionResult,
  GitChangesDiffInput,
  GitChangesDiffResult,
  GitCommitDetailInput,
  GitCommitDetailResult,
  GitCommitFileDiffInput,
  GitCommitFileDiffResult,
  GitHistoryListInput,
  GitHistoryListResult,
  GitInteractiveRebasePlanInput,
  GitInteractiveRebasePlanResult,
  GitQueuedWorkflowCancelInput,
  GitQueuedWorkflowCancelResult,
  GitQueuedWorkflowUpsertInput,
  GitQueuedWorkflowUpsertResult,
  GitRepositoryInsightsInput,
  GitRepositoryInsightsResult,
  GitUndoSnapshotCreateInput,
  GitUndoSnapshotCreateResult,
  GitUndoSnapshotRestoreInput,
  GitUndoSnapshotRestoreResult,
  GitUndoSnapshotsListInput,
  GitUndoSnapshotsListResult,
  GitWorkbenchInput,
  GitWorkbenchOperationEvent,
  GitWorkbenchRunOperationInput,
  GitWorkbenchServiceError,
  GitWorkbenchSnapshot,
  GitWorkbenchStreamEvent,
} from "../gitWorkbench.ts";
import {
  HarnessChatSyncError,
  HarnessChatSyncListInput,
  HarnessChatSyncListResult,
  HarnessChatSyncRunInput,
  HarnessChatSyncRunResult,
  HarnessChatSyncSourcesInput,
  HarnessChatSyncSourcesResult,
  HarnessChatSyncStatusInput,
  HarnessChatSyncStatusResult,
} from "../harnessChatSync.ts";
import {
  McpConfigError,
  McpCreateInput,
  McpCursorJsonResult,
  McpDeleteInput,
  McpDiscoverImportSourcesInput,
  McpDiscoverImportSourcesResult,
  McpExportCursorJsonInput,
  McpImportCursorJsonInput,
  McpImportSourcesInput,
  McpListInput,
  McpListResult,
  McpMutationResult,
  McpProviderStatusInput,
  McpProviderStatusResult,
  McpRuntimeActionInput,
  McpRuntimeActionResult,
  McpRuntimeChange,
  McpRuntimeChangesInput,
  McpRuntimeContextChange,
  McpRuntimeContextChangesInput,
  McpRuntimeContextsInput,
  McpRuntimeContextsResult,
  McpRuntimeError,
  McpRuntimeServerDetailsInput,
  McpRuntimeServerDetailsResult,
  McpRuntimeSnapshot,
  McpRuntimeSnapshotInput,
  McpSetEnabledInput,
  McpSetProviderEnabledInput,
  McpSetProviderEnabledResult,
  McpUpdateInput,
} from "../mcp.ts";
import { OrchestrationV2GetThreadProjectionError } from "../orchestrationV2.ts";
import {
  PlanParallelismReviewError,
  PlanParallelismReviewInput,
  PlanParallelismReviewResult,
} from "../planParallelismReview.ts";
import { PreviewError, PreviewSessionSnapshot } from "../preview.ts";
import {
  PreviewAutomationError,
  PreviewAutomationHost,
  PreviewAutomationHostFocus,
  PreviewAutomationResponse,
  PreviewAutomationStreamEvent,
} from "../previewAutomation.ts";
import {
  ProjectKnowledgeDeleteNoteInput,
  ProjectKnowledgeDeleteNoteResult,
  ProjectKnowledgeError,
  ProjectKnowledgeFindInput,
  ProjectKnowledgeFindResult,
  ProjectKnowledgeGraphInput,
  ProjectKnowledgeGraphResult,
  ProjectKnowledgeMapInput,
  ProjectKnowledgeMapResult,
  ProjectKnowledgeNote,
  ProjectKnowledgeNotesInput,
  ProjectKnowledgeNotesResult,
  ProjectKnowledgePlaceInput,
  ProjectKnowledgePlaceResult,
  ProjectKnowledgeSaveNoteInput,
} from "../projectKnowledge.ts";
import {
  ProjectMemoryDocumentClearRequest,
  ProjectMemoryDocumentMutationResponse,
  ProjectMemoryDocumentReplaceRequest,
  ProjectMemoryDocumentViewRequest,
  ProjectMemoryDocumentViewResponse,
  ProjectMemoryError,
  ProjectMemoryImportRequest,
  ProjectMemoryImportResponse,
  ProjectMemorySettingsResponse,
  ProjectMemorySettingsUpdateRequest,
} from "../projectMemory.ts";
import { ProviderSetupError } from "../providerSetup.ts";
import { PullRequestOperationError, PullRequestUnavailableError } from "../pullRequest.ts";
import {
  SkillCreateInput,
  SkillDeleteInput,
  SkillDiscoverImportSourcesInput,
  SkillDiscoverImportSourcesResult,
  SkillEngineError,
  SkillImportSourcesInput,
  SkillImportSourcesResult,
  SkillListInput,
  SkillListResult,
  SkillMutationResult,
  SkillRenameInput,
  SkillSetEnabledInput,
  SkillShareInput,
  SkillShareResult,
  SkillUpdateInput,
} from "../skills.ts";
import {
  T3ChatImportDiscoverInput,
  T3ChatImportDiscoverResult,
  T3ChatImportError,
  T3ChatImportRunInput,
  T3ChatImportRunResult,
} from "../t3ChatImport.ts";
import {
  TerminalError,
  TerminalEvent,
  TerminalRestartInput,
  TerminalSessionSnapshot,
} from "../terminal.ts";
import {
  OnePasswordItem,
  OnePasswordVaultError,
  OnePasswordVaultReadItemInput,
  OnePasswordVaultRevealInput,
  OnePasswordVaultRevealResult,
  OnePasswordVaultSearchInput,
  OnePasswordVaultSearchResult,
  OnePasswordVaultStatus,
} from "../vault.ts";
import { VoiceModelRanking, VoiceModelRankingInput } from "../voiceMode.ts";
import { InlineReplyPage, InlineReplyStreamItem } from "./inlineReplies.ts";
import { BETTER_T3_ORCHESTRATION_V2_WS_METHODS, BETTER_T3_WS_METHODS } from "./rpcMethods.ts";
import {
  AssemblyAiStreamingTokenError,
  AssemblyAiStreamingTokenResult,
  SpeechStreamingAudioInput,
  SpeechStreamingProxyError,
  SpeechStreamingSessionInput,
  SpeechStreamingSessionStartResult,
  SpeechStreamingTranscriptResult,
} from "./speechStreaming.ts";
import {
  ProviderAuthConnectEvent,
  ProviderAuthConnectInput,
  ProviderAuthDisconnectInput,
  ProviderAuthDisconnectResult,
  ProviderAuthOperationError,
  ProviderAuthSetCredentialInput,
  ProviderAuthSetCredentialResult,
} from "./providerAuth.ts";
import { AdoptMcpServerInput, AdoptMcpServerResult } from "./mcpAdoption.ts";
import {
  PreviewNavigateInput,
  PreviewPickElementError,
  PreviewPickElementInput,
  PreviewPickElementResult,
  PreviewRefreshInput,
} from "./previewInput.ts";
import { ProviderCompactThreadInput, ProviderCompactionError } from "./providerSession.ts";
import { CodexAuthCallbackInput, CodexAuthCallbackState } from "./codexAuthCallback.ts";
import { PullRequestCheckLog, PullRequestCheckLogInput } from "./pullRequest.ts";
import { ResourceProtectionSnapshot } from "./resourceProtection.ts";
import {
  AssemblyAiModelsResult,
  ImprovePromptInput,
  ProjectSpeechProfile,
  ProjectSpeechProfileError,
  ProjectSpeechProfileInput,
  ProjectSpeechProfileListResult,
  ProjectTextTransformError,
  ProjectTextTransformResult,
  SpeechDictationError,
  SpeechLearnedVocabularyResult,
  SpeechProcessDictationInput,
  SpeechProcessDictationResult,
  SpeechStreamingStartInput,
  TranslateTranscriptInput,
} from "./speech.ts";
import {
  ThreadAiSearchError,
  ThreadAiSearchInput,
  ThreadAiSearchUpdate,
} from "./threadAiSearch.ts";

const ProviderSetupRpcError = Schema.Union([ProviderSetupError, EnvironmentAuthorizationError]);
const PullRequestRpcError = Schema.Union([
  PullRequestUnavailableError,
  PullRequestOperationError,
  EnvironmentAuthorizationError,
]);
const WsToolsAdoptMcpServerRpc = Rpc.make(BETTER_T3_WS_METHODS.toolsAdoptMcpServer, {
  payload: AdoptMcpServerInput,
  success: AdoptMcpServerResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2AiSearchThreadsRpc = Rpc.make(
  BETTER_T3_ORCHESTRATION_V2_WS_METHODS.aiSearchThreads,
  {
    payload: ThreadAiSearchInput,
    success: ThreadAiSearchUpdate,
    error: Schema.Union([ThreadAiSearchError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsOrchestrationV2GetInlineReplyPageRpc = Rpc.make(
  BETTER_T3_ORCHESTRATION_V2_WS_METHODS.getInlineReplyPage,
  {
    payload: Schema.Struct({
      threadId: ThreadId,
      before: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4_096))),
    }),
    success: InlineReplyPage,
    error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2SubscribeInlineRepliesRpc = Rpc.make(
  BETTER_T3_ORCHESTRATION_V2_WS_METHODS.subscribeInlineReplies,
  {
    payload: Schema.Struct({ threadId: ThreadId }),
    success: InlineReplyStreamItem,
    error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsVaultSubscribeStatusRpc = Rpc.make(BETTER_T3_WS_METHODS.vaultSubscribeStatus, {
  payload: Schema.Struct({}),
  success: OnePasswordVaultStatus,
  stream: true,
  error: EnvironmentAuthorizationError,
});

const WsVaultSearchRpc = Rpc.make(BETTER_T3_WS_METHODS.vaultSearch, {
  payload: OnePasswordVaultSearchInput,
  success: OnePasswordVaultSearchResult,
  error: Schema.Union([OnePasswordVaultError, EnvironmentAuthorizationError]),
});

/** The item's fields. The first read of an item runs `op`, which may ask for approval on the host. */
const WsVaultReadItemRpc = Rpc.make(BETTER_T3_WS_METHODS.vaultReadItem, {
  payload: OnePasswordVaultReadItemInput,
  success: OnePasswordItem,
  error: Schema.Union([OnePasswordVaultError, EnvironmentAuthorizationError]),
});

/** Returns a plaintext value to an authorized client; tracing is off for it. */
const WsVaultRevealRpc = Rpc.make(BETTER_T3_WS_METHODS.vaultReveal, {
  payload: OnePasswordVaultRevealInput,
  success: OnePasswordVaultRevealResult,
  error: Schema.Union([OnePasswordVaultError, EnvironmentAuthorizationError]),
});

/** Runs `op` once; progress and outcome arrive on `vault.subscribeStatus`. */
const WsVaultReloadRpc = Rpc.make(BETTER_T3_WS_METHODS.vaultReload, {
  payload: Schema.Struct({}),
  error: Schema.Union([OnePasswordVaultError, EnvironmentAuthorizationError]),
});

const WsCodexAuthCallbackSubscribeRpc = Rpc.make(BETTER_T3_WS_METHODS.codexAuthCallbackSubscribe, {
  payload: CodexAuthCallbackInput,
  success: CodexAuthCallbackState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsServerProviderAuthConnectRpc = Rpc.make(BETTER_T3_WS_METHODS.serverProviderAuthConnect, {
  payload: ProviderAuthConnectInput,
  success: ProviderAuthConnectEvent,
  error: Schema.Union([ProviderAuthOperationError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsServerProviderAuthSetCredentialRpc = Rpc.make(
  BETTER_T3_WS_METHODS.serverProviderAuthSetCredential,
  {
    payload: ProviderAuthSetCredentialInput,
    success: ProviderAuthSetCredentialResult,
    error: Schema.Union([ProviderAuthOperationError, EnvironmentAuthorizationError]),
  },
);

const WsServerProviderAuthDisconnectRpc = Rpc.make(
  BETTER_T3_WS_METHODS.serverProviderAuthDisconnect,
  {
    payload: ProviderAuthDisconnectInput,
    success: ProviderAuthDisconnectResult,
    error: Schema.Union([ProviderAuthOperationError, EnvironmentAuthorizationError]),
  },
);

const WsProviderCompactThreadRpc = Rpc.make(BETTER_T3_WS_METHODS.providerCompactThread, {
  payload: ProviderCompactThreadInput,
  success: Schema.Void,
  error: Schema.Union([ProviderCompactionError, EnvironmentAuthorizationError]),
});

const WsProjectMemoryViewRpc = Rpc.make(BETTER_T3_WS_METHODS.projectMemoryView, {
  payload: ProjectMemoryDocumentViewRequest,
  success: ProjectMemoryDocumentViewResponse,
  error: Schema.Union([ProjectMemoryError, EnvironmentAuthorizationError]),
});

const WsProjectMemoryUpdateSettingsRpc = Rpc.make(
  BETTER_T3_WS_METHODS.projectMemoryUpdateSettings,
  {
    payload: ProjectMemorySettingsUpdateRequest,
    success: ProjectMemorySettingsResponse,
    error: Schema.Union([ProjectMemoryError, EnvironmentAuthorizationError]),
  },
);

const WsProjectMemoryReplaceRpc = Rpc.make(BETTER_T3_WS_METHODS.projectMemoryReplace, {
  payload: ProjectMemoryDocumentReplaceRequest,
  success: ProjectMemoryDocumentMutationResponse,
  error: Schema.Union([ProjectMemoryError, EnvironmentAuthorizationError]),
});

const WsProjectMemoryImportRpc = Rpc.make(BETTER_T3_WS_METHODS.projectMemoryImport, {
  payload: ProjectMemoryImportRequest,
  success: ProjectMemoryImportResponse,
  error: Schema.Union([ProjectMemoryError, EnvironmentAuthorizationError]),
});

const WsProjectMemoryClearRpc = Rpc.make(BETTER_T3_WS_METHODS.projectMemoryClear, {
  payload: ProjectMemoryDocumentClearRequest,
  success: ProjectMemoryDocumentMutationResponse,
  error: Schema.Union([ProjectMemoryError, EnvironmentAuthorizationError]),
});

const WsServerCreateAssemblyAiStreamingTokenRpc = Rpc.make(
  BETTER_T3_WS_METHODS.serverCreateAssemblyAiStreamingToken,
  {
    payload: SpeechStreamingStartInput,
    success: AssemblyAiStreamingTokenResult,
    error: Schema.Union([
      AssemblyAiStreamingTokenError,
      ProjectSpeechProfileError,
      SpeechDictationError,
      EnvironmentAuthorizationError,
    ]),
  },
);

const WsSpeechStartStreamingSessionRpc = Rpc.make(
  BETTER_T3_WS_METHODS.speechStartStreamingSession,
  {
    payload: SpeechStreamingStartInput,
    success: SpeechStreamingSessionStartResult,
    error: Schema.Union([
      SpeechStreamingProxyError,
      AssemblyAiStreamingTokenError,
      ProjectSpeechProfileError,
      SpeechDictationError,
      EnvironmentAuthorizationError,
    ]),
  },
);

const WsSpeechPushStreamingAudioRpc = Rpc.make(BETTER_T3_WS_METHODS.speechPushStreamingAudio, {
  payload: SpeechStreamingAudioInput,
  success: SpeechStreamingTranscriptResult,
  error: Schema.Union([SpeechStreamingProxyError, EnvironmentAuthorizationError]),
});

const WsSpeechFinishStreamingSessionRpc = Rpc.make(
  BETTER_T3_WS_METHODS.speechFinishStreamingSession,
  {
    payload: SpeechStreamingSessionInput,
    success: SpeechStreamingTranscriptResult,
    error: Schema.Union([SpeechStreamingProxyError, EnvironmentAuthorizationError]),
  },
);

const WsSpeechCancelStreamingSessionRpc = Rpc.make(
  BETTER_T3_WS_METHODS.speechCancelStreamingSession,
  {
    payload: SpeechStreamingSessionInput,
    success: Schema.Void,
    error: Schema.Union([SpeechStreamingProxyError, EnvironmentAuthorizationError]),
  },
);

const WsSpeechGetProjectProfileRpc = Rpc.make(BETTER_T3_WS_METHODS.speechGetProjectProfile, {
  payload: ProjectSpeechProfileInput,
  success: Schema.NullOr(ProjectSpeechProfile),
  error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
});

const WsSpeechListProjectProfilesRpc = Rpc.make(BETTER_T3_WS_METHODS.speechListProjectProfiles, {
  payload: Schema.Struct({}),
  success: ProjectSpeechProfileListResult,
  error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
});

const WsSpeechIndexProjectRpc = Rpc.make(BETTER_T3_WS_METHODS.speechIndexProject, {
  payload: ProjectSpeechProfileInput,
  success: ProjectSpeechProfile,
  error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
});

const WsSpeechGetLearnedVocabularyRpc = Rpc.make(BETTER_T3_WS_METHODS.speechGetLearnedVocabulary, {
  payload: ProjectSpeechProfileInput,
  success: SpeechLearnedVocabularyResult,
  error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
});

const WsSpeechClearLearnedVocabularyRpc = Rpc.make(
  BETTER_T3_WS_METHODS.speechClearLearnedVocabulary,
  {
    payload: ProjectSpeechProfileInput,
    success: Schema.Void,
    error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
  },
);

const WsSpeechCreateBasicProjectProfileRpc = Rpc.make(
  BETTER_T3_WS_METHODS.speechCreateBasicProjectProfile,
  {
    payload: ProjectSpeechProfileInput,
    success: ProjectSpeechProfile,
    error: Schema.Union([ProjectSpeechProfileError, EnvironmentAuthorizationError]),
  },
);

const WsSpeechTranslateTranscriptRpc = Rpc.make(BETTER_T3_WS_METHODS.speechTranslateTranscript, {
  payload: TranslateTranscriptInput,
  success: ProjectTextTransformResult,
  error: Schema.Union([ProjectTextTransformError, EnvironmentAuthorizationError]),
});

const WsSpeechProcessDictationRpc = Rpc.make(BETTER_T3_WS_METHODS.speechProcessDictation, {
  payload: SpeechProcessDictationInput,
  success: SpeechProcessDictationResult,
  error: Schema.Union([SpeechDictationError, EnvironmentAuthorizationError]),
});

const WsSpeechListAssemblyAiModelsRpc = Rpc.make(BETTER_T3_WS_METHODS.speechListAssemblyAiModels, {
  payload: Schema.Struct({}),
  success: AssemblyAiModelsResult,
  error: Schema.Union([SpeechDictationError, EnvironmentAuthorizationError]),
});

const WsPromptImproveRpc = Rpc.make(BETTER_T3_WS_METHODS.promptImprove, {
  payload: ImprovePromptInput,
  success: ProjectTextTransformResult,
  error: Schema.Union([ProjectTextTransformError, EnvironmentAuthorizationError]),
});

const WsPlanReviewParallelismRpc = Rpc.make(BETTER_T3_WS_METHODS.planReviewParallelism, {
  payload: PlanParallelismReviewInput,
  success: PlanParallelismReviewResult,
  error: Schema.Union([PlanParallelismReviewError, EnvironmentAuthorizationError]),
});

const WsServerDiscoverAiEndpointsRpc = Rpc.make(BETTER_T3_WS_METHODS.serverDiscoverAiEndpoints, {
  payload: AiEndpointDiscoveryInput,
  success: AiEndpointDiscoveryEvent,
  error: Schema.Union([AiEndpointDiscoveryError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsServerReportHostPowerStateRpc = Rpc.make(BETTER_T3_WS_METHODS.serverReportHostPowerState, {
  payload: HostPowerSnapshot,
  error: EnvironmentAuthorizationError,
});

const WsServerGetBackgroundPolicyRpc = Rpc.make(BETTER_T3_WS_METHODS.serverGetBackgroundPolicy, {
  payload: Schema.Struct({}),
  success: BackgroundPolicySnapshot,
  error: EnvironmentAuthorizationError,
});

const WsServerGetVoiceModelRankingRpc = Rpc.make(BETTER_T3_WS_METHODS.serverGetVoiceModelRanking, {
  payload: VoiceModelRankingInput,
  success: VoiceModelRanking,
  error: EnvironmentAuthorizationError,
});

const WsChatImportDiscoverRpc = Rpc.make(BETTER_T3_WS_METHODS.chatImportDiscover, {
  payload: T3ChatImportDiscoverInput,
  success: T3ChatImportDiscoverResult,
  error: Schema.Union([T3ChatImportError, EnvironmentAuthorizationError]),
});

const WsChatImportRunRpc = Rpc.make(BETTER_T3_WS_METHODS.chatImportRun, {
  payload: T3ChatImportRunInput,
  success: T3ChatImportRunResult,
  error: Schema.Union([T3ChatImportError, EnvironmentAuthorizationError]),
});

const WsHarnessChatSyncSourcesRpc = Rpc.make(BETTER_T3_WS_METHODS.harnessChatSyncSources, {
  payload: HarnessChatSyncSourcesInput,
  success: HarnessChatSyncSourcesResult,
  error: Schema.Union([HarnessChatSyncError, EnvironmentAuthorizationError]),
});

const WsHarnessChatSyncListRpc = Rpc.make(BETTER_T3_WS_METHODS.harnessChatSyncList, {
  payload: HarnessChatSyncListInput,
  success: HarnessChatSyncListResult,
  error: Schema.Union([HarnessChatSyncError, EnvironmentAuthorizationError]),
});

const WsHarnessChatSyncRunRpc = Rpc.make(BETTER_T3_WS_METHODS.harnessChatSyncRun, {
  payload: HarnessChatSyncRunInput,
  success: HarnessChatSyncRunResult,
  error: Schema.Union([HarnessChatSyncError, EnvironmentAuthorizationError]),
});

const WsHarnessChatSyncStatusRpc = Rpc.make(BETTER_T3_WS_METHODS.harnessChatSyncStatus, {
  payload: HarnessChatSyncStatusInput,
  success: HarnessChatSyncStatusResult,
  error: Schema.Union([HarnessChatSyncError, EnvironmentAuthorizationError]),
});

const WsSkillsListRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsList, {
  payload: SkillListInput,
  success: SkillListResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsDiscoverImportSourcesRpc = Rpc.make(
  BETTER_T3_WS_METHODS.skillsDiscoverImportSources,
  {
    payload: SkillDiscoverImportSourcesInput,
    success: SkillDiscoverImportSourcesResult,
    error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
  },
);

const WsSkillsImportSourcesRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsImportSources, {
  payload: SkillImportSourcesInput,
  success: SkillImportSourcesResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsShareRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsShare, {
  payload: SkillShareInput,
  success: SkillShareResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsCreateRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsCreate, {
  payload: SkillCreateInput,
  success: SkillMutationResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsUpdateRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsUpdate, {
  payload: SkillUpdateInput,
  success: SkillMutationResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsRenameRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsRename, {
  payload: SkillRenameInput,
  success: SkillMutationResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsDeleteRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsDelete, {
  payload: SkillDeleteInput,
  success: SkillListResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsSetEnabledRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsSetEnabled, {
  payload: SkillSetEnabledInput,
  success: SkillMutationResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsMcpListRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpList, {
  payload: McpListInput,
  success: McpListResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsExtensionCatalogSearchRpc = Rpc.make(BETTER_T3_WS_METHODS.extensionCatalogSearch, {
  payload: ExtensionCatalogSearchInput,
  success: ExtensionCatalogSearchResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsPreviewRegistryRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsPreviewRegistry, {
  payload: SkillRegistryPreviewInput,
  success: SkillRegistryPreviewResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsSkillsInstallRegistryRpc = Rpc.make(BETTER_T3_WS_METHODS.skillsInstallRegistry, {
  payload: SkillRegistryInstallInput,
  success: SkillMutationResult,
  error: Schema.Union([SkillEngineError, EnvironmentAuthorizationError]),
});

const WsMcpDiscoverImportSourcesRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpDiscoverImportSources, {
  payload: McpDiscoverImportSourcesInput,
  success: McpDiscoverImportSourcesResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpCreateRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpCreate, {
  payload: McpCreateInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpUpdateRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpUpdate, {
  payload: McpUpdateInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpDeleteRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpDelete, {
  payload: McpDeleteInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpSetEnabledRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpSetEnabled, {
  payload: McpSetEnabledInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpSetProviderEnabledRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpSetProviderEnabled, {
  payload: McpSetProviderEnabledInput,
  success: McpSetProviderEnabledResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpImportCursorJsonRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpImportCursorJson, {
  payload: McpImportCursorJsonInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpImportSourcesRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpImportSources, {
  payload: McpImportSourcesInput,
  success: McpMutationResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpExportCursorJsonRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpExportCursorJson, {
  payload: McpExportCursorJsonInput,
  success: McpCursorJsonResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpProviderStatusRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpProviderStatus, {
  payload: McpProviderStatusInput,
  success: McpProviderStatusResult,
  error: Schema.Union([McpConfigError, EnvironmentAuthorizationError]),
});

const WsMcpRuntimeContextsRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeContexts, {
  payload: McpRuntimeContextsInput,
  success: McpRuntimeContextsResult,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
});

const WsMcpRuntimeContextChangesRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeContextChanges, {
  payload: McpRuntimeContextChangesInput,
  success: McpRuntimeContextChange,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsMcpRuntimeSnapshotRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeSnapshot, {
  payload: McpRuntimeSnapshotInput,
  success: McpRuntimeSnapshot,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
});

const WsMcpRuntimeChangesRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeChanges, {
  payload: McpRuntimeChangesInput,
  success: McpRuntimeChange,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsMcpRuntimeServerDetailsRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeServerDetails, {
  payload: McpRuntimeServerDetailsInput,
  success: McpRuntimeServerDetailsResult,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
});

const WsMcpRuntimeActionRpc = Rpc.make(BETTER_T3_WS_METHODS.mcpRuntimeAction, {
  payload: McpRuntimeActionInput,
  success: McpRuntimeActionResult,
  error: Schema.Union([McpRuntimeError, EnvironmentAuthorizationError]),
});

const WsPullRequestsCheckLogRpc = Rpc.make(BETTER_T3_WS_METHODS.pullRequestsCheckLog, {
  payload: PullRequestCheckLogInput,
  success: PullRequestCheckLog,
  error: PullRequestRpcError,
});

const WsGitSubscribeWorkbenchRpc = Rpc.make(BETTER_T3_WS_METHODS.gitSubscribeWorkbench, {
  payload: GitWorkbenchInput,
  success: GitWorkbenchStreamEvent,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsGitRefreshWorkbenchRpc = Rpc.make(BETTER_T3_WS_METHODS.gitRefreshWorkbench, {
  payload: GitWorkbenchInput,
  success: GitWorkbenchSnapshot,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitGetRepositoryInsightsRpc = Rpc.make(BETTER_T3_WS_METHODS.gitGetRepositoryInsights, {
  payload: GitRepositoryInsightsInput,
  success: GitRepositoryInsightsResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitListHistoryRpc = Rpc.make(BETTER_T3_WS_METHODS.gitListHistory, {
  payload: GitHistoryListInput,
  success: GitHistoryListResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitGetCommitDetailRpc = Rpc.make(BETTER_T3_WS_METHODS.gitGetCommitDetail, {
  payload: GitCommitDetailInput,
  success: GitCommitDetailResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitGetCommitFileDiffRpc = Rpc.make(BETTER_T3_WS_METHODS.gitGetCommitFileDiff, {
  payload: GitCommitFileDiffInput,
  success: GitCommitFileDiffResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitGetChangesDiffRpc = Rpc.make(BETTER_T3_WS_METHODS.gitGetChangesDiff, {
  payload: GitChangesDiffInput,
  success: GitChangesDiffResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitGetInteractiveRebasePlanRpc = Rpc.make(
  BETTER_T3_WS_METHODS.gitGetInteractiveRebasePlan,
  {
    payload: GitInteractiveRebasePlanInput,
    success: GitInteractiveRebasePlanResult,
    error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
  },
);

const WsGitApplyChangeSelectionRpc = Rpc.make(BETTER_T3_WS_METHODS.gitApplyChangeSelection, {
  payload: GitApplyChangeSelectionInput,
  success: GitApplyChangeSelectionResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitRunWorkbenchOperationRpc = Rpc.make(BETTER_T3_WS_METHODS.gitRunWorkbenchOperation, {
  payload: GitWorkbenchRunOperationInput,
  success: GitWorkbenchOperationEvent,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsGitListUndoSnapshotsRpc = Rpc.make(BETTER_T3_WS_METHODS.gitListUndoSnapshots, {
  payload: GitUndoSnapshotsListInput,
  success: GitUndoSnapshotsListResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitCreateUndoSnapshotRpc = Rpc.make(BETTER_T3_WS_METHODS.gitCreateUndoSnapshot, {
  payload: GitUndoSnapshotCreateInput,
  success: GitUndoSnapshotCreateResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitRestoreUndoSnapshotRpc = Rpc.make(BETTER_T3_WS_METHODS.gitRestoreUndoSnapshot, {
  payload: GitUndoSnapshotRestoreInput,
  success: GitUndoSnapshotRestoreResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitUpsertQueuedWorkflowRpc = Rpc.make(BETTER_T3_WS_METHODS.gitUpsertQueuedWorkflow, {
  payload: GitQueuedWorkflowUpsertInput,
  success: GitQueuedWorkflowUpsertResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsGitCancelQueuedWorkflowRpc = Rpc.make(BETTER_T3_WS_METHODS.gitCancelQueuedWorkflow, {
  payload: GitQueuedWorkflowCancelInput,
  success: GitQueuedWorkflowCancelResult,
  error: Schema.Union([GitWorkbenchServiceError, EnvironmentAuthorizationError]),
});

const WsTerminalRestartRpc = Rpc.make(BETTER_T3_WS_METHODS.terminalRestart, {
  payload: TerminalRestartInput,
  success: TerminalSessionSnapshot,
  error: Schema.Union([TerminalError, EnvironmentAuthorizationError]),
});

const WsPreviewNavigateRpc = Rpc.make(BETTER_T3_WS_METHODS.previewNavigate, {
  payload: PreviewNavigateInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewRefreshRpc = Rpc.make(BETTER_T3_WS_METHODS.previewRefresh, {
  payload: PreviewRefreshInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewPickElementAtRpc = Rpc.make(BETTER_T3_WS_METHODS.previewPickElementAt, {
  payload: PreviewPickElementInput,
  success: PreviewPickElementResult,
  error: Schema.Union([PreviewPickElementError, EnvironmentAuthorizationError]),
});

const WsPreviewAutomationConnectRpc = Rpc.make(BETTER_T3_WS_METHODS.previewAutomationConnect, {
  payload: PreviewAutomationHost,
  success: PreviewAutomationStreamEvent,
  error: Schema.Union([PreviewAutomationError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsPreviewAutomationRespondRpc = Rpc.make(BETTER_T3_WS_METHODS.previewAutomationRespond, {
  payload: PreviewAutomationResponse,
  error: Schema.Union([PreviewAutomationError, EnvironmentAuthorizationError]),
});

const WsPreviewAutomationFocusHostRpc = Rpc.make(BETTER_T3_WS_METHODS.previewAutomationFocusHost, {
  payload: PreviewAutomationHostFocus,
  error: EnvironmentAuthorizationError,
});

const WsSubscribeTerminalEventsRpc = Rpc.make(BETTER_T3_WS_METHODS.subscribeTerminalEvents, {
  payload: Schema.Struct({}),
  success: TerminalEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeBackgroundPolicyRpc = Rpc.make(BETTER_T3_WS_METHODS.subscribeBackgroundPolicy, {
  payload: Schema.Struct({}),
  success: BackgroundPolicySnapshot,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeResourceProtectionRpc = Rpc.make(
  BETTER_T3_WS_METHODS.subscribeResourceProtection,
  {
    payload: Schema.Struct({}),
    success: ResourceProtectionSnapshot,
    error: EnvironmentAuthorizationError,
    stream: true,
  },
);

const extensionError = Schema.Union([ExtensionsError, EnvironmentAuthorizationError]);

const WsExtensionsSubscribe = Rpc.make(BETTER_T3_WS_METHODS.extensionsSubscribe, {
  payload: Schema.Struct({ threadId: Schema.optionalKey(ThreadId) }),
  success: ExtensionsSnapshot,
  error: extensionError,
  stream: true,
});

const WsExtensionsCommand = Rpc.make(BETTER_T3_WS_METHODS.extensionsCommand, {
  payload: ExtensionsCommand,
  success: ExtensionsResult,
  error: extensionError,
});

const AgentAppRpcError = Schema.Union([AgentAppError, EnvironmentAuthorizationError]);

const WsAgentAppsSubscribeRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsSubscribe, {
  payload: Schema.Struct({}),
  success: Schema.Array(AgentAppSummary),
  error: AgentAppRpcError,
  stream: true,
});

const WsAgentAppsGetRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsGet, {
  payload: AgentAppIdInput,
  success: AgentAppManifest,
  error: AgentAppRpcError,
});

const WsAgentAppsSaveRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsSave, {
  payload: AgentAppSaveInput,
  success: AgentAppManifest,
  error: AgentAppRpcError,
});

const WsAgentAppsDeleteRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsDelete, {
  payload: AgentAppIdInput,
  error: AgentAppRpcError,
});

const WsAgentAppsSetCredentialRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsSetCredential, {
  payload: AgentAppSetCredentialInput,
  error: AgentAppRpcError,
});

const WsAgentAppsClearCredentialRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsClearCredential, {
  payload: AgentAppClearCredentialInput,
  error: AgentAppRpcError,
});

const WsAgentAppsListFilesRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsListFiles, {
  payload: AgentAppIdInput,
  success: AgentAppListFilesResult,
  error: AgentAppRpcError,
});

const WsAgentAppsUploadFileRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsUploadFile, {
  payload: AgentAppUploadFileInput,
  success: AgentAppFile,
  error: AgentAppRpcError,
});

const WsAgentAppsReadFileTextRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsReadFileText, {
  payload: AgentAppReadFileTextInput,
  success: AgentAppReadFileTextResult,
  error: AgentAppRpcError,
});

const WsAgentAppsDeleteFileRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsDeleteFile, {
  payload: AgentAppFileInput,
  error: AgentAppRpcError,
});

const WsAgentAppsRequestRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsRequest, {
  payload: AgentAppRequestInput,
  success: AgentAppRequestResult,
  error: AgentAppRpcError,
});

const WsAgentAppsPrepareUploadRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsPrepareUpload, {
  payload: AgentAppPrepareUploadInput,
  success: AgentAppPrepareUploadResult,
  error: AgentAppRpcError,
});

const WsAgentAppsPrepareDownloadRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsPrepareDownload, {
  payload: AgentAppFileInput,
  success: AgentAppPrepareDownloadResult,
  error: AgentAppRpcError,
});

const WsAgentAppsPrepareExportRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsPrepareExport, {
  payload: AgentAppPrepareExportInput,
  success: AgentAppPrepareExportResult,
  error: AgentAppRpcError,
});

/** Moves the entries and files of an uploaded export into an app that has none, and removes the upload. */
const WsAgentAppsImportContentsRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsImportContents, {
  payload: AgentAppFileInput,
  error: AgentAppRpcError,
});

const WsAgentAppsSetPreferencesRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsSetPreferences, {
  payload: AgentAppSetPreferencesInput,
  error: AgentAppRpcError,
});

const WsAgentAppsCancelAgentRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsCancelAgent, {
  payload: AgentAppAgentStatusInput,
  error: AgentAppRpcError,
});

const WsAgentAppsStartAgentRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsStartAgent, {
  payload: AgentAppStartAgentInput,
  success: AgentAppStartAgentResult,
  error: AgentAppRpcError,
});

const WsAgentAppsAgentStatusRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsAgentStatus, {
  payload: AgentAppAgentStatusInput,
  success: AgentAppAgentStatusResult,
  error: AgentAppRpcError,
});

const WsAgentAppsListRecordsRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsListRecords, {
  payload: AgentAppListRecordsInput,
  success: AgentAppListRecordsResult,
  error: AgentAppRpcError,
});

const WsAgentAppsSaveRecordRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsSaveRecord, {
  payload: AgentAppSaveRecordInput,
  success: AgentAppRecord,
  error: AgentAppRpcError,
});

const WsAgentAppsDeleteRecordRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsDeleteRecord, {
  payload: AgentAppDeleteRecordInput,
  success: AgentAppDeleteRecordResult,
  error: AgentAppRpcError,
});

const WsAgentAppsDataInfoRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsDataInfo, {
  payload: AgentAppIdInput,
  success: AgentAppDataInfo,
  error: AgentAppRpcError,
});

const WsAgentAppsClearDataRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsClearData, {
  payload: AgentAppIdInput,
  error: AgentAppRpcError,
});

const AgentArchiveRpcError = Schema.Union([AgentArchiveError, EnvironmentAuthorizationError]);

const WsAgentAppsArchiveQueryRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsArchiveQuery, {
  payload: AgentAppArchiveQueryInput,
  success: ArchiveQueryResult,
  error: AgentArchiveRpcError,
});

const WsAgentAppsArchiveCommandRpc = Rpc.make(BETTER_T3_WS_METHODS.agentAppsArchiveCommand, {
  payload: AgentAppArchiveCommandInput,
  success: ArchiveCommandResult,
  error: AgentArchiveRpcError,
});

const ProjectKnowledgeRpcError = Schema.Union([
  ProjectKnowledgeError,
  EnvironmentAuthorizationError,
]);

const WsProjectKnowledgeFindRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeFind, {
  payload: ProjectKnowledgeFindInput,
  success: ProjectKnowledgeFindResult,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgePlaceRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgePlace, {
  payload: ProjectKnowledgePlaceInput,
  success: ProjectKnowledgePlaceResult,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgeMapRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeMap, {
  payload: ProjectKnowledgeMapInput,
  success: ProjectKnowledgeMapResult,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgeGraphRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeGraph, {
  payload: ProjectKnowledgeGraphInput,
  success: ProjectKnowledgeGraphResult,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgeNotesRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeNotes, {
  payload: ProjectKnowledgeNotesInput,
  success: ProjectKnowledgeNotesResult,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgeSaveNoteRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeSaveNote, {
  payload: ProjectKnowledgeSaveNoteInput,
  success: ProjectKnowledgeNote,
  error: ProjectKnowledgeRpcError,
});

const WsProjectKnowledgeDeleteNoteRpc = Rpc.make(BETTER_T3_WS_METHODS.projectKnowledgeDeleteNote, {
  payload: ProjectKnowledgeDeleteNoteInput,
  success: ProjectKnowledgeDeleteNoteResult,
  error: ProjectKnowledgeRpcError,
});

const DeepPlanRpcError = Schema.Union([DeepPlanError, EnvironmentAuthorizationError]);

const WsDeepPlanGetRunRpc = Rpc.make(DEEP_PLAN_WS_METHODS.getRun, {
  payload: DeepPlanGetRunInput,
  success: DeepPlanGetRunResult,
  error: DeepPlanRpcError,
});

/** Without middleware: the caller merges it before it adds the scope check. */
export const BetterT3WsRpcGroup = RpcGroup.make(
  WsCodexAuthCallbackSubscribeRpc,
  WsServerProviderAuthConnectRpc,
  WsServerProviderAuthSetCredentialRpc,
  WsServerProviderAuthDisconnectRpc,
  WsProviderCompactThreadRpc,
  WsProjectMemoryViewRpc,
  WsProjectMemoryUpdateSettingsRpc,
  WsProjectMemoryReplaceRpc,
  WsProjectMemoryImportRpc,
  WsProjectMemoryClearRpc,
  WsServerCreateAssemblyAiStreamingTokenRpc,
  WsSpeechStartStreamingSessionRpc,
  WsSpeechPushStreamingAudioRpc,
  WsSpeechFinishStreamingSessionRpc,
  WsSpeechCancelStreamingSessionRpc,
  WsSpeechGetProjectProfileRpc,
  WsSpeechListProjectProfilesRpc,
  WsSpeechGetLearnedVocabularyRpc,
  WsSpeechClearLearnedVocabularyRpc,
  WsSpeechIndexProjectRpc,
  WsSpeechCreateBasicProjectProfileRpc,
  WsSpeechTranslateTranscriptRpc,
  WsSpeechProcessDictationRpc,
  WsSpeechListAssemblyAiModelsRpc,
  WsPromptImproveRpc,
  WsPlanReviewParallelismRpc,
  WsServerDiscoverAiEndpointsRpc,
  WsServerReportHostPowerStateRpc,
  WsServerGetBackgroundPolicyRpc,
  WsServerGetVoiceModelRankingRpc,
  WsChatImportDiscoverRpc,
  WsChatImportRunRpc,
  WsHarnessChatSyncSourcesRpc,
  WsHarnessChatSyncListRpc,
  WsHarnessChatSyncRunRpc,
  WsHarnessChatSyncStatusRpc,
  WsSkillsListRpc,
  WsSkillsDiscoverImportSourcesRpc,
  WsSkillsImportSourcesRpc,
  WsSkillsCreateRpc,
  WsSkillsShareRpc,
  WsSkillsUpdateRpc,
  WsSkillsRenameRpc,
  WsSkillsDeleteRpc,
  WsSkillsSetEnabledRpc,
  WsMcpListRpc,
  WsExtensionCatalogSearchRpc,
  WsSkillsPreviewRegistryRpc,
  WsSkillsInstallRegistryRpc,
  WsMcpDiscoverImportSourcesRpc,
  WsMcpCreateRpc,
  WsMcpUpdateRpc,
  WsMcpDeleteRpc,
  WsMcpSetEnabledRpc,
  WsMcpSetProviderEnabledRpc,
  WsMcpImportCursorJsonRpc,
  WsMcpImportSourcesRpc,
  WsMcpExportCursorJsonRpc,
  WsMcpProviderStatusRpc,
  WsMcpRuntimeContextsRpc,
  WsMcpRuntimeContextChangesRpc,
  WsMcpRuntimeSnapshotRpc,
  WsMcpRuntimeChangesRpc,
  WsMcpRuntimeServerDetailsRpc,
  WsMcpRuntimeActionRpc,
  WsPullRequestsCheckLogRpc,
  WsGitSubscribeWorkbenchRpc,
  WsGitRefreshWorkbenchRpc,
  WsGitGetRepositoryInsightsRpc,
  WsGitListHistoryRpc,
  WsGitGetCommitDetailRpc,
  WsGitGetCommitFileDiffRpc,
  WsGitGetChangesDiffRpc,
  WsGitGetInteractiveRebasePlanRpc,
  WsGitApplyChangeSelectionRpc,
  WsGitRunWorkbenchOperationRpc,
  WsGitListUndoSnapshotsRpc,
  WsGitCreateUndoSnapshotRpc,
  WsGitRestoreUndoSnapshotRpc,
  WsGitUpsertQueuedWorkflowRpc,
  WsGitCancelQueuedWorkflowRpc,
  WsTerminalRestartRpc,
  WsPreviewNavigateRpc,
  WsPreviewRefreshRpc,
  WsPreviewPickElementAtRpc,
  WsPreviewAutomationConnectRpc,
  WsPreviewAutomationRespondRpc,
  WsPreviewAutomationFocusHostRpc,
  WsSubscribeTerminalEventsRpc,
  WsExtensionsSubscribe,
  WsExtensionsCommand,
  WsAgentAppsSubscribeRpc,
  WsAgentAppsGetRpc,
  WsAgentAppsSaveRpc,
  WsAgentAppsDeleteRpc,
  WsAgentAppsSetCredentialRpc,
  WsAgentAppsClearCredentialRpc,
  WsAgentAppsListFilesRpc,
  WsAgentAppsUploadFileRpc,
  WsAgentAppsReadFileTextRpc,
  WsAgentAppsDeleteFileRpc,
  WsAgentAppsRequestRpc,
  WsAgentAppsPrepareUploadRpc,
  WsAgentAppsPrepareDownloadRpc,
  WsAgentAppsPrepareExportRpc,
  WsAgentAppsImportContentsRpc,
  WsAgentAppsSetPreferencesRpc,
  WsAgentAppsCancelAgentRpc,
  WsAgentAppsStartAgentRpc,
  WsAgentAppsAgentStatusRpc,
  WsAgentAppsListRecordsRpc,
  WsAgentAppsSaveRecordRpc,
  WsAgentAppsDeleteRecordRpc,
  WsAgentAppsDataInfoRpc,
  WsAgentAppsClearDataRpc,
  WsAgentAppsArchiveQueryRpc,
  WsAgentAppsArchiveCommandRpc,
  WsProjectKnowledgeFindRpc,
  WsProjectKnowledgePlaceRpc,
  WsProjectKnowledgeMapRpc,
  WsProjectKnowledgeGraphRpc,
  WsProjectKnowledgeNotesRpc,
  WsProjectKnowledgeSaveNoteRpc,
  WsProjectKnowledgeDeleteNoteRpc,
  WsSubscribeBackgroundPolicyRpc,
  WsSubscribeResourceProtectionRpc,
  WsDeepPlanGetRunRpc,
  WsToolsAdoptMcpServerRpc,
  WsVaultSubscribeStatusRpc,
  WsVaultSearchRpc,
  WsVaultReadItemRpc,
  WsVaultRevealRpc,
  WsVaultReloadRpc,
  WsOrchestrationV2AiSearchThreadsRpc,
  WsOrchestrationV2GetInlineReplyPageRpc,
  WsOrchestrationV2SubscribeInlineRepliesRpc,
);
export type BetterT3WsRpcMethod = RpcGroup.Rpcs<typeof BetterT3WsRpcGroup>["_tag"];
