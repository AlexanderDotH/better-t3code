import * as Schema from "effect/Schema";
import { ForwardCompatibleOptional, PositiveInt } from "../baseSchemas.ts";
import { DeepPlanEnvironmentCapability } from "../deepPlanning.ts";

/** Every key stays optional: an older or upstream server omits it, and clients then hide the feature. */
export const BetterT3EnvironmentCapabilityFields = {
  threadRetry: Schema.optionalKey(Schema.Boolean),
  deepPlanning: ForwardCompatibleOptional(DeepPlanEnvironmentCapability),
  /** Missing on older servers; clients must not start endpoint discovery without it. */
  aiEndpointDiscovery: Schema.optionalKey(Schema.Boolean),
  /** Server persists remembered composer choices per project. */
  projectChatSettings: Schema.optionalKey(Schema.Boolean),
  /** Answers `orchestration.aiSearchThreads`; clients ask only servers that advertise it. */
  threadAiSearch: Schema.optionalKey(Schema.Boolean),
  /** Server can create an independent thread from a completed message or
      proposed plan. Absent on older servers, so clients hide fork actions. */
  threadForking: Schema.optionalKey(Schema.Boolean),
  /** Server can retry an interrupted turn from its existing user message
      without appending a duplicate message. */
  interruptedTurnRetry: Schema.optionalKey(Schema.Boolean),
  messageEditing: Schema.optionalKey(Schema.Boolean),
  /** Supports paragraph streaming and the canonical responseStreamingMode setting. */
  responseStreamingModes: Schema.optionalKey(Schema.Boolean),
  /** Versioned, Git-specific repository workbench RPC surface. Missing on
      older servers, so clients retain compact VCS controls and do not issue
      workbench requests when this field is absent. */
  gitWorkbenchVersion: Schema.optionalKey(PositiveInt),
  /** Versioned MCP workspace and provider-context subscription surface.
      Missing on older servers, so clients retain configuration-only MCP UI
      and do not issue workspace-specific runtime requests. */
  mcpWorkspaceVersion: Schema.optionalKey(PositiveInt),
  toolsBoardVersion: Schema.optionalKey(PositiveInt),
  betterT3ExtensionsVersion: Schema.optionalKey(PositiveInt),
  extensionStoreVersion: Schema.optionalKey(PositiveInt),
  /** Versioned Fetch, prompt-improvement, plan-review, subagent, and transcript surface.
      Missing on older servers, so clients do not present extended agent actions. */
  agentWorkflowVersion: Schema.optionalKey(PositiveInt),
  /** Versioned provider, skill, speech, and import administration surface.
      Missing on older servers, so clients retain connection-only settings. */
  environmentSettingsVersion: Schema.optionalKey(PositiveInt),
  supportsSpeechDictationProcessing: Schema.optionalKey(Schema.Boolean),
  supportsAdvancedVoiceDictation: Schema.optionalKey(Schema.Boolean),
  supportsVoiceMode: Schema.optionalKey(Schema.Boolean),
  visualizationsVersion: Schema.optionalKey(PositiveInt),
  /** Agent UI response guidance (`chat.agentUi`). Missing on older servers, which never send it. */
  agentUiVersion: Schema.optionalKey(PositiveInt),
  messageReplies: Schema.optionalKey(Schema.Boolean),
  inlineMessageReplies: Schema.optionalKey(Schema.Boolean),
  /** Versioned project metadata and agent-coordination administration surface.
      Missing on older servers, so clients keep project settings read-only. */
  projectSettingsVersion: Schema.optionalKey(PositiveInt),
  /** Provider-native historical chat discovery, import, and resume linkage.
      Missing on older servers, so clients hide harness sync controls. */
  harnessChatSyncVersion: Schema.optionalKey(PositiveInt),
  /** Saved agent apps (`agentApps.*`). Missing on older servers, so clients hide them.
      Version 5 adds permissions and the archive. Version 4 adds stored records. Version 3 adds background jobs, pins and favorites.
      Version 2 adds large-file upload and download, ranged text reads, `saveAs`, and agents;
      on version 1 clients upload only through `agentApps.uploadFile` and hide the rest. */
  agentAppsVersion: Schema.optionalKey(PositiveInt),
  /** Project knowledge (`projectKnowledge.*`) and the `project_knowledge` MCP tool. */
  projectKnowledgeVersion: Schema.optionalKey(PositiveInt),
  decisionModelsVersion: Schema.optionalKey(PositiveInt),
  contextCompactionVersion: Schema.optionalKey(PositiveInt),
  /** Versioned adaptive admission and provider-process suspension policies.
      Missing on older servers, so clients do not expose policy switches that
      the environment cannot enforce. */
  resourceProtectionVersion: Schema.optionalKey(PositiveInt),
  /** Versioned read-only resource telemetry and diagnostics surface.
      Missing on older servers, so clients hide diagnostics rather than
      assuming the RPC and stream contracts exist. */
  resourceDiagnosticsVersion: Schema.optionalKey(PositiveInt),
  midChatProviderSwitching: Schema.optionalKey(Schema.Boolean),
  htmlDocumentAnnotation: Schema.optionalKey(Schema.Boolean),
};
