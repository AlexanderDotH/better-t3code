import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpServerName } from "../agentTools.ts";
import { NonNegativeInt, ProjectId, TrimmedNonEmptyString, TrimmedString } from "../baseSchemas.ts";
import {
  BetterT3SettingsPatchV1,
  BetterT3SettingsV1,
  DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1,
} from "../betterT3.ts";
import { ComposerMode } from "../composerMode.ts";
import { McpServerDefinition, McpSettings } from "../mcp.ts";
import { DEFAULT_TEXT_GENERATION_MODEL } from "../model.ts";
import { ModelSelection } from "../modelSelection.ts";
import { ProviderDriverKind, ProviderInstanceId } from "../providerInstance.ts";
import { RuntimeMode } from "../providerPolicy.ts";
import { SkillSettings } from "../skills.ts";
import { OnePasswordVaultSettings, OnePasswordVaultSettingsPatch } from "../vault.ts";
import { McpProviderSelection } from "./mcpAdoption.ts";
import { AgentReasoningEffort, DEFAULT_AGENT_REASONING_EFFORT } from "./modelSupport.ts";
import { AssemblyAiVoiceSettings } from "./speech.ts";

export const MIN_PROJECT_THREAD_PREVIEW_COUNT = 1;
export const MAX_PROJECT_THREAD_PREVIEW_COUNT = 15;
export const ProjectThreadPreviewCount = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_PROJECT_THREAD_PREVIEW_COUNT,
    maximum: MAX_PROJECT_THREAD_PREVIEW_COUNT,
  }),
);
export type ProjectThreadPreviewCount = typeof ProjectThreadPreviewCount.Type;
export const DEFAULT_PROJECT_THREAD_PREVIEW_COUNT: ProjectThreadPreviewCount = 3;

export const ProjectThreadPreviewSyncRecord = Schema.Struct({
  count: ProjectThreadPreviewCount,
  updatedAt: NonNegativeInt,
  updateId: TrimmedNonEmptyString,
});
export type ProjectThreadPreviewSyncRecord = typeof ProjectThreadPreviewSyncRecord.Type;

export const CHAT_VISUAL_MODES = ["current", "classic", "better-t3"] as const;
export const ChatVisualMode = Schema.Literals(CHAT_VISUAL_MODES);
export type ChatVisualMode = typeof ChatVisualMode.Type;
export const DEFAULT_CHAT_VISUAL_MODE: ChatVisualMode = "current";

export const LegacyChatVisualMode = Schema.Literals(["current", "classic"]);
export type LegacyChatVisualMode = typeof LegacyChatVisualMode.Type;

export const ChatVisualModeSyncRecord = Schema.Struct({
  mode: LegacyChatVisualMode,
  updatedAt: NonNegativeInt,
  updateId: TrimmedNonEmptyString,
});
export type ChatVisualModeSyncRecord = typeof ChatVisualModeSyncRecord.Type;

export const ChatVisualModeSyncRecordV2 = Schema.Struct({
  mode: ChatVisualMode,
  updatedAt: NonNegativeInt,
  updateId: TrimmedNonEmptyString,
});
export type ChatVisualModeSyncRecordV2 = typeof ChatVisualModeSyncRecordV2.Type;

export function chatVisualModeToLegacyRecord(
  record: ChatVisualModeSyncRecordV2,
): ChatVisualModeSyncRecord {
  return { ...record, mode: record.mode === "better-t3" ? "current" : record.mode };
}

export function resolveChatVisualModeRecord(
  legacy: ChatVisualModeSyncRecord | null | undefined,
  v2: ChatVisualModeSyncRecordV2 | null | undefined,
): ChatVisualModeSyncRecordV2 | null {
  if (legacy == null) return v2 ?? null;
  if (v2 == null) return legacy;
  if (legacy.updatedAt !== v2.updatedAt) {
    return legacy.updatedAt > v2.updatedAt ? legacy : v2;
  }
  // An identical clock identifies the V2 record's compatible legacy mirror.
  return legacy.updateId > v2.updateId ? legacy : v2;
}

export const InterfaceLanguagePreference = Schema.Literals(["system", "en", "de"]);
export type InterfaceLanguagePreference = typeof InterfaceLanguagePreference.Type;
export const DEFAULT_INTERFACE_LANGUAGE_PREFERENCE: InterfaceLanguagePreference = "system";

