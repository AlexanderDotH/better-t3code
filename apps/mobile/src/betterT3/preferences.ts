import { resolveInterfaceLocaleSyncRecord } from "@t3tools/client-runtime/interface-language-sync";
import {
  AnimationSpeed,
  AppearanceContrast,
  BetterT3SettingsV1,
  type BetterT3SettingsV1 as BetterT3SettingsV1Type,
  bootstrapBetterT3SettingsV1,
  BrowserCustomSearchUrl,
  BrowserSearchEngine,
  ChatVisualModeSyncRecord,
  type ChatVisualModeSyncRecord as ChatVisualModeSyncRecordType,
  ChatVisualModeSyncRecordV2,
  type ChatVisualModeSyncRecordV2 as ChatVisualModeSyncRecordV2Type,
  DEFAULT_SERVER_SETTINGS,
  DiffColorScheme,
  EffortDisplay,
  FontFamilyPreference,
  InterfaceLanguageSyncRecord,
  type InterfaceLanguageSyncRecord as InterfaceLanguageSyncRecordType,
  InterfaceLocaleSyncRecordV1,
  type InterfaceLocaleSyncRecordV1 as InterfaceLocaleSyncRecordV1Type,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  ProjectThreadPreviewSyncRecord,
  type ProjectThreadPreviewSyncRecord as ProjectThreadPreviewSyncRecordType,
  ProviderInstanceId,
  ReplyPresentation,
  type SidebarProjectGroupingMode,
  type SidebarProjectSortOrder,
  type SidebarThreadSortOrder,
  TimestampFormat,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeProjectThreadPreviewSyncRecord = Schema.decodeUnknownOption(
  ProjectThreadPreviewSyncRecord,
);
const decodeChatVisualModeSyncRecord = Schema.decodeUnknownOption(ChatVisualModeSyncRecord);
const decodeChatVisualModeSyncRecordV2 = Schema.decodeUnknownOption(ChatVisualModeSyncRecordV2);
const decodeInterfaceLanguageSyncRecord = Schema.decodeUnknownOption(InterfaceLanguageSyncRecord);
const decodeInterfaceLocaleSyncRecordV1 = Schema.decodeUnknownOption(InterfaceLocaleSyncRecordV1);
const isAnimationSpeed = Schema.is(AnimationSpeed);
const decodeBetterT3SettingsV1 = Schema.decodeUnknownOption(BetterT3SettingsV1);
const decodeReplyPresentation = Schema.decodeUnknownOption(ReplyPresentation);
const decodeChecklistExpansion = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Boolean),
);

const isTimestampFormat = Schema.is(TimestampFormat);
const isAppearanceContrast = Schema.is(AppearanceContrast);
const isFontFamilyPreference = Schema.is(FontFamilyPreference);
const isEffortDisplay = Schema.is(EffortDisplay);
const isDiffColorScheme = Schema.is(DiffColorScheme);
const isBrowserSearchEngine = Schema.is(BrowserSearchEngine);
const isBrowserCustomSearchUrl = Schema.is(BrowserCustomSearchUrl);

const MOBILE_BETTER_T3_BOOLEAN_MIRRORS = [
  ["experimentalFetch", "agent.fetch"],
  ["experimentalParallelPlanImplementation", "agent.parallelPlanImplementation"],
  ["improvePromptBeforeSend", "agent.promptImprovement"],
  ["planModeEnabled", "agent.planMode"],
  ["legacyThreadListEnabled", "chat.classicSidebar"],
] as const satisfies ReadonlyArray<readonly [keyof BetterT3Preferences, string]>;

