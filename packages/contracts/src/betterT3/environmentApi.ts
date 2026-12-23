import type { AssetCreateUrlInput, AssetCreateUrlResult } from "../assets.ts";
import type { FilesystemBrowseInput, FilesystemBrowseResult } from "../filesystem.ts";
import type {
  GitPreparePullRequestThreadInput,
  GitPreparePullRequestThreadResult,
  GitPullRequestRefInput,
  GitResolvePullRequestResult,
  VcsCreateRefInput,
  VcsCreateRefResult,
  VcsCreateWorktreeInput,
  VcsCreateWorktreeResult,
  VcsInitInput,
  VcsListRefsInput,
  VcsListRefsResult,
  VcsPullInput,
  VcsPullResult,
  VcsRemoveWorktreeInput,
  VcsStatusInput,
  VcsStatusResult,
  VcsSwitchRefInput,
  VcsSwitchRefResult,
} from "../git.ts";
import type {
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
  GitWorkbenchSnapshot,
  GitWorkbenchStreamEvent,
} from "../gitWorkbench.ts";
import type {
  HarnessChatSyncListInput,
  HarnessChatSyncListResult,
  HarnessChatSyncRunInput,
  HarnessChatSyncRunResult,
  HarnessChatSyncSourcesInput,
  HarnessChatSyncSourcesResult,
  HarnessChatSyncStatusInput,
  HarnessChatSyncStatusResult,
} from "../harnessChatSync.ts";
import type {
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
  McpRuntimeServerDetailsInput,
  McpRuntimeServerDetailsResult,
  McpRuntimeSnapshot,
  McpRuntimeSnapshotInput,
  McpSetEnabledInput,
  McpSetProviderEnabledInput,
  McpSetProviderEnabledResult,
  McpUpdateInput,
} from "../mcp.ts";
import type {
  PlanParallelismReviewInput,
  PlanParallelismReviewResult,
} from "../planParallelismReview.ts";
import type {
  DiscoveredLocalServerList,
  PreviewCloseInput,
  PreviewEvent,
  PreviewListInput,
  PreviewListResult,
  PreviewOpenInput,
  PreviewReportStatusInput,
  PreviewResizeInput,
  PreviewSessionSnapshot,
} from "../preview.ts";
import type {
  PreviewAutomationHost,
  PreviewAutomationHostFocus,
  PreviewAutomationResponse,
  PreviewAutomationStreamEvent,
} from "../previewAutomation.ts";
import type {
  ProjectListEntriesInput,
  ProjectListEntriesResult,
  ProjectReadFileInput,
  ProjectReadFileResult,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
  ProjectWriteFileInput,
  ProjectWriteFileResult,
} from "../project.ts";
import type { ProviderInstanceId } from "../providerInstance.ts";
import type {
  ReviewDiffFileContentsInput,
  ReviewDiffFileContentsResult,
  ReviewDiffPreviewInput,
  ReviewDiffPreviewResult,
} from "../review.ts";
import type {
  ServerConfig,
  ServerProcessDiagnosticsResult,
  ServerProcessResourceHistoryInput,
  ServerProcessResourceHistoryResult,
  ServerProviderUpdateInput,
  ServerProviderUpdatedPayload,
  ServerRemoveKeybindingInput,
  ServerRemoveKeybindingResult,
  ServerSignalProcessInput,
  ServerSignalProcessResult,
  ServerTraceDiagnosticsResult,
  ServerUpsertKeybindingInput,
  ServerUpsertKeybindingResult,
} from "../server.ts";
import type { ServerSettings, ServerSettingsPatch } from "../settings.ts";
import type {
  SkillCreateInput,
  SkillDeleteInput,
  SkillDiscoverImportSourcesInput,
  SkillDiscoverImportSourcesResult,
  SkillImportSourcesInput,
  SkillImportSourcesResult,
  SkillListInput,
  SkillListResult,
  SkillMutationResult,
  SkillRenameInput,
  SkillSetEnabledInput,
  SkillUpdateInput,
} from "../skills.ts";
import type {
  SourceControlCloneRepositoryInput,
  SourceControlCloneRepositoryResult,
  SourceControlDiscoveryResult,
  SourceControlPublishRepositoryInput,
  SourceControlPublishRepositoryResult,
  SourceControlRepositoryInfo,
  SourceControlRepositoryLookupInput,
} from "../sourceControl.ts";
import type {
  T3ChatImportDiscoverInput,
  T3ChatImportDiscoverResult,
  T3ChatImportRunInput,
  T3ChatImportRunResult,
} from "../t3ChatImport.ts";
import type {
  TerminalAttachInput,
  TerminalAttachStreamEvent,
  TerminalClearInput,
  TerminalCloseInput,
  TerminalMetadataStreamEvent,
  TerminalOpenInput,
  TerminalResizeInput,
  TerminalRestartInput,
  TerminalSessionSnapshot,
  TerminalWriteInput,
} from "../terminal.ts";
import type { PreviewNavigateInput, PreviewRefreshInput } from "./previewInput.ts";
import type { AssemblyAiStreamingTokenResult } from "./speechStreaming.ts";
import type {
  ImprovePromptInput,
  ProjectSpeechProfile,
  ProjectSpeechProfileInput,
  ProjectSpeechProfileListResult,
  ProjectTextTransformResult,
  TranslateTranscriptInput,
} from "./speech.ts";