export const InterfaceLanguageSyncRecord = Schema.Struct({
  preference: InterfaceLanguagePreference,
  updatedAt: NonNegativeInt,
  updateId: TrimmedNonEmptyString,
});
export type InterfaceLanguageSyncRecord = typeof InterfaceLanguageSyncRecord.Type;

const INTERFACE_LOCALE_SYNC_VERSION = 1 as const;
export const InterfaceLocalePreferenceV1 = Schema.Literals(["system", "en", "de", "fr"]);
export type InterfaceLocalePreferenceV1 = typeof InterfaceLocalePreferenceV1.Type;
export const DEFAULT_INTERFACE_LOCALE_PREFERENCE_V1: InterfaceLocalePreferenceV1 = "system";

export const InterfaceLocaleSyncRecordV1 = Schema.Struct({
  version: Schema.Literal(INTERFACE_LOCALE_SYNC_VERSION),
  preference: InterfaceLocalePreferenceV1,
  updatedAt: NonNegativeInt,
  updateId: TrimmedNonEmptyString,
});
export type InterfaceLocaleSyncRecordV1 = typeof InterfaceLocaleSyncRecordV1.Type;

export const SidebarThreadPreviewCount = ProjectThreadPreviewCount;
export type SidebarThreadPreviewCount = ProjectThreadPreviewCount;
const DEFAULT_SIDEBAR_THREAD_PREVIEW_COUNT: SidebarThreadPreviewCount =
  DEFAULT_PROJECT_THREAD_PREVIEW_COUNT;

export const MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT = -100;
export const MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT = 100;
export const ChatWidthAdjustmentPercent = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_CHAT_WIDTH_ADJUSTMENT_PERCENT,
    maximum: MAX_CHAT_WIDTH_ADJUSTMENT_PERCENT,
  }),
);
export type ChatWidthAdjustmentPercent = typeof ChatWidthAdjustmentPercent.Type;
export const DEFAULT_CHAT_WIDTH_ADJUSTMENT_PERCENT: ChatWidthAdjustmentPercent = 0;
export const DEFAULT_CHAT_WIDTH_CUSTOMIZATION_ENABLED = false;

const MIN_VOICE_MODE_PAUSE_MS = 400;
const MAX_VOICE_MODE_PAUSE_MS = 3000;
const DEFAULT_VOICE_MODE_PAUSE_MS = 1000;
export const VoiceModePauseMs = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_VOICE_MODE_PAUSE_MS, maximum: MAX_VOICE_MODE_PAUSE_MS }),
);
export type VoiceModePauseMs = typeof VoiceModePauseMs.Type;

export const VoiceInputOutputLanguage = Schema.Literals(["native", "english"]);
export type VoiceInputOutputLanguage = typeof VoiceInputOutputLanguage.Type;

export const SidebarPosition = Schema.Literals(["left", "right"]);
export type SidebarPosition = typeof SidebarPosition.Type;
const DEFAULT_SIDEBAR_POSITION: SidebarPosition = "left";

export const ContextWindowSelector = Schema.Literals(["native", "better-t3"]);
export type ContextWindowSelector = typeof ContextWindowSelector.Type;

export const ReplyPresentation = Schema.Literals(["inline", "side-chat"]);
export type ReplyPresentation = typeof ReplyPresentation.Type;
export const DEFAULT_REPLY_PRESENTATION: ReplyPresentation = "inline";

/** How the workspace card deck animates a card switch when card morphing is on. */
export const CardSwitchStyle = Schema.Literals(["ride", "stack", "spring", "draw"]);
export type CardSwitchStyle = typeof CardSwitchStyle.Type;
const DEFAULT_CARD_SWITCH_STYLE: CardSwitchStyle = "ride";

export const MIN_ANIMATION_SPEED = 0.5;
export const MAX_ANIMATION_SPEED = 2;
export const AnimationSpeed = Schema.Number.check(
  Schema.isBetween({ minimum: MIN_ANIMATION_SPEED, maximum: MAX_ANIMATION_SPEED }),
);
const DefaultAnimationSpeed = AnimationSpeed.pipe(Schema.withDecodingDefault(Effect.succeed(1)));
const AnimationSpeeds = Schema.Struct({
  micro: DefaultAnimationSpeed,
  large: DefaultAnimationSpeed,
  send: DefaultAnimationSpeed,
  scrollbar: DefaultAnimationSpeed,
  presentation: DefaultAnimationSpeed,
  streaming: DefaultAnimationSpeed,
  cards: DefaultAnimationSpeed,
});
export type AnimationCategory = keyof typeof AnimationSpeeds.Type;

