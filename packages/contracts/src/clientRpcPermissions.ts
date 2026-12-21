import * as Schema from "effect/Schema";
import {
  GitPreparePullRequestThreadInput,
  GitRunStackedActionInput,
  VcsCreateWorktreeInput,
} from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.extensionsCommand]: AuthTerminalOperateScope,
  [WS_METHODS.agentAppsSave]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsSetCredential]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsClearCredential]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsUploadFile]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsDeleteFile]: AuthOrchestrationOperateScope,
  // Sends a request with the app's stored credentials.
  [WS_METHODS.agentAppsRequest]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsPrepareUpload]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsImportContents]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsSetPreferences]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsCancelAgent]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsStartAgent]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsSaveRecord]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsDeleteRecord]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsClearData]: AuthOrchestrationOperateScope,
  [WS_METHODS.agentAppsArchiveCommand]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectKnowledgeSaveNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectKnowledgeDeleteNote]: AuthOrchestrationOperateScope,
  [WS_METHODS.serverCreateAssemblyAiStreamingToken]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechStartStreamingSession]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechPushStreamingAudio]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechFinishStreamingSession]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechCancelStreamingSession]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechIndexProject]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechCreateBasicProjectProfile]: AuthOrchestrationOperateScope,
  [WS_METHODS.speechProcessDictation]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: AuthOrchestrationOperateScope,
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  [WS_METHODS.previewNavigate]: AuthPreviewOperateScope,
  [WS_METHODS.previewPickElementAt]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  [WS_METHODS.speechClearLearnedVocabulary]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // Listing models spends the stored API key, so only those who can choose a model may.
  [WS_METHODS.serverListTextGeneratorModels]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.serverGetVoiceModelRanking]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  // The server runs an approved layout command: approving one is running code there, as a terminal does.
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsShare]: AuthOrchestrationOperateScope,
  [WS_METHODS.toolsAdoptMcpServer]: AuthProvidersManageScope,
  [WS_METHODS.skillsUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsRename]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.skillsImportSources]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpSetProviderEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpImportCursorJson]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpImportSources]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpRuntimeAction]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  // Revealing hands out a 1Password value; reading an item and reloading run `op` on the host.
  [WS_METHODS.vaultReadItem]: AuthProvidersManageScope,
  [WS_METHODS.vaultReveal]: AuthProvidersManageScope,
  [WS_METHODS.vaultReload]: AuthProvidersManageScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // Moving a thread ends its work here and starts it on the linked environment.
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  // Send stores and sends a report from a thread's turn: the bar of running that thread.
  [WS_METHODS.agentFeedbackAnswerRequest]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeCreateWorktree = Schema.decodeUnknownSync(VcsCreateWorktreeInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.extensionsCommand || method === WS_METHODS.extensionsSubscribe)
    return [AuthTerminalOperateScope, AuthOrchestrationOperateScope];
  // Existing orchestration actions migrate incrementally; resultless Retry uses the guarded command.
  if (
    method === ORCHESTRATION_V2_WS_METHODS.dispatchCommand &&
    input !== undefined &&
    (typeof input !== "object" ||
      input === null ||
      !("type" in input) ||
      input.type !== "message.retry")
  )
    return [];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  // Naming a thread runs the project's setup script for it.
  if (method === WS_METHODS.vcsCreateWorktree && input !== undefined) {
    if (decodeCreateWorktree(input).threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Handing out access takes holding it: the caller gets back a credential it can spend itself.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined) {
    const held = mcpClientScopes(decodeLinkPairing(input).access);
    return [AuthAccessWriteScope, ...held];
  }
  if (method === WS_METHODS.guestShareCreate) {
    return [AuthAccessWriteScope, AuthOrchestrationReadScope];
  }
  // Checking a secret source resolves a caller-named reference and applies it to providers.
  if (method === WS_METHODS.serverCheckSecretSource) {
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