/** Fork keys of the stored preferences. They sit beside upstream's keys in the same JSON object. */
export interface BetterT3Preferences {
  readonly composerUsageLimitsVisible?: boolean;
  /** Picking a branch moves only the chat, into a worktree, instead of its shared checkout. */
  readonly branchPicksOnlyThisChat?: boolean;
  readonly contextWindowMeterEnabled?: boolean;
  readonly responseMetricsEnabled?: boolean;
  readonly usagePacingEnabled?: boolean;
  readonly usagePacingWorkdayHours?: 8 | 24;
  /** Device-local Better T3 registry values, including clean/existing migration provenance. */
  readonly betterT3Device?: BetterT3SettingsV1Type;
  readonly presentationAnimationSpeed?: number;
  /** Project groups showing their settled chats in a grouped thread list. */
  readonly openSettledProjectGroups?: readonly string[];
  readonly boringThreadListEnabled?: boolean;
  readonly olderProjectsExpanded?: boolean;
  readonly deepPlanChecklistExpandedByThread?: Readonly<Record<string, boolean>>;
  /** Offline mirror of the newest synchronized per-project Classic preview limit. */
  readonly projectThreadPreviewSyncRecord?: ProjectThreadPreviewSyncRecordType;
  /** Offline mirror of the newest synchronized chat transcript presentation. */
  readonly chatVisualModeSyncRecord?: ChatVisualModeSyncRecordType;
  readonly chatVisualModeSyncRecordV2?: ChatVisualModeSyncRecordV2Type;
  /** Offline mirror of the newest synchronized interface-language selection. */
  readonly interfaceLanguageSyncRecord?: InterfaceLanguageSyncRecordType;
  /** Versioned locale choice with French support; the legacy record remains a compatibility mirror. */
  readonly interfaceLocaleSyncRecordV1?: InterfaceLocaleSyncRecordV1Type;
  /** Records that Mobile transitioned from its former fixed six-row preview to default three. */
  readonly projectThreadPreviewMigrationVersion?: 1;
  readonly sidebarProjectGroupingOverrides?: Record<string, SidebarProjectGroupingMode>;
  /** Scoped project keys (`environmentId:projectId`) left out of this device's thread list. */
  readonly sidebarHiddenProjects?: ReadonlyArray<string>;
  readonly sidebarProjectOrder?: ReadonlyArray<string>;
  readonly sidebarProjectSortOrder?: SidebarProjectSortOrder;
  readonly sidebarThreadSortOrder?: SidebarThreadSortOrder;
  readonly sidebarAutoSettleAfterDays?: number | null;
  readonly sidebarAutoSettleOnMerge?: boolean;
  readonly autoSettleOnMerge?: boolean;
  /** Unset keeps the default list; old opt-out keys do not override it. */
  readonly legacyThreadListEnabled?: boolean;
  readonly replyPresentation?: ReplyPresentation;
  readonly planModeEnabled?: boolean;
  /** Client preferences mirrored from web `ClientSettings`; unset uses `MOBILE_CLIENT_PREFERENCE_DEFAULTS`. */
  readonly confirmThreadUnpin?: boolean;
  readonly confirmThreadArchive?: boolean;
  readonly confirmThreadDelete?: boolean;
  readonly timestampFormat?: TimestampFormat;
  readonly appearanceContrast?: AppearanceContrast;
  readonly fontFamilySans?: FontFamilyPreference;
  readonly fontFamilyComposer?: FontFamilyPreference;
  readonly fontFamilyCode?: FontFamilyPreference;
  readonly fontFamilyTerminal?: FontFamilyPreference;
  readonly effortDisplay?: EffortDisplay;
  readonly composerRichTextEnabled?: boolean;
  readonly showSkillsInSlashMenu?: boolean;
  readonly pullRequestLinksOpenInApp?: boolean;
  readonly diffIgnoreWhitespace?: boolean;
  readonly diffFilesCollapsed?: boolean;
  readonly diffColorScheme?: typeof DiffColorScheme.Type;
  readonly browserSearchEngine?: BrowserSearchEngine;
  readonly browserCustomSearchUrl?: string;
  readonly inAppNotificationsEnabled?: boolean;
  readonly androidBackgroundConnectionEnabled?: boolean;
  readonly boringThreadListMultilineRows?: boolean;
  readonly loadBalancingEnabled?: boolean;
  readonly loadBalancingWeights?: Readonly<Record<string, number>>;
  readonly workspaceSidebarWidth?: number | null;
  readonly workspaceInspectorWidth?: number | null;
  readonly experimentalFetch?: boolean;
  readonly experimentalParallelPlanImplementation?: boolean;
  readonly improvePromptBeforeSend?: boolean;
  readonly voiceInputOutputLanguage?: "native" | "english";
  /** Undefined preserves the default expanded Settled shelf. */
  readonly threadListV2SettledShelfExpanded?: boolean;
  /** Undefined preserves the default collapsed Snoozed shelf. */
  readonly threadListV2SnoozedShelfExpanded?: boolean;
}