export const FirstMessageTransition = Schema.Literals(["lift", "fold", "wave"]);
export type FirstMessageTransition = typeof FirstMessageTransition.Type;

const ComposerLayout = Schema.Literals(["current", "classic"]);

export const UsagePacingWorkdayHours = Schema.Literals([8, 24]);
export type UsagePacingWorkdayHours = typeof UsagePacingWorkdayHours.Type;

export const AgentEnhancementSettings = Schema.Struct({
  defaultReasoningEffort: AgentReasoningEffort.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_AGENT_REASONING_EFFORT)),
  ),
});
export type AgentEnhancementSettings = typeof AgentEnhancementSettings.Type;

export const DEFAULT_AGENT_ENHANCEMENT_SETTINGS: AgentEnhancementSettings = Schema.decodeSync(
  AgentEnhancementSettings,
)({});

export const SecretSettingValue = Schema.Struct({
  value: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  valueRedacted: Schema.optional(Schema.Boolean),
});
export type SecretSettingValue = typeof SecretSettingValue.Type;

export const AssemblyAiSpeechTranscriptionSettings = Schema.Struct({
  apiKey: SecretSettingValue.pipe(Schema.withDecodingDefault(Effect.succeed({ value: "" }))),
  voice: AssemblyAiVoiceSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  projectOverrides: Schema.Record(ProjectId, AssemblyAiVoiceSettings).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
});
export type AssemblyAiSpeechTranscriptionSettings =
  typeof AssemblyAiSpeechTranscriptionSettings.Type;

export const SpeechTranscriptionSettings = Schema.Struct({
  assemblyAi: AssemblyAiSpeechTranscriptionSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
});
export type SpeechTranscriptionSettings = typeof SpeechTranscriptionSettings.Type;

export const VoiceModeLiveModel = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("chat"),
  Schema.Struct({ instanceId: ProviderInstanceId, model: TrimmedNonEmptyString }),
]);
export type VoiceModeLiveModel = typeof VoiceModeLiveModel.Type;

