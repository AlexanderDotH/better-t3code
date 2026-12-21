import { resolveInterfaceLocaleSyncRecord } from "@t3tools/client-runtime/interface-language-sync";
import { AnimationSpeed, ReadAloudSettings } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";
import { readSearchQueryHistory } from "@t3tools/client-runtime/search-query-history";
import {
  PullRequestListControls,
  PullRequestSavedView,
} from "@t3tools/client-runtime/pull-request-list";
import {
  HostPressureDismissal,
  type HostPressureDismissals,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import {
  BetterT3SettingsV1,
  bootstrapBetterT3SettingsV1,
  ChatVisualModeSyncRecord,
  ChatVisualModeSyncRecordV2,
  type ChatVisualModeSyncRecordV2 as ChatVisualModeSyncRecordV2Type,
  type ChatVisualModeSyncRecord as ChatVisualModeSyncRecordType,
  InterfaceLanguageSyncRecord,
  type InterfaceLanguageSyncRecord as InterfaceLanguageSyncRecordType,
  InterfaceLocaleSyncRecordV1,
  type InterfaceLocaleSyncRecordV1 as InterfaceLocaleSyncRecordV1Type,
  ProjectThreadPreviewSyncRecord,
  type ProjectThreadPreviewSyncRecord as ProjectThreadPreviewSyncRecordType,
  type BetterT3SettingsV1 as BetterT3SettingsV1Type,
  ReplyPresentation,
  DEFAULT_SERVER_SETTINGS,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  AppearanceContrast,
  BrowserSearchEngine,
  BrowserCustomSearchUrl,
  DiffColorScheme,
  EffortDisplay,
  FontFamilyPreference,
  TimestampFormat,
  EnvironmentId,
  IssueInvolvement,
  IssueListSort,
  IssueListState,
  ProviderInstanceId,
  PullRequestMergeMethod,
  type SidebarProjectGroupingMode,
  type SidebarProjectSortOrder,
  type SidebarThreadSortOrder,
} from "@t3tools/contracts";
import { ToolCallVisibility } from "@t3tools/contracts/settings";
import type { AndroidNavigationStyle } from "../lib/androidNavigationStyle";
import type { MobileFontId, MobileMonoFontId } from "../lib/fontFamilies";
import type { ComposerEnterBehavior } from "../lib/composerEnterBehavior";
import type { FollowUpBehavior } from "../lib/followUpBehavior";
import { isMicrophoneKind, type MicrophoneEntry } from "../lib/microphonePriority";
import { MOBILE_THEME_IDS, type MobileThemeId, type MobileThemeMode } from "../lib/mobileTheme";
import * as MobileDatabase from "./mobile-database";
import * as MobileSecureStorage from "./mobile-secure-storage";
import { MobileStorageDecodeError, MobileStorageEncodeError } from "./mobile-storage";

const PREFERENCES_KEY = "t3code.preferences";
const PREFERENCES_FALLBACK_KEY = "t3code.preferences.fallback";
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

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

const MOBILE_BETTER_T3_BOOLEAN_MIRRORS = [
  ["experimentalFetch", "agent.fetch"],
  ["experimentalParallelPlanImplementation", "agent.parallelPlanImplementation"],
  ["improvePromptBeforeSend", "agent.promptImprovement"],
  ["planModeEnabled", "agent.planMode"],
  ["legacyThreadListEnabled", "chat.classicSidebar"],
] as const satisfies ReadonlyArray<readonly [keyof Preferences, string]>;

export { PullRequestListControls, PullRequestSavedView };
const isPullRequestSavedView = Schema.is(PullRequestSavedView);

export const IssueSavedView = Schema.Struct({
  ...SavedViewIdentity.fields,
  query: Schema.String,
  state: IssueListState,
  involvement: IssueInvolvement,
  sort: IssueListSort,
  labels: Schema.Array(Schema.String),
  assignee: Schema.NullOr(
    Schema.Struct({ login: Schema.String, name: Schema.NullOr(Schema.String) }),
  ),
});
export type IssueSavedView = typeof IssueSavedView.Type;
const isIssueSavedView = Schema.is(IssueSavedView);
const isHostPressureDismissal = Schema.is(HostPressureDismissal);

const ThreadListFilters = Schema.Struct({
  environmentId: Schema.NullOr(EnvironmentId),
  projectKey: Schema.NullOr(Schema.String),
  projectKeys: Schema.optional(Schema.Array(Schema.String)),
});
export type ThreadListFilters = typeof ThreadListFilters.Type;

const PullRequestListPreferences = Schema.Struct({
  environmentId: Schema.NullOr(Schema.String),
  controls: Schema.Record(Schema.String, PullRequestListControls),
});
export type PullRequestListPreferences = typeof PullRequestListPreferences.Type;

/**
 * The page each workspace tab last showed, reopened when the tab returns with columns. `key` is
 * that page's route key: reopening under the same key reuses the screen a tab kept mounted.
 */
const WorkspaceSelections = Schema.Struct({
  threads: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      threadId: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  pullRequests: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      repository: Schema.String,
      number: Schema.Number,
      host: Schema.optional(Schema.String),
      key: Schema.optional(Schema.String),
    }),
  ),
  issues: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      tracker: Schema.String,
      host: Schema.optional(Schema.String),
      scope: Schema.String,
      issueKey: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  settings: Schema.optional(Schema.String),
  settingsKey: Schema.optional(Schema.String),
  /** A draft the threads tab showed after its last chat; only meaningful in its session. */
  threadsDraft: Schema.optional(Schema.Struct({ key: Schema.String, params: Schema.Unknown })),
});
export type WorkspaceSelections = typeof WorkspaceSelections.Type;

