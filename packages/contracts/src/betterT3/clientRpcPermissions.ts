import * as Schema from "effect/Schema";

import {
  AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "../auth.ts";
import { VcsCreateWorktreeInput } from "../git.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "../orchestrationV2.ts";
import { WS_METHODS } from "../rpc.ts";

export const BETTER_T3_CLIENT_GUARDED_RPC_SCOPES = {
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
  [WS_METHODS.previewNavigate]: AuthPreviewOperateScope,
  [WS_METHODS.previewPickElementAt]: AuthPreviewOperateScope,
  [WS_METHODS.speechClearLearnedVocabulary]: AuthSettingsWriteScope,
  [WS_METHODS.serverGetVoiceModelRanking]: AuthOrchestrationReadScope,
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
  // Revealing hands out a 1Password value; reading an item and reloading run `op` on the host.
  [WS_METHODS.vaultReadItem]: AuthProvidersManageScope,
  [WS_METHODS.vaultReveal]: AuthProvidersManageScope,
  [WS_METHODS.vaultReload]: AuthProvidersManageScope,
} as const;

const decodeCreateWorktree = Schema.decodeUnknownSync(VcsCreateWorktreeInput);

/** `undefined` when the shared rules and the scope table decide. */
export function betterT3ClientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] | undefined {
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
  // Naming a thread runs the project's setup script for it.
  if (method === WS_METHODS.vcsCreateWorktree && input !== undefined) {
    if (decodeCreateWorktree(input).threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  return undefined;
}