export const VoiceModeSettings = Schema.Struct({
  /** `chat`: the chat's own agent orchestrates. `auto`: the fastest quick model of its provider. */
  liveModel: VoiceModeLiveModel.pipe(Schema.withDecodingDefault(Effect.succeed("chat" as const))),
  /** Per provider instance id; a provider without an entry takes part. */
  providers: Schema.Record(Schema.String, Schema.Boolean).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** Entries are `<providerInstanceId>/<model>`. */
  excludedModels: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  allowFast: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type VoiceModeSettings = typeof VoiceModeSettings.Type;

export const VoiceModeSettingsPatch = Schema.Struct({
  liveModel: Schema.optionalKey(VoiceModeLiveModel),
  providers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  excludedModels: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  allowFast: Schema.optionalKey(Schema.Boolean),
});
export type VoiceModeSettingsPatch = typeof VoiceModeSettingsPatch.Type;

export const DEFAULT_PARALLEL_PLAN_REVIEW_MODEL_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: DEFAULT_TEXT_GENERATION_MODEL,
  options: [
    { id: "reasoningEffort", value: "low" },
    { id: "serviceTier", value: "priority" },
  ],
};

/** Missing fields use current project defaults; a present empty entry preserves that choice. */
export const ProjectChatSettings = Schema.Struct({
  modelSelection: Schema.optionalKey(ModelSelection),
  runtimeMode: Schema.optionalKey(RuntimeMode),
  composerMode: Schema.optionalKey(ComposerMode),
});
export type ProjectChatSettings = typeof ProjectChatSettings.Type;

export const BitbucketSettings = Schema.Struct({
  email: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  accessToken: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  apiToken: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type BitbucketSettings = typeof BitbucketSettings.Type;

export const BetterT3ClientSettingsFields = {
  replyPresentation: ReplyPresentation.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_REPLY_PRESENTATION)),
  ),
  cardSwitchStyle: CardSwitchStyle.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CARD_SWITCH_STYLE)),
  ),
  animationSpeeds: AnimationSpeeds.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  microAnimations: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  largeTransitions: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  firstMessageTransition: FirstMessageTransition.pipe(
    Schema.withDecodingDefault(Effect.succeed("lift" as const)),
  ),
  smoothScrollbar: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  composerUsageLimitsVisible: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /** The usage limits sit in the docked thread details card instead of above the composer. */
  usageLimitsInThreadDetails: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /** The branch picker moves only the chat, into a worktree, instead of its shared checkout. */
  branchPicksOnlyThisChat: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  usagePacingEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  usagePacingWorkdayHours: UsagePacingWorkdayHours.pipe(
    Schema.withDecodingDefault(Effect.succeed(8)),
  ),
  macosWindowTransparency: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  betterT3Device: BetterT3SettingsV1.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1)),
  ),
  experimentalFetch: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  experimentalParallelPlanImplementation: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  chatVisualModeLocalRecord: Schema.NullOr(ChatVisualModeSyncRecord).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  chatVisualModeLocalRecordV2: Schema.NullOr(ChatVisualModeSyncRecordV2).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Local cache participating in cross-environment interface-language sync. */
  interfaceLanguageLocalRecord: Schema.NullOr(InterfaceLanguageSyncRecord).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  interfaceLocaleLocalRecordV1: Schema.NullOr(InterfaceLocaleSyncRecordV1).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  chatWidthCustomizationEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CHAT_WIDTH_CUSTOMIZATION_ENABLED)),
  ),
  chatWidthAdjustmentPercent: ChatWidthAdjustmentPercent.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CHAT_WIDTH_ADJUSTMENT_PERCENT)),
  ),
  planModeEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  contextWindowMeterEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  responseMetricsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  contextWindowSelector: ContextWindowSelector.pipe(
    Schema.withDecodingDefault(Effect.succeed("better-t3" as const)),
  ),
  composerLayout: ComposerLayout.pipe(Schema.withDecodingDefault(Effect.succeed("current"))),
  // Desktop resting composer: scrolling an existing thread's conversation
  // settles the composer into its single-line layout. Losing focus never does.
  composerCollapseOnScroll: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // Keep composer controls bundled by default; web and desktop users can opt
  // into expanded controls when the available composer width supports them.
  showExpandedComposerControls: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  // Provider-supplied reasoning stays hidden by default.
  // Users can opt into an expanded inline presentation on web and desktop.
  showReasoning: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Mirrors Better T3's `chat.classicSidebar` feature. The classic sidebar
  // shows only while both are on.
  legacySidebarEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Scoped project ids (`environmentId:projectId`), so a folder added again later is not hidden.
  sidebarHiddenProjects: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  // Scoped thread keys (`environmentId:threadId`) left out of this device's sidebar.
  sidebarHiddenThreads: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  sidebarPosition: SidebarPosition.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_POSITION)),
  ),
  projectThreadPreviewMigrationVersion: Schema.optionalKey(Schema.Literal(1)),
  sidebarThreadPreviewCount: SidebarThreadPreviewCount.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_THREAD_PREVIEW_COUNT)),
  ),
  voiceModePauseMs: VoiceModePauseMs.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_VOICE_MODE_PAUSE_MS)),
  ),
  voiceInputOutputLanguage: VoiceInputOutputLanguage.pipe(
    Schema.withDecodingDefault(Effect.succeed("native" as const)),
  ),
  improvePromptBeforeSend: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
};