const PullRequestActivityVisibility = Schema.Struct({
  bots: Schema.Boolean,
  resolved: Schema.Boolean,
});
export type PullRequestActivityVisibility = typeof PullRequestActivityVisibility.Type;

const isThreadListFilters = Schema.is(ThreadListFilters);
const isPullRequestActivityVisibility = Schema.is(PullRequestActivityVisibility);
const isWorkspaceSelections = Schema.is(WorkspaceSelections);
const isPullRequestListPreferences = Schema.is(PullRequestListPreferences);
const ThreadProject = Schema.Struct({
  environmentId: Schema.NonEmptyString,
  projectId: Schema.NonEmptyString,
});
const isThreadProject = Schema.is(ThreadProject);

export interface Preferences {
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
  readonly readAloud?: ReadAloudSettings;
  readonly navigationTabOrder?: readonly string[];
  readonly workspaceSidebarWidth?: number | null;
  readonly workspaceInspectorWidth?: number | null;
  readonly hiddenNavigationTabs?: readonly string[];
  /** Whether pull requests or issues last held the tab bar slot they share. */
  readonly sharedSlotTab?: "pullRequests" | "issues";
  readonly pullRequestHideTestFiles?: boolean;
  readonly pullRequestHideViewedFiles?: boolean;
  /** Which hidden-by-default PR activity is shown: bot comments and resolved or dismissed ones. */
  readonly pullRequestActivityVisibility?: PullRequestActivityVisibility;
  readonly pullRequestMergeMethod?: PullRequestMergeMethod;
  readonly liveActivitiesEnabled?: boolean;
  readonly experimentalFetch?: boolean;
  readonly experimentalParallelPlanImplementation?: boolean;
  readonly improvePromptBeforeSend?: boolean;
  readonly voiceInputOutputLanguage?: "native" | "english";
  readonly themeId?: MobileThemeId;
  readonly lightThemeId?: MobileThemeId;
  readonly darkThemeId?: MobileThemeId;
  readonly themeMode?: MobileThemeMode;
  readonly androidNavigationStyle?: AndroidNavigationStyle;
  readonly baseFontSize?: number;
  readonly fontId?: MobileFontId;
  readonly monoFontId?: MobileMonoFontId;
  readonly terminalFontSize?: number | null;
  readonly markdownFontSize?: number;
  readonly codeFontSize?: number | null;
  readonly codeWordBreak?: boolean;
  readonly mathRenderingEnabled?: boolean;
  /** Unset means on: crash reports are sent unless the user turns them off. */
  readonly crashReportsEnabled?: boolean;
  /** Unset means on: connection traces are sent unless the user turns them off. */
  readonly connectionTracesEnabled?: boolean;
  readonly connectOnboardingOptOutAccounts?: ReadonlyArray<string>;
  readonly collapsedProjectGroups?: readonly string[];
  readonly dismissedDatabaseStorageNotices?: readonly string[];
  /** Per host, when the newest T3 Connect device this phone has announced first signed in. */
  readonly connectDevicesSeenThrough?: Readonly<Record<string, number>>;
  readonly hostPressureDismissals?: HostPressureDismissals;
  /** Hardware-keyboard Return behavior in the composer. */
  readonly composerEnterBehavior?: ComposerEnterBehavior;
  readonly followUpBehavior?: FollowUpBehavior;
  /** Unset means off: haptic ticks stay silent until opted in. */
  readonly streamingHapticsEnabled?: boolean;
  /** The client `language` setting: a locale code or "system". Unset means English. */
  readonly language?: string;
  readonly microphones?: ReadonlyArray<MicrophoneEntry>;
  readonly projectGroupingEnabled?: boolean;
  readonly projectGroupingMode?: SidebarProjectGroupingMode;
  readonly toolCallVisibility?: ToolCallVisibility;
  /** Thread list card layout, stored like the web client's `sidebarRowLayout`. */
  readonly threadRowLayout?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly workingShelfEnabled?: boolean;
  readonly boringSidebarEnabled?: boolean;
  /** The kind of question the Workflows tab's Needs you list was last narrowed to. */
  readonly workflowQuestionKind?: string;
  readonly useLastProjectForNewThreads?: boolean;
  readonly lastThreadProject?: typeof ThreadProject.Type;
  readonly modelFavorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }>;
  readonly threadListSettledShelfExpanded?: boolean;
  readonly threadListSnoozedShelfExpanded?: boolean;
  /** Undefined preserves the default expanded Settled shelf. */
  readonly threadListV2SettledShelfExpanded?: boolean;
  /** Undefined preserves the default collapsed Snoozed shelf. */
  readonly threadListV2SnoozedShelfExpanded?: boolean;
  readonly threadListWorkingShelfExpanded?: boolean;
  readonly threadListCollapsedProjectFolders?: readonly string[];
  readonly threadListFilters?: ThreadListFilters;
  readonly threadSearchHistory?: ReadonlyArray<string>;
  readonly pullRequestListFilters?: PullRequestListPreferences;
  readonly workspaceSelections?: WorkspaceSelections;
  readonly pullRequestSavedViews?: ReadonlyArray<PullRequestSavedView>;
  readonly issueSavedViews?: ReadonlyArray<IssueSavedView>;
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
} as const satisfies Partial<Preferences>;