// Resolve one API per environment; never route remote state through the local desktop bridge.
export interface EnvironmentApi {
  terminal: {
    open: (input: typeof TerminalOpenInput.Encoded) => Promise<TerminalSessionSnapshot>;
    attach: (
      input: typeof TerminalAttachInput.Encoded,
      callback: (event: TerminalAttachStreamEvent) => void,
      options?: {
        onResubscribe?: () => void;
      },
    ) => () => void;
    write: (input: typeof TerminalWriteInput.Encoded) => Promise<void>;
    resize: (input: typeof TerminalResizeInput.Encoded) => Promise<void>;
    clear: (input: typeof TerminalClearInput.Encoded) => Promise<void>;
    restart: (input: typeof TerminalRestartInput.Encoded) => Promise<TerminalSessionSnapshot>;
    close: (input: typeof TerminalCloseInput.Encoded) => Promise<void>;
    onMetadata: (
      callback: (event: TerminalMetadataStreamEvent) => void,
      options?: {
        onResubscribe?: () => void;
      },
    ) => () => void;
  };
  projects: {
    listEntries: (input: ProjectListEntriesInput) => Promise<ProjectListEntriesResult>;
    readFile: (input: ProjectReadFileInput) => Promise<ProjectReadFileResult>;
    searchEntries: (input: ProjectSearchEntriesInput) => Promise<ProjectSearchEntriesResult>;
    writeFile: (input: ProjectWriteFileInput) => Promise<ProjectWriteFileResult>;
  };
  filesystem: {
    browse: (input: FilesystemBrowseInput) => Promise<FilesystemBrowseResult>;
  };
  assets: {
    createUrl: (input: AssetCreateUrlInput) => Promise<AssetCreateUrlResult>;
  };
  server: {
    getConfig: () => Promise<ServerConfig>;
    /**
     * Refresh provider snapshots. When `input.instanceId` is supplied only that
     * configured instance is probed; otherwise every configured instance is
     * refreshed.
     */
    refreshProviders: (input?: {
      readonly instanceId?: ProviderInstanceId;
    }) => Promise<ServerProviderUpdatedPayload>;
    updateProvider: (input: ServerProviderUpdateInput) => Promise<ServerProviderUpdatedPayload>;
    upsertKeybinding: (input: ServerUpsertKeybindingInput) => Promise<ServerUpsertKeybindingResult>;
    removeKeybinding: (input: ServerRemoveKeybindingInput) => Promise<ServerRemoveKeybindingResult>;
    getSettings: () => Promise<ServerSettings>;
    updateSettings: (patch: ServerSettingsPatch) => Promise<ServerSettings>;
    createAssemblyAiStreamingToken: (
      input: ProjectSpeechProfileInput,
    ) => Promise<AssemblyAiStreamingTokenResult>;
    discoverSourceControl: () => Promise<SourceControlDiscoveryResult>;
    getTraceDiagnostics: () => Promise<ServerTraceDiagnosticsResult>;
    getProcessDiagnostics: () => Promise<ServerProcessDiagnosticsResult>;
    getProcessResourceHistory: (
      input: ServerProcessResourceHistoryInput,
    ) => Promise<ServerProcessResourceHistoryResult>;
    signalProcess: (input: ServerSignalProcessInput) => Promise<ServerSignalProcessResult>;
  };
  speech: {
    getProjectProfile: (input: ProjectSpeechProfileInput) => Promise<ProjectSpeechProfile | null>;
    listProjectProfiles: () => Promise<ProjectSpeechProfileListResult>;
    indexProject: (input: ProjectSpeechProfileInput) => Promise<ProjectSpeechProfile>;
    createBasicProjectProfile: (input: ProjectSpeechProfileInput) => Promise<ProjectSpeechProfile>;
    translateTranscript: (input: TranslateTranscriptInput) => Promise<ProjectTextTransformResult>;
  };
  prompt: {
    improve: (input: ImprovePromptInput) => Promise<ProjectTextTransformResult>;
  };
  plan: {
    reviewParallelism: (input: PlanParallelismReviewInput) => Promise<PlanParallelismReviewResult>;
  };
  chatImport: {
    discover: (input?: T3ChatImportDiscoverInput) => Promise<T3ChatImportDiscoverResult>;
    run: (input: T3ChatImportRunInput) => Promise<T3ChatImportRunResult>;
  };
  harnessChatSync: {
    sources: (input?: HarnessChatSyncSourcesInput) => Promise<HarnessChatSyncSourcesResult>;
    list: (input: HarnessChatSyncListInput) => Promise<HarnessChatSyncListResult>;
    run: (input: HarnessChatSyncRunInput) => Promise<HarnessChatSyncRunResult>;
    status: (input: HarnessChatSyncStatusInput) => Promise<HarnessChatSyncStatusResult>;
  };
  skills: {
    list: (input: SkillListInput) => Promise<SkillListResult>;
    discoverImportSources: (
      input?: SkillDiscoverImportSourcesInput,
    ) => Promise<SkillDiscoverImportSourcesResult>;
    importSources: (input: SkillImportSourcesInput) => Promise<SkillImportSourcesResult>;
    create: (input: SkillCreateInput) => Promise<SkillMutationResult>;
    update: (input: SkillUpdateInput) => Promise<SkillMutationResult>;
    rename: (input: SkillRenameInput) => Promise<SkillMutationResult>;
    delete: (input: SkillDeleteInput) => Promise<SkillListResult>;
    setEnabled: (input: SkillSetEnabledInput) => Promise<SkillMutationResult>;
  };
  mcp: {
    list: (input?: McpListInput) => Promise<McpListResult>;
    discoverImportSources: (
      input?: McpDiscoverImportSourcesInput,
    ) => Promise<McpDiscoverImportSourcesResult>;
    create: (input: McpCreateInput) => Promise<McpMutationResult>;
    update: (input: McpUpdateInput) => Promise<McpMutationResult>;
    delete: (input: McpDeleteInput) => Promise<McpMutationResult>;
    setEnabled: (input: McpSetEnabledInput) => Promise<McpMutationResult>;
    setProviderEnabled: (input: McpSetProviderEnabledInput) => Promise<McpSetProviderEnabledResult>;
    importCursorJson: (input: McpImportCursorJsonInput) => Promise<McpMutationResult>;
    importSources: (input: McpImportSourcesInput) => Promise<McpMutationResult>;
    exportCursorJson: (input?: McpExportCursorJsonInput) => Promise<McpCursorJsonResult>;
    providerStatus: (input?: McpProviderStatusInput) => Promise<McpProviderStatusResult>;
    runtimeContexts: (input: McpRuntimeContextsInput) => Promise<McpRuntimeContextsResult>;
    runtimeContextChanges: (
      input: McpRuntimeContextChangesInput,
      callback: (change: McpRuntimeContextChange) => void,
      options?: { onResubscribe?: () => void },
    ) => () => void;
    runtimeSnapshot: (input: McpRuntimeSnapshotInput) => Promise<McpRuntimeSnapshot>;
    runtimeChanges: (
      input: McpRuntimeChangesInput,
      callback: (change: McpRuntimeChange) => void,
      options?: { onResubscribe?: () => void },
    ) => () => void;
    runtimeServerDetails: (
      input: McpRuntimeServerDetailsInput,
    ) => Promise<McpRuntimeServerDetailsResult>;
    runtimeAction: (input: McpRuntimeActionInput) => Promise<McpRuntimeActionResult>;
  };
  sourceControl: {
    lookupRepository: (
      input: SourceControlRepositoryLookupInput,
    ) => Promise<SourceControlRepositoryInfo>;
    cloneRepository: (
      input: SourceControlCloneRepositoryInput,
    ) => Promise<SourceControlCloneRepositoryResult>;
    publishRepository: (
      input: SourceControlPublishRepositoryInput,
    ) => Promise<SourceControlPublishRepositoryResult>;
  };
  vcs: {
    listRefs: (input: VcsListRefsInput) => Promise<VcsListRefsResult>;
    createWorktree: (input: VcsCreateWorktreeInput) => Promise<VcsCreateWorktreeResult>;
    removeWorktree: (input: VcsRemoveWorktreeInput) => Promise<void>;
    createRef: (input: VcsCreateRefInput) => Promise<VcsCreateRefResult>;
    switchRef: (input: VcsSwitchRefInput) => Promise<VcsSwitchRefResult>;
    init: (input: VcsInitInput) => Promise<void>;
    pull: (input: VcsPullInput) => Promise<VcsPullResult>;
    refreshStatus: (input: VcsStatusInput) => Promise<VcsStatusResult>;
    onStatus: (
      input: VcsStatusInput,
      callback: (status: VcsStatusResult) => void,
      options?: {
        onResubscribe?: () => void;
      },
    ) => () => void;
  };
  git: {
    resolvePullRequest: (input: GitPullRequestRefInput) => Promise<GitResolvePullRequestResult>;
    preparePullRequestThread: (
      input: GitPreparePullRequestThreadInput,
    ) => Promise<GitPreparePullRequestThreadResult>;
    subscribeWorkbench: (
      input: GitWorkbenchInput,
      callback: (event: GitWorkbenchStreamEvent) => void,
      options?: { onResubscribe?: () => void },
    ) => () => void;
    refreshWorkbench: (input: GitWorkbenchInput) => Promise<GitWorkbenchSnapshot>;
    getRepositoryInsights: (
      input: GitRepositoryInsightsInput,
    ) => Promise<GitRepositoryInsightsResult>;
    listHistory: (input: GitHistoryListInput) => Promise<GitHistoryListResult>;
    getCommitDetail: (input: GitCommitDetailInput) => Promise<GitCommitDetailResult>;
    getCommitFileDiff: (input: GitCommitFileDiffInput) => Promise<GitCommitFileDiffResult>;
    getChangesDiff: (input: GitChangesDiffInput) => Promise<GitChangesDiffResult>;
    getInteractiveRebasePlan: (
      input: GitInteractiveRebasePlanInput,
    ) => Promise<GitInteractiveRebasePlanResult>;
    applyChangeSelection: (
      input: GitApplyChangeSelectionInput,
    ) => Promise<GitApplyChangeSelectionResult>;
    runWorkbenchOperation: (
      input: GitWorkbenchRunOperationInput,
      callback: (event: GitWorkbenchOperationEvent) => void,
    ) => Promise<void>;
    listUndoSnapshots: (input: GitUndoSnapshotsListInput) => Promise<GitUndoSnapshotsListResult>;
    createUndoSnapshot: (input: GitUndoSnapshotCreateInput) => Promise<GitUndoSnapshotCreateResult>;
    restoreUndoSnapshot: (
      input: GitUndoSnapshotRestoreInput,
    ) => Promise<GitUndoSnapshotRestoreResult>;
    upsertQueuedWorkflow: (
      input: GitQueuedWorkflowUpsertInput,
    ) => Promise<GitQueuedWorkflowUpsertResult>;
    cancelQueuedWorkflow: (
      input: GitQueuedWorkflowCancelInput,
    ) => Promise<GitQueuedWorkflowCancelResult>;
  };
  review: {
    getDiffPreview: (input: ReviewDiffPreviewInput) => Promise<ReviewDiffPreviewResult>;
    getDiffFileContents: (
      input: ReviewDiffFileContentsInput,
    ) => Promise<ReviewDiffFileContentsResult>;
  };