export const BetterT3ClientSettingsPatchFields = {
  composerUsageLimitsVisible: Schema.optionalKey(Schema.Boolean),
  usageLimitsInThreadDetails: Schema.optionalKey(Schema.Boolean),
  branchPicksOnlyThisChat: Schema.optionalKey(Schema.Boolean),
  usagePacingEnabled: Schema.optionalKey(Schema.Boolean),
  usagePacingWorkdayHours: Schema.optionalKey(UsagePacingWorkdayHours),
  replyPresentation: Schema.optionalKey(ReplyPresentation),
  cardSwitchStyle: Schema.optionalKey(CardSwitchStyle),
  animationSpeeds: Schema.optionalKey(AnimationSpeeds),
  microAnimations: Schema.optionalKey(Schema.Boolean),
  largeTransitions: Schema.optionalKey(Schema.Boolean),
  firstMessageTransition: Schema.optionalKey(FirstMessageTransition),
  smoothScrollbar: Schema.optionalKey(Schema.Boolean),
  macosWindowTransparency: Schema.optionalKey(Schema.Boolean),
  betterT3Device: Schema.optionalKey(BetterT3SettingsPatchV1),
  experimentalFetch: Schema.optionalKey(Schema.Boolean),
  experimentalParallelPlanImplementation: Schema.optionalKey(Schema.Boolean),
  chatVisualModeLocalRecord: Schema.optionalKey(Schema.NullOr(ChatVisualModeSyncRecord)),
  chatVisualModeLocalRecordV2: Schema.optionalKey(Schema.NullOr(ChatVisualModeSyncRecordV2)),
  interfaceLanguageLocalRecord: Schema.optionalKey(Schema.NullOr(InterfaceLanguageSyncRecord)),
  interfaceLocaleLocalRecordV1: Schema.optionalKey(Schema.NullOr(InterfaceLocaleSyncRecordV1)),
  chatWidthCustomizationEnabled: Schema.optionalKey(Schema.Boolean),
  chatWidthAdjustmentPercent: Schema.optionalKey(ChatWidthAdjustmentPercent),
  planModeEnabled: Schema.optionalKey(Schema.Boolean),
  contextWindowMeterEnabled: Schema.optionalKey(Schema.Boolean),
  responseMetricsEnabled: Schema.optionalKey(Schema.Boolean),
  contextWindowSelector: Schema.optionalKey(ContextWindowSelector),
  composerLayout: Schema.optionalKey(ComposerLayout),
  composerCollapseOnScroll: Schema.optionalKey(Schema.Boolean),
  showExpandedComposerControls: Schema.optionalKey(Schema.Boolean),
  showReasoning: Schema.optionalKey(Schema.Boolean),
  legacySidebarEnabled: Schema.optionalKey(Schema.Boolean),
  sidebarHiddenProjects: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  sidebarHiddenThreads: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  sidebarPosition: Schema.optionalKey(SidebarPosition),
  projectThreadPreviewMigrationVersion: Schema.optionalKey(Schema.Literal(1)),
  sidebarThreadPreviewCount: Schema.optionalKey(SidebarThreadPreviewCount),
  voiceModePauseMs: Schema.optionalKey(VoiceModePauseMs),
  voiceInputOutputLanguage: Schema.optionalKey(VoiceInputOutputLanguage),
  improvePromptBeforeSend: Schema.optionalKey(Schema.Boolean),
};

export const BetterT3ServerSettingsFields = {
  betterT3Environment: BetterT3SettingsV1.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CLEAN_BETTER_T3_SETTINGS_V1)),
  ),
  projectThreadPreviewSyncRecord: Schema.optionalKey(ProjectThreadPreviewSyncRecord),
  chatVisualModeSyncRecord: Schema.optionalKey(ChatVisualModeSyncRecord),
  chatVisualModeSyncRecordV2: Schema.optionalKey(ChatVisualModeSyncRecordV2),
  interfaceLanguageSyncRecord: Schema.optionalKey(InterfaceLanguageSyncRecord),
  interfaceLocaleSyncRecordV1: Schema.optionalKey(InterfaceLocaleSyncRecordV1),
  enableLegacyTokenStreaming: Schema.optionalKey(Schema.Boolean),
  /** @deprecated Read-only compatibility mirror for older clients. */
  enableAssistantStreaming: Schema.optionalKey(Schema.Boolean),
  /** Fold once so restarts cannot undo later UI resets. */
  projectChatSettings: Schema.Record(ProjectId, ProjectChatSettings).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  contextCompactionModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  autoReasoningModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  fetchModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  voiceTranslationModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  parallelPlanReviewModelSelection: ModelSelection.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PARALLEL_PLAN_REVIEW_MODEL_SELECTION)),
  ),
  deepPlanReviewModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  agentEnhancement: AgentEnhancementSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  usageHardBudgetEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  bitbucket: BitbucketSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  cursorKeychainUsageEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  onePasswordVault: OnePasswordVaultSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  speechTranscription: SpeechTranscriptionSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  voiceMode: VoiceModeSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  mcp: McpSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  skills: SkillSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** An absent entry includes all provider instances. */
  mcpServerProviders: Schema.Record(McpServerName, McpProviderSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
};