/** Defaults for device-local client preferences. */
export const MOBILE_CLIENT_PREFERENCE_DEFAULTS = {
  confirmThreadUnpin: false,
  confirmThreadArchive: false,
  confirmThreadDelete: true,
  timestampFormat: "locale",
  appearanceContrast: 100,
  fontFamilySans: "",
  fontFamilyComposer: "",
  fontFamilyCode: "",
  fontFamilyTerminal: "",
  effortDisplay: "label",
  composerRichTextEnabled: true,
  showSkillsInSlashMenu: true,
  pullRequestLinksOpenInApp: true,
  diffIgnoreWhitespace: true,
  diffFilesCollapsed: true,
  diffColorScheme: "red-green",
  browserSearchEngine: "duckduckgo",
  browserCustomSearchUrl: "",
  inAppNotificationsEnabled: false,
  androidBackgroundConnectionEnabled: false,
  boringThreadListMultilineRows: false,
} as const satisfies Partial<BetterT3Preferences>;

/** The upstream keys the fork's preference logic reads or replaces. */
interface UpstreamPreferenceFields {
  readonly language?: string;
  readonly modelFavorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }>;
}

// This module must not import upstream's `Preferences` (the store imports this module), so the
// logic is typed on the keys it touches and the exported functions carry the caller's type through.
type Preferences = BetterT3Preferences & UpstreamPreferenceFields;

type Migrated = { readonly betterT3Device: BetterT3SettingsV1Type };

/** A stored value before sanitizing: model favorites may hold anything. */
type StoredPreferences = Omit<Preferences, "modelFavorites"> & {
  readonly modelFavorites?: ReadonlyArray<unknown>;
};

/** Adds the fork keys of `parsed` to upstream's sanitized result and replaces its model favorites. */
export function sanitizeBetterT3Preferences<P extends Preferences>(
  parsed: StoredPreferences,
  upstream: P,
): P {
  return sanitizeForkKeys(parsed, upstream) as P;
}