  preview: {
    open: (input: typeof PreviewOpenInput.Encoded) => Promise<PreviewSessionSnapshot>;
    navigate: (input: typeof PreviewNavigateInput.Encoded) => Promise<PreviewSessionSnapshot>;
    resize: (input: typeof PreviewResizeInput.Encoded) => Promise<PreviewSessionSnapshot>;
    refresh: (input: typeof PreviewRefreshInput.Encoded) => Promise<void>;
    close: (input: typeof PreviewCloseInput.Encoded) => Promise<void>;
    list: (input: typeof PreviewListInput.Encoded) => Promise<PreviewListResult>;
    reportStatus: (input: typeof PreviewReportStatusInput.Encoded) => Promise<void>;
    automation: {
      connect: (
        input: PreviewAutomationHost,
        callback: (event: PreviewAutomationStreamEvent) => void,
        options?: { onResubscribe?: () => void },
      ) => () => void;
      respond: (response: PreviewAutomationResponse) => Promise<void>;
      focusHost: (input: PreviewAutomationHostFocus) => Promise<void>;
    };
    onEvent: (
      callback: (event: PreviewEvent) => void,
      options?: { onResubscribe?: () => void },
    ) => () => void;
    subscribePorts: (
      callback: (servers: DiscoveredLocalServerList) => void,
      options?: { onResubscribe?: () => void },
    ) => () => void;
  };
}