const AgentEnhancementSettingsPatch = Schema.Struct({
  defaultReasoningEffort: Schema.optionalKey(AgentReasoningEffort),
});

const SecretSettingValuePatch = Schema.Struct({
  value: Schema.optionalKey(TrimmedString),
  valueRedacted: Schema.optionalKey(Schema.Boolean),
});

export const BetterT3ServerSettingsPatchFields = {
  betterT3Environment: Schema.optionalKey(BetterT3SettingsPatchV1),
  projectThreadPreviewSyncRecord: Schema.optionalKey(ProjectThreadPreviewSyncRecord),
  chatVisualModeSyncRecord: Schema.optionalKey(ChatVisualModeSyncRecord),
  chatVisualModeSyncRecordV2: Schema.optionalKey(ChatVisualModeSyncRecordV2),
  interfaceLanguageSyncRecord: Schema.optionalKey(InterfaceLanguageSyncRecord),
  interfaceLocaleSyncRecordV1: Schema.optionalKey(InterfaceLocaleSyncRecordV1),
  enableLegacyTokenStreaming: Schema.optionalKey(Schema.Boolean),
  /** @deprecated Use `enableLegacyTokenStreaming`. Kept for mixed-version clients. */
  enableAssistantStreaming: Schema.optionalKey(Schema.Boolean),
  /** Each entry replaces all remembered choices; `null` deletes it and `{}` uses defaults. */
  projectChatSettings: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.NullOr(ProjectChatSettings)),
  ),
  contextCompactionModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  autoReasoningModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  // Fetch selection is an atomic value: provider, model, and traits must
  // always be replaced together so a patch cannot mix two runtimes.
  fetchModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  voiceTranslationModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  deepPlanReviewModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  agentEnhancement: Schema.optionalKey(AgentEnhancementSettingsPatch),
  /** An empty token clears it; an omitted one keeps what the server has. */
  bitbucket: Schema.optionalKey(
    Schema.Struct({
      email: Schema.optionalKey(TrimmedString),
      accessToken: Schema.optionalKey(TrimmedString),
      apiToken: Schema.optionalKey(TrimmedString),
    }),
  ),
  speechTranscription: Schema.optionalKey(
    Schema.Struct({
      assemblyAi: Schema.optionalKey(
        Schema.Struct({
          apiKey: Schema.optionalKey(SecretSettingValuePatch),
          voice: Schema.optionalKey(AssemblyAiVoiceSettings),
          projectOverrides: Schema.optionalKey(
            Schema.Record(ProjectId, Schema.NullOr(AssemblyAiVoiceSettings)),
          ),
        }),
      ),
    }),
  ),
  voiceMode: Schema.optionalKey(VoiceModeSettingsPatch),
  mcp: Schema.optionalKey(
    Schema.Struct({
      servers: Schema.optionalKey(Schema.Array(McpServerDefinition)),
    }),
  ),
  skills: Schema.optionalKey(
    Schema.Struct({
      disabledSkillIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    }),
  ),
  usageHardBudgetEnabled: Schema.optionalKey(Schema.Boolean),
  cursorKeychainUsageEnabled: Schema.optionalKey(Schema.Boolean),
  onePasswordVault: Schema.optionalKey(OnePasswordVaultSettingsPatch),
  mcpServerProviders: Schema.optionalKey(
    Schema.Record(McpServerName, Schema.NullOr(McpProviderSelection)),
  ),
};

export const BETTER_T3_PROVIDER_SETTING_KEYS: ReadonlySet<string> = new Set([
  "mcpServerProviders",
  "mcp",
  "onePasswordVault",
]);

/** Runs after the shared default rules, so an unlisted driver keeps the default of its saved settings. */
export const betterT3DefaultEnabledForDriver = (
  driver: ProviderDriverKind,
  legacyDefaults: Readonly<Record<string, { readonly enabled?: boolean } | undefined>>,
): boolean =>
  driver !== "grok" &&
  driver !== "openaiCompatible" &&
  driver !== "lmstudio" &&
  driver !== "fireworks" &&
  (legacyDefaults[driver]?.enabled ?? true);
