import * as Schema from "effect/Schema";
import { ForwardCompatibleOptional, IsoDateTime, TrimmedNonEmptyString } from "../baseSchemas.ts";
import { DeepPlanProviderCapability } from "../deepPlanning.ts";
import {
  ServerProviderAuthCapabilities,
  ServerProviderFetchWorkers,
  ServerProviderNativeSubagents,
  ServerProviderPlan,
  ServerProviderRateLimit,
  ServerProviderRuntimeCapabilities,
  ServerProviderVoiceInput,
} from "./serverProvider.ts";

export const BetterT3ProviderAuthFields = {
  accountId: Schema.optional(TrimmedNonEmptyString),
  expiresAt: Schema.optional(IsoDateTime),
  capabilities: Schema.optional(ServerProviderAuthCapabilities),
  plan: Schema.optional(ServerProviderPlan),
};

export const BetterT3ProviderModelFields = {
  isVerified: Schema.optional(Schema.Boolean),
  isSelectable: Schema.optional(Schema.Boolean),
  unavailableReason: Schema.optional(TrimmedNonEmptyString),
};

export const BetterT3ServerProviderFields = {
  deepPlanning: ForwardCompatibleOptional(DeepPlanProviderCapability),
  // Runs a saved app's AI jobs. Servers before `agentAppsVersion` 9 omit it and run them only on
  // Codex and Claude.
  supportsAgentApps: Schema.optional(Schema.Boolean),
  nativeSubagents: Schema.optional(ServerProviderNativeSubagents),
  fetchWorkers: Schema.optional(ServerProviderFetchWorkers),
  runtimeCapabilities: Schema.optional(ServerProviderRuntimeCapabilities),
  voiceInput: Schema.optional(ServerProviderVoiceInput),
  rateLimit: Schema.optional(ServerProviderRateLimit),
};

export const BetterT3ServerConfigFields = {
  /** Whether subagent detail reads support bounded activity windows. */
  subagentSnapshotPagination: Schema.optionalKey(Schema.Boolean),
  /** Whether thread reads accept the reasoningMessages opt-in. */
  reasoningMessages: Schema.optionalKey(Schema.Boolean),
  /** Settings patches may carry `onePasswordVault`, and the `vault.*` methods exist. */
  onePasswordVault: Schema.optionalKey(Schema.Boolean),
};