function sanitizeForkKeys(parsed: StoredPreferences, upstream: Preferences): Preferences {
  const { modelFavorites: _upstreamFavorites, ...sanitized } = upstream;
  const preferences: { -readonly [Key in keyof Preferences]: Preferences[Key] } = sanitized;

  for (const key of ["workspaceSidebarWidth", "workspaceInspectorWidth"] as const) {
    const width = parsed[key];
    if (width === null || (typeof width === "number" && Number.isFinite(width) && width > 0)) {
      preferences[key] = width;
    }
  }
  const checklistExpansion = decodeChecklistExpansion(parsed.deepPlanChecklistExpandedByThread);
  if (Option.isSome(checklistExpansion)) {
    preferences.deepPlanChecklistExpandedByThread = checklistExpansion.value;
  }
  if (typeof parsed.composerUsageLimitsVisible === "boolean") {
    preferences.composerUsageLimitsVisible = parsed.composerUsageLimitsVisible;
  }
  if (typeof parsed.branchPicksOnlyThisChat === "boolean") {
    preferences.branchPicksOnlyThisChat = parsed.branchPicksOnlyThisChat;
  }
  if (typeof parsed.responseMetricsEnabled === "boolean") {
    preferences.responseMetricsEnabled = parsed.responseMetricsEnabled;
  }
  if (typeof parsed.contextWindowMeterEnabled === "boolean") {
    preferences.contextWindowMeterEnabled = parsed.contextWindowMeterEnabled;
  }
  if (typeof parsed.usagePacingEnabled === "boolean") {
    preferences.usagePacingEnabled = parsed.usagePacingEnabled;
  }
  if (parsed.usagePacingWorkdayHours === 8 || parsed.usagePacingWorkdayHours === 24) {
    preferences.usagePacingWorkdayHours = parsed.usagePacingWorkdayHours;
  }
  if (isAnimationSpeed(parsed.presentationAnimationSpeed)) {
    preferences.presentationAnimationSpeed = parsed.presentationAnimationSpeed;
  }
  const betterT3Device = decodeBetterT3SettingsV1(parsed.betterT3Device);
  if (Option.isSome(betterT3Device)) {
    preferences.betterT3Device = betterT3Device.value;
  }
  if (typeof parsed.experimentalFetch === "boolean") {
    preferences.experimentalFetch = parsed.experimentalFetch;
  }
  if (typeof parsed.experimentalParallelPlanImplementation === "boolean") {
    preferences.experimentalParallelPlanImplementation =
      parsed.experimentalParallelPlanImplementation;
  }
  if (typeof parsed.improvePromptBeforeSend === "boolean") {
    preferences.improvePromptBeforeSend = parsed.improvePromptBeforeSend;
  }
  if (
    parsed.voiceInputOutputLanguage === "native" ||
    parsed.voiceInputOutputLanguage === "english"
  ) {
    preferences.voiceInputOutputLanguage = parsed.voiceInputOutputLanguage;
  }
  if (Array.isArray(parsed.openSettledProjectGroups)) {
    preferences.openSettledProjectGroups = parsed.openSettledProjectGroups.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (typeof parsed.boringThreadListEnabled === "boolean") {
    preferences.boringThreadListEnabled = parsed.boringThreadListEnabled;
  }
  if (typeof parsed.olderProjectsExpanded === "boolean") {
    preferences.olderProjectsExpanded = parsed.olderProjectsExpanded;
  }
  const projectThreadPreviewSyncRecord = decodeProjectThreadPreviewSyncRecord(
    parsed.projectThreadPreviewSyncRecord,
  );
  if (Option.isSome(projectThreadPreviewSyncRecord)) {
    preferences.projectThreadPreviewSyncRecord = projectThreadPreviewSyncRecord.value;
  }
  const chatVisualModeSyncRecord = decodeChatVisualModeSyncRecord(parsed.chatVisualModeSyncRecord);
  if (Option.isSome(chatVisualModeSyncRecord)) {
    preferences.chatVisualModeSyncRecord = chatVisualModeSyncRecord.value;
  }
  const chatVisualModeSyncRecordV2 = decodeChatVisualModeSyncRecordV2(
    parsed.chatVisualModeSyncRecordV2,
  );
  if (Option.isSome(chatVisualModeSyncRecordV2)) {
    preferences.chatVisualModeSyncRecordV2 = chatVisualModeSyncRecordV2.value;
  }
  const interfaceLanguageSyncRecord = decodeInterfaceLanguageSyncRecord(
    parsed.interfaceLanguageSyncRecord,
  );
  if (Option.isSome(interfaceLanguageSyncRecord)) {
    preferences.interfaceLanguageSyncRecord = interfaceLanguageSyncRecord.value;
  }
  const interfaceLocaleSyncRecordV1 = decodeInterfaceLocaleSyncRecordV1(
    parsed.interfaceLocaleSyncRecordV1,
  );
  if (Option.isSome(interfaceLocaleSyncRecordV1)) {
    preferences.interfaceLocaleSyncRecordV1 = interfaceLocaleSyncRecordV1.value;
  }
  if (parsed.projectThreadPreviewMigrationVersion === 1) {
    preferences.projectThreadPreviewMigrationVersion = 1;
  }
  const replyPresentation = decodeReplyPresentation(parsed.replyPresentation);
  if (Option.isSome(replyPresentation)) {
    preferences.replyPresentation = replyPresentation.value;
  }
  if (
    typeof parsed.sidebarProjectGroupingOverrides === "object" &&
    parsed.sidebarProjectGroupingOverrides !== null &&
    !Array.isArray(parsed.sidebarProjectGroupingOverrides)
  ) {
    preferences.sidebarProjectGroupingOverrides = Object.fromEntries(
      Object.entries(parsed.sidebarProjectGroupingOverrides).filter(
        (entry): entry is [string, SidebarProjectGroupingMode] =>
          entry[1] === "repository" || entry[1] === "repository_path" || entry[1] === "separate",
      ),
    );
  }
  if (Array.isArray(parsed.sidebarHiddenProjects)) {
    preferences.sidebarHiddenProjects = parsed.sidebarHiddenProjects.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (Array.isArray(parsed.sidebarProjectOrder)) {
    preferences.sidebarProjectOrder = [
      ...new Set(
        parsed.sidebarProjectOrder.filter((key): key is string => typeof key === "string"),
      ),
    ];
  }
  if (
    parsed.sidebarProjectSortOrder === "updated_at" ||
    parsed.sidebarProjectSortOrder === "created_at" ||
    parsed.sidebarProjectSortOrder === "manual"
  ) {
    preferences.sidebarProjectSortOrder = parsed.sidebarProjectSortOrder;
  }
  if (
    parsed.sidebarThreadSortOrder === "updated_at" ||
    parsed.sidebarThreadSortOrder === "created_at"
  ) {
    preferences.sidebarThreadSortOrder = parsed.sidebarThreadSortOrder;
  }
  if (
    parsed.sidebarAutoSettleAfterDays === null ||
    (typeof parsed.sidebarAutoSettleAfterDays === "number" &&
      Number.isInteger(parsed.sidebarAutoSettleAfterDays) &&
      parsed.sidebarAutoSettleAfterDays >= MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS &&
      parsed.sidebarAutoSettleAfterDays <= MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS)
  ) {
    preferences.sidebarAutoSettleAfterDays = parsed.sidebarAutoSettleAfterDays;
  }
  if (typeof parsed.sidebarAutoSettleOnMerge === "boolean") {
    preferences.sidebarAutoSettleOnMerge = parsed.sidebarAutoSettleOnMerge;
  }
  if (typeof parsed.autoSettleOnMerge === "boolean") {
    preferences.autoSettleOnMerge = parsed.autoSettleOnMerge;
  }
  if (typeof parsed.legacyThreadListEnabled === "boolean") {
    preferences.legacyThreadListEnabled = parsed.legacyThreadListEnabled;
  }
  if (typeof parsed.planModeEnabled === "boolean") {
    preferences.planModeEnabled = parsed.planModeEnabled;
  }
  for (const key of [
    "confirmThreadUnpin",
    "confirmThreadArchive",
    "confirmThreadDelete",
    "composerRichTextEnabled",
    "showSkillsInSlashMenu",
    "pullRequestLinksOpenInApp",
    "diffIgnoreWhitespace",
    "diffFilesCollapsed",
    "inAppNotificationsEnabled",
    "androidBackgroundConnectionEnabled",
    "boringThreadListMultilineRows",
    "loadBalancingEnabled",
  ] as const) {
    if (typeof parsed[key] === "boolean") preferences[key] = parsed[key];
  }
  if (
    typeof parsed.loadBalancingWeights === "object" &&
    parsed.loadBalancingWeights !== null &&
    !Array.isArray(parsed.loadBalancingWeights)
  ) {
    preferences.loadBalancingWeights = Object.fromEntries(
      Object.entries(parsed.loadBalancingWeights).filter(
        ([id, weight]) =>
          id.trim().length > 0 &&
          typeof weight === "number" &&
          Number.isInteger(weight) &&
          weight >= 0 &&
          weight <= 100,
      ),
    );
  }
  for (const key of [
    "fontFamilySans",
    "fontFamilyComposer",
    "fontFamilyCode",
    "fontFamilyTerminal",
  ] as const) {
    if (isFontFamilyPreference(parsed[key])) preferences[key] = parsed[key];
  }
  if (isTimestampFormat(parsed.timestampFormat))
    preferences.timestampFormat = parsed.timestampFormat;
  if (isAppearanceContrast(parsed.appearanceContrast)) {
    preferences.appearanceContrast = parsed.appearanceContrast;
  }
  if (isEffortDisplay(parsed.effortDisplay)) preferences.effortDisplay = parsed.effortDisplay;
  if (isDiffColorScheme(parsed.diffColorScheme))
    preferences.diffColorScheme = parsed.diffColorScheme;
  if (isBrowserSearchEngine(parsed.browserSearchEngine))
    preferences.browserSearchEngine = parsed.browserSearchEngine;
  if (isBrowserCustomSearchUrl(parsed.browserCustomSearchUrl))
    preferences.browserCustomSearchUrl = parsed.browserCustomSearchUrl;
  if (typeof parsed.threadListV2SettledShelfExpanded === "boolean") {
    preferences.threadListV2SettledShelfExpanded = parsed.threadListV2SettledShelfExpanded;
  }
  if (typeof parsed.threadListV2SnoozedShelfExpanded === "boolean") {
    preferences.threadListV2SnoozedShelfExpanded = parsed.threadListV2SnoozedShelfExpanded;
  }
  if (Array.isArray(parsed.modelFavorites)) {
    const seen = new Set<string>();
    const modelFavorites: Array<{ provider: ProviderInstanceId; model: string }> = [];
    for (const favorite of parsed.modelFavorites) {
      if (
        typeof favorite !== "object" ||
        favorite === null ||
        !("provider" in favorite) ||
        typeof favorite.provider !== "string" ||
        !("model" in favorite) ||
        typeof favorite.model !== "string"
      ) {
        continue;
      }
      const provider = favorite.provider.trim();
      const model = favorite.model.trim();
      const key = `${provider}\u0000${model}`;
      if (!provider || !model || seen.has(key)) continue;
      seen.add(key);
      modelFavorites.push({ provider: ProviderInstanceId.make(provider), model });
    }
    if (modelFavorites.length > 0) preferences.modelFavorites = modelFavorites;
  }
  return preferences;
}

export function resolveMobileSidebarSettlingPreferences(
  preferences: BetterT3Preferences | undefined,
): {
  readonly afterDays: number | null;
  readonly onMerge: boolean;
} {
  return {
    afterDays:
      preferences?.sidebarAutoSettleAfterDays ??
      (preferences?.sidebarAutoSettleAfterDays === null
        ? null
        : DEFAULT_SERVER_SETTINGS.sidebarAutoSettleAfterDays),
    onMerge: preferences?.sidebarAutoSettleOnMerge ?? preferences?.autoSettleOnMerge ?? true,
  };
}

export function finalizeBetterT3Preferences<P extends Preferences>(
  preferences: P,
  initialization: BetterT3SettingsV1Type["initialization"],
): P & Migrated {
  return finalizeMigration(preferences, initialization) as P & Migrated;
}

function finalizeMigration(
  preferences: Preferences,
  initialization: BetterT3SettingsV1Type["initialization"],
): Preferences & Migrated {
  const language =
    preferences.language ??
    resolveInterfaceLocaleSyncRecord({
      localeRecord: preferences.interfaceLocaleSyncRecordV1 ?? null,
      legacyRecord: preferences.interfaceLanguageSyncRecord ?? null,
    })?.preference;
  return {
    ...preferences,
    ...(language !== undefined ? { language } : {}),
    betterT3Device: bootstrapBetterT3SettingsV1({
      version: 1,
      initialization,
      persistedSettings: preferences.betterT3Device ?? null,
      compatibilityFlags: [
        ...(preferences.experimentalFetch === undefined
          ? []
          : [{ featureId: "agent.fetch" as const, enabled: preferences.experimentalFetch }]),
        ...(preferences.experimentalParallelPlanImplementation === undefined
          ? []
          : [
              {
                featureId: "agent.parallelPlanImplementation" as const,
                enabled: preferences.experimentalParallelPlanImplementation,
              },
            ]),
        ...(preferences.improvePromptBeforeSend === undefined
          ? []
          : [
              {
                featureId: "agent.promptImprovement" as const,
                enabled: preferences.improvePromptBeforeSend,
              },
            ]),
        ...(preferences.planModeEnabled === undefined
          ? []
          : [{ featureId: "agent.planMode" as const, enabled: preferences.planModeEnabled }]),
        ...(preferences.legacyThreadListEnabled === undefined
          ? []
          : [
              {
                featureId: "chat.classicSidebar" as const,
                enabled: preferences.legacyThreadListEnabled,
              },
            ]),
      ],
    }),
  };
}

type MigratedMobilePreferences = Preferences & Migrated;

/**
 * Keeps old preference owners and the V1 registry consistent after migration.
 * An explicit V1 flag in the same patch is authoritative over its legacy alias.
 */
export function mergeBetterT3PreferencesPatch<P extends Preferences>(
  current: P & Migrated,
  patch: Partial<P>,
): P & Migrated {
  return mergePatch(current, patch) as P & Migrated;
}

function mergePatch(
  current: MigratedMobilePreferences,
  patch: Partial<Preferences>,
): MigratedMobilePreferences {
  const { betterT3Device: betterT3DevicePatch, ...rest } = patch;
  const explicitFlags = betterT3DevicePatch?.flags ?? {};
  const synchronizedLanguage =
    patch.interfaceLocaleSyncRecordV1?.preference ?? patch.interfaceLanguageSyncRecord?.preference;
  const language =
    patch.language ??
    (current.language === undefined ||
    current.language === "system" ||
    current.language === "en" ||
    current.language === "de" ||
    current.language === "fr"
      ? synchronizedLanguage
      : current.language);
  const flags = {
    ...current.betterT3Device.flags,
    ...explicitFlags,
  };

  for (const [legacyKey, featureId] of MOBILE_BETTER_T3_BOOLEAN_MIRRORS) {
    const legacyValue = patch[legacyKey];
    if (typeof legacyValue === "boolean" && !Object.hasOwn(explicitFlags, featureId)) {
      flags[featureId] = legacyValue;
    }
  }

  const explicitFlagCompatibilityPatch: Partial<Preferences> = {
    ...(Object.hasOwn(explicitFlags, "agent.fetch")
      ? { experimentalFetch: explicitFlags["agent.fetch"] }
      : {}),
    ...(Object.hasOwn(explicitFlags, "agent.parallelPlanImplementation")
      ? {
          experimentalParallelPlanImplementation: explicitFlags["agent.parallelPlanImplementation"],
        }
      : {}),
    ...(Object.hasOwn(explicitFlags, "agent.promptImprovement")
      ? { improvePromptBeforeSend: explicitFlags["agent.promptImprovement"] }
      : {}),
    ...(Object.hasOwn(explicitFlags, "agent.planMode")
      ? { planModeEnabled: explicitFlags["agent.planMode"] }
      : {}),
    ...(Object.hasOwn(explicitFlags, "chat.classicSidebar")
      ? { legacyThreadListEnabled: explicitFlags["chat.classicSidebar"] }
      : {}),
  };

  return {
    ...current,
    ...rest,
    ...explicitFlagCompatibilityPatch,
    ...(language !== undefined ? { language } : {}),
    betterT3Device: {
      ...current.betterT3Device,
      ...betterT3DevicePatch,
      flags,
    },
  };
}
