import type { ORCHESTRATION_V2_WS_METHODS, WS_METHODS } from "@t3tools/contracts";

export type BetterT3SubscriptionRpcTag =
  | typeof WS_METHODS.subscribeResourceProtection
  | typeof WS_METHODS.extensionsSubscribe
  | typeof WS_METHODS.agentAppsSubscribe
  | typeof WS_METHODS.gitSubscribeWorkbench
  | typeof WS_METHODS.mcpRuntimeContextChanges
  | typeof WS_METHODS.mcpRuntimeChanges
  | typeof ORCHESTRATION_V2_WS_METHODS.subscribeInlineReplies
  | typeof ORCHESTRATION_V2_WS_METHODS.aiSearchThreads
  | typeof WS_METHODS.vaultSubscribeStatus;

export type BetterT3StreamCommandRpcTag =
  | typeof WS_METHODS.serverDiscoverAiEndpoints
  | typeof WS_METHODS.serverProviderAuthConnect
  | typeof WS_METHODS.gitRunWorkbenchOperation;