export class MobilePreferencesLoadError extends Schema.TaggedError<MobilePreferencesLoadError>()(
  "MobilePreferencesLoadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to load mobile preferences.";
  }
}

export class MobilePreferencesSaveError extends Schema.TaggedError<MobilePreferencesSaveError>()(
  "MobilePreferencesSaveError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to save mobile preferences.";
  }
}

const isMobilePreferencesSaveError = Schema.is(MobilePreferencesSaveError);

interface PreferencesFallback {
  readonly payload: string;
  readonly updatedAt: number;
  readonly preferences: Preferences;
}

export class MobilePreferencesStore extends Context.Service<
  MobilePreferencesStore,
  {
    readonly load: Effect.Effect<Preferences, MobilePreferencesLoadError>;
    readonly savePatch: (
      patch: Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
    readonly update: (
      transform: (current: Preferences) => Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
  }
>()("@t3tools/mobile/persistence/mobile-preferences/MobilePreferencesStore") {}

const isTimestampFormat = Schema.is(TimestampFormat);
const isAppearanceContrast = Schema.is(AppearanceContrast);
const isFontFamilyPreference = Schema.is(FontFamilyPreference);
const isEffortDisplay = Schema.is(EffortDisplay);
const isDiffColorScheme = Schema.is(DiffColorScheme);
const isBrowserSearchEngine = Schema.is(BrowserSearchEngine);
const isBrowserCustomSearchUrl = Schema.is(BrowserCustomSearchUrl);
const isReadAloudSettings = Schema.is(ReadAloudSettings);
const isToolCallVisibility = Schema.is(ToolCallVisibility);
const isPullRequestMergeMethod = Schema.is(PullRequestMergeMethod);

export function sanitizeMobilePreferences(
  parsed: Omit<Preferences, "modelFavorites"> & {
    readonly modelFavorites?: ReadonlyArray<unknown>;
  },
): Preferences {
  const preferences: { -readonly [Key in keyof Preferences]: Preferences[Key] } = {};

  if (isReadAloudSettings(parsed.readAloud)) preferences.readAloud = parsed.readAloud;
  for (const key of ["workspaceSidebarWidth", "workspaceInspectorWidth"] as const) {
    const width = parsed[key];
    if (width === null || (typeof width === "number" && Number.isFinite(width) && width > 0)) {
      preferences[key] = width;
    }
  }
  if (Array.isArray(parsed.hiddenNavigationTabs)) {
    preferences.hiddenNavigationTabs = parsed.hiddenNavigationTabs.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }
  if (Array.isArray(parsed.navigationTabOrder)) {
    preferences.navigationTabOrder = parsed.navigationTabOrder.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }
  if (parsed.sharedSlotTab === "pullRequests" || parsed.sharedSlotTab === "issues") {
    preferences.sharedSlotTab = parsed.sharedSlotTab;
  }
  if (typeof parsed.pullRequestHideTestFiles === "boolean") {
    preferences.pullRequestHideTestFiles = parsed.pullRequestHideTestFiles;
  }
  if (typeof parsed.pullRequestHideViewedFiles === "boolean") {
    preferences.pullRequestHideViewedFiles = parsed.pullRequestHideViewedFiles;
  }
  if (isPullRequestActivityVisibility(parsed.pullRequestActivityVisibility)) {
    preferences.pullRequestActivityVisibility = parsed.pullRequestActivityVisibility;
  }
  if (isPullRequestMergeMethod(parsed.pullRequestMergeMethod)) {
    preferences.pullRequestMergeMethod = parsed.pullRequestMergeMethod;
  }
  if (typeof parsed.liveActivitiesEnabled === "boolean") {
    preferences.liveActivitiesEnabled = parsed.liveActivitiesEnabled;
  }
  if (
    typeof parsed.themeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.themeId)
  ) {
    preferences.themeId = parsed.themeId as MobileThemeId;
  }
  if (
    typeof parsed.lightThemeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.lightThemeId)
  ) {
    preferences.lightThemeId = parsed.lightThemeId as MobileThemeId;
  }
  if (
    typeof parsed.darkThemeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.darkThemeId)
  ) {
    preferences.darkThemeId = parsed.darkThemeId as MobileThemeId;
  }
  if (
    parsed.themeMode === "system" ||
    parsed.themeMode === "light" ||
    parsed.themeMode === "dark"
  ) {
    preferences.themeMode = parsed.themeMode;
  }
  if (parsed.androidNavigationStyle === "one-ui" || parsed.androidNavigationStyle === "material") {
    preferences.androidNavigationStyle = parsed.androidNavigationStyle;
  }
  if (typeof parsed.baseFontSize === "number") preferences.baseFontSize = parsed.baseFontSize;
  if (parsed.fontId === "system" || parsed.fontId === "dm-sans") preferences.fontId = parsed.fontId;
  if (parsed.monoFontId === "system" || parsed.monoFontId === "meslo") {
    preferences.monoFontId = parsed.monoFontId;
  }
  if (typeof parsed.terminalFontSize === "number" || parsed.terminalFontSize === null) {
    preferences.terminalFontSize = parsed.terminalFontSize;
  }
  if (typeof parsed.markdownFontSize === "number") {
    preferences.markdownFontSize = parsed.markdownFontSize;
  }
  if (typeof parsed.codeFontSize === "number" || parsed.codeFontSize === null) {
    preferences.codeFontSize = parsed.codeFontSize;
  }
  if (typeof parsed.codeWordBreak === "boolean") preferences.codeWordBreak = parsed.codeWordBreak;
  if (typeof parsed.mathRenderingEnabled === "boolean")
    preferences.mathRenderingEnabled = parsed.mathRenderingEnabled;
  if (typeof parsed.crashReportsEnabled === "boolean") {
    preferences.crashReportsEnabled = parsed.crashReportsEnabled;
  }
  if (typeof parsed.connectionTracesEnabled === "boolean") {
    preferences.connectionTracesEnabled = parsed.connectionTracesEnabled;
  }
  if (Array.isArray(parsed.connectOnboardingOptOutAccounts)) {
    preferences.connectOnboardingOptOutAccounts = parsed.connectOnboardingOptOutAccounts.filter(
      (account): account is string => typeof account === "string",
    );
  }
  if (Array.isArray(parsed.collapsedProjectGroups)) {
    preferences.collapsedProjectGroups = parsed.collapsedProjectGroups.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (Array.isArray(parsed.dismissedDatabaseStorageNotices)) {
    preferences.dismissedDatabaseStorageNotices = parsed.dismissedDatabaseStorageNotices.filter(
      (value): value is string => typeof value === "string",
    );
  }
  if (
    typeof parsed.connectDevicesSeenThrough === "object" &&
    parsed.connectDevicesSeenThrough !== null
  ) {
    preferences.connectDevicesSeenThrough = Object.fromEntries(
      Object.entries(parsed.connectDevicesSeenThrough).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );
  }
  if (Array.isArray(parsed.hostPressureDismissals)) {
    preferences.hostPressureDismissals =
      parsed.hostPressureDismissals.filter(isHostPressureDismissal);
  }
  if (parsed.composerEnterBehavior === "send" || parsed.composerEnterBehavior === "newline") {
    preferences.composerEnterBehavior = parsed.composerEnterBehavior;
  }
  if (parsed.followUpBehavior === "queue" || parsed.followUpBehavior === "steer") {
    preferences.followUpBehavior = parsed.followUpBehavior;
  }
  if (typeof parsed.streamingHapticsEnabled === "boolean") {
    preferences.streamingHapticsEnabled = parsed.streamingHapticsEnabled;
  }
  if (typeof parsed.language === "string") preferences.language = parsed.language;
  if (Array.isArray(parsed.microphones)) {
    preferences.microphones = parsed.microphones.flatMap((entry): MicrophoneEntry[] => {
      if (typeof entry !== "object" || entry === null || !isMicrophoneKind(entry.kind)) return [];
      if (!("uid" in entry)) return [{ kind: entry.kind }];
      return typeof entry.uid === "string" && typeof entry.name === "string"
        ? [{ kind: entry.kind, uid: entry.uid, name: entry.name }]
        : [];
    });
  }
  if (typeof parsed.projectGroupingEnabled === "boolean") {
    preferences.projectGroupingEnabled = parsed.projectGroupingEnabled;
  }
  if (
    parsed.projectGroupingMode === "repository" ||
    parsed.projectGroupingMode === "repository_path" ||
    parsed.projectGroupingMode === "separate"
  ) {
    preferences.projectGroupingMode = parsed.projectGroupingMode;
  }
  if (isToolCallVisibility(parsed.toolCallVisibility)) {
    preferences.toolCallVisibility = parsed.toolCallVisibility;
  }
  if (typeof parsed.threadRowLayout === "object" && parsed.threadRowLayout !== null) {
    preferences.threadRowLayout = Object.fromEntries(
      Object.entries(parsed.threadRowLayout).flatMap(([line, ids]) =>
        Array.isArray(ids) ? [[line, ids.filter((id) => typeof id === "string")]] : [],
      ),
    );
  }
  if (typeof parsed.workingShelfEnabled === "boolean") {
    preferences.workingShelfEnabled = parsed.workingShelfEnabled;
  }
  if (typeof parsed.boringSidebarEnabled === "boolean") {
    preferences.boringSidebarEnabled = parsed.boringSidebarEnabled;
  }
  if (typeof parsed.workflowQuestionKind === "string") {
    preferences.workflowQuestionKind = parsed.workflowQuestionKind;
  }
  if (typeof parsed.useLastProjectForNewThreads === "boolean") {
    preferences.useLastProjectForNewThreads = parsed.useLastProjectForNewThreads;
  }
  if (isThreadProject(parsed.lastThreadProject)) {
    preferences.lastThreadProject = parsed.lastThreadProject;
  }
  if (typeof parsed.threadListSettledShelfExpanded === "boolean") {
    preferences.threadListSettledShelfExpanded = parsed.threadListSettledShelfExpanded;
  }
  if (typeof parsed.threadListSnoozedShelfExpanded === "boolean") {
    preferences.threadListSnoozedShelfExpanded = parsed.threadListSnoozedShelfExpanded;
  }
  if (typeof parsed.threadListWorkingShelfExpanded === "boolean") {
    preferences.threadListWorkingShelfExpanded = parsed.threadListWorkingShelfExpanded;
  }
  if (Array.isArray(parsed.threadListCollapsedProjectFolders)) {
    preferences.threadListCollapsedProjectFolders = [
      ...new Set(
        parsed.threadListCollapsedProjectFolders.filter(
          (key): key is string => typeof key === "string" && key.length > 0,
        ),
      ),
    ];
  }
  if (isThreadListFilters(parsed.threadListFilters)) {
    preferences.threadListFilters = parsed.threadListFilters;
  }
  if (Array.isArray(parsed.threadSearchHistory)) {
    preferences.threadSearchHistory = readSearchQueryHistory(parsed.threadSearchHistory);
  }
  if (isPullRequestListPreferences(parsed.pullRequestListFilters)) {
    preferences.pullRequestListFilters = parsed.pullRequestListFilters;
  }
  if (isWorkspaceSelections(parsed.workspaceSelections)) {
    preferences.workspaceSelections = parsed.workspaceSelections;
  }
  if (Array.isArray(parsed.pullRequestSavedViews)) {
    preferences.pullRequestSavedViews = parsed.pullRequestSavedViews.filter(isPullRequestSavedView);
  }
  if (Array.isArray(parsed.issueSavedViews)) {
    preferences.issueSavedViews = parsed.issueSavedViews.filter(isIssueSavedView);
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

export function resolveMobileSidebarSettlingPreferences(preferences: Preferences | undefined): {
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

export function finalizeMobilePreferencesMigration(
  preferences: Preferences,
  initialization: BetterT3SettingsV1Type["initialization"],
): Preferences & { readonly betterT3Device: BetterT3SettingsV1Type } {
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

type MigratedMobilePreferences = Preferences & {
  readonly betterT3Device: BetterT3SettingsV1Type;
};

/**
 * Keeps old preference owners and the V1 registry consistent after migration.
 * An explicit V1 flag in the same patch is authoritative over its legacy alias.
 */
export function mergeMobilePreferencesPatch(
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

export const make = Effect.fn("MobilePreferencesStore.make")(function* () {
  const database = yield* MobileDatabase.MobileDatabase;
  const secureStorage = yield* MobileSecureStorage.MobileSecureStorage;
  const lock = yield* Semaphore.make(1);
  const lastUpdatedAt = yield* Ref.make(0);

  const parsePayload = (raw: string | null): Preferences | null => {
    if (raw === null || !raw.trim()) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      console.warn(
        "[mobile-storage] ignored invalid JSON",
        new MobileStorageDecodeError({ key: PREFERENCES_KEY, cause }),
      );
      return null;
    }
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Preferences)
      : null;
  };

  const parseFallback = (raw: string | null): PreferencesFallback | null => {
    if (raw === null || !raw.trim()) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      console.warn(
        "[mobile-storage] ignored invalid JSON",
        new MobileStorageDecodeError({ key: PREFERENCES_FALLBACK_KEY, cause }),
      );
      return null;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("payload" in parsed) ||
      typeof parsed.payload !== "string" ||
      !("updatedAt" in parsed) ||
      typeof parsed.updatedAt !== "number"
    ) {
      return null;
    }
    const preferences = parsePayload(parsed.payload);
    return preferences === null
      ? null
      : { payload: parsed.payload, updatedAt: parsed.updatedAt, preferences };
  };

  const encode = Effect.fn("MobilePreferencesStore.encode")(function* (
    key: string,
    value: unknown,
  ) {
    return yield* encodeJson(value).pipe(
      Effect.mapError((cause) => new MobileStorageEncodeError({ key, cause })),
    );
  });

  const nextUpdatedAt = Ref.modify(lastUpdatedAt, (last) => {
    const next = Math.max(Date.now(), last + 1);
    return [next, next] as const;
  });

  const saveJson = Effect.fn("MobilePreferencesStore.saveJson")(function* (
    payload: string,
    updatedAt?: number,
  ) {
    const timestamp = updatedAt ?? (yield* nextUpdatedAt);
    yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, timestamp));
    const databaseResult = yield* Effect.result(database.savePreferencesJson(payload, timestamp));
    if (databaseResult._tag === "Failure") {
      yield* Effect.logWarning("Database unavailable; saving preferences to secure storage.").pipe(
        Effect.annotateLogs({ cause: databaseResult.failure }),
      );
      const fallback = yield* encode(PREFERENCES_FALLBACK_KEY, { payload, updatedAt: timestamp });
      yield* secureStorage.setItem(PREFERENCES_FALLBACK_KEY, fallback);
      return;
    }
    yield* secureStorage
      .removeItem(PREFERENCES_FALLBACK_KEY)
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not remove the mobile preferences fallback.").pipe(
            Effect.annotateLogs({ error }),
          ),
        ),
      );
  });

  const loadUnlocked = Effect.gen(function* () {
    const databaseResult = yield* Effect.result(database.loadPreferencesJson);
    const databaseAvailable = databaseResult._tag === "Success";
    const storedJson = databaseAvailable
      ? databaseResult.success
      : Option.none<MobileDatabase.StoredPreferencesJson>();
    if (databaseResult._tag === "Failure") {
      yield* Effect.logWarning("Database unavailable; loading fallback preferences.").pipe(
        Effect.annotateLogs({ cause: databaseResult.failure }),
      );
    }

    const fallbackResult = yield* Effect.result(secureStorage.getItem(PREFERENCES_FALLBACK_KEY));
    let fallbackJson: string | null = null;
    if (fallbackResult._tag === "Success") {
      fallbackJson = fallbackResult.success;
    } else if (Option.isNone(storedJson)) {
      return yield* fallbackResult.failure;
    } else {
      yield* Effect.logWarning("Could not inspect the mobile preferences fallback.").pipe(
        Effect.annotateLogs({ error: fallbackResult.failure }),
      );
    }

    const fallback = parseFallback(fallbackJson);
    const storedPreferences = Option.isSome(storedJson)
      ? parsePayload(storedJson.value.payload)
      : null;
    const fallbackIsNewer =
      fallback !== null &&
      (storedPreferences === null ||
        (Option.isSome(storedJson) && fallback.updatedAt > storedJson.value.updatedAt));

    let parsed: Preferences | null = null;
    if (fallbackIsNewer) {
      parsed = fallback.preferences;
      yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, fallback.updatedAt));
      if (databaseAvailable) yield* saveJson(fallback.payload, fallback.updatedAt);
    } else if (storedPreferences !== null && Option.isSome(storedJson)) {
      parsed = storedPreferences;
      yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, storedJson.value.updatedAt));
      if (fallbackJson !== null) {
        yield* secureStorage
          .removeItem(PREFERENCES_FALLBACK_KEY)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not remove a stale mobile preferences fallback.").pipe(
                Effect.annotateLogs({ error }),
              ),
            ),
          );
      }
    }

    if (parsed === null) {
      const legacyJson = yield* secureStorage.getItem(PREFERENCES_KEY);
      const legacyPreferences = parsePayload(legacyJson);
      parsed = legacyPreferences;
      if (legacyJson !== null && legacyPreferences !== null && databaseAvailable) {
        yield* saveJson(legacyJson);
        yield* secureStorage
          .removeItem(PREFERENCES_KEY)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not remove migrated mobile preferences.").pipe(
                Effect.annotateLogs({ error }),
              ),
            ),
          );
      }
    }

    return finalizeMobilePreferencesMigration(
      parsed === null ? {} : sanitizeMobilePreferences(parsed),
      parsed === null ? "clean-install" : "existing-install-migration",
    );
  });

  const load = lock
    .withPermits(1)(loadUnlocked)
    .pipe(Effect.mapError((cause) => new MobilePreferencesLoadError({ cause })));

  const update = Effect.fn("MobilePreferencesStore.update")(
    (transform: (current: Preferences) => Partial<Preferences>) =>
      lock
        .withPermits(1)(
          Effect.gen(function* () {
            const current = yield* loadUnlocked;
            const patch = yield* Effect.try({
              try: () => transform(current),
              catch: (cause) => new MobilePreferencesSaveError({ cause }),
            });
            const next = mergeMobilePreferencesPatch(current, patch);
            const payload = yield* encode(PREFERENCES_KEY, next);
            yield* saveJson(payload);
            return next;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            isMobilePreferencesSaveError(cause) ? cause : new MobilePreferencesSaveError({ cause }),
          ),
        ),
  );

  return MobilePreferencesStore.of({
    load,
    update,
    savePatch: Effect.fn("MobilePreferencesStore.savePatch")((patch) => update(() => patch)),
  });
});

export const layer = Layer.effect(MobilePreferencesStore, make());
