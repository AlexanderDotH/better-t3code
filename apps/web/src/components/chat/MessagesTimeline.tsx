import { insertInlineReplyMessageRows } from "./MessagesTimeline.logic";
import { useChatRowPresence } from "./useChatRowPresence";
import { useWorkingReasoningDialogAvailable } from "./WorkingReasoningDialog";
import { useChatVisualMode } from "../../chatVisualModeSync";
import { useBetterT3DeviceFeature } from "../../hooks/useBetterT3Feature";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useChatPresentationMotion } from "./useChatPresentationMotion";
import { useChatInteractionMotion } from "./useChatInteractionMotion";
import { useTimelineRestingPointer } from "./useTimelineRestingPointer";
import { useQuietThreadShell } from "../../state/entities";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { timelineMessageMatchesReplySource } from "./MessagesTimeline.logic";
import { resolveForkDividerAfterRowId } from "./MessagesTimeline.logic";
import { deriveTimelineReplyTopics } from "./MessagesTimeline.logic";
import { useRightPanelStore } from "../../rightPanelStore";
import { extractVoiceFileContext } from "@t3tools/shared/voiceFileContext";
import { InlineMessageEditor } from "./InlineMessageEditor";
import { appendVoiceFileContext } from "@t3tools/shared/voiceFileContext";
import { ChatRowMotionContext } from "./useChatRowPresence";
import { ChatTimelineRowMotion, isStatusRow } from "./useChatRowPresence";
import type { ChatStatusTone } from "./ChatStatusSurface";
import { timelineMessageCanReply } from "./TimelineMessageActions";
import { ChatStatusSurface, quietChatTone } from "./ChatStatusSurface";
import { TimelineReasoningGroup } from "./TimelineReasoningGroup";
import { MessageReplyGesture } from "./MessageReplyGesture";
import { Button } from "../ui/button";
import { DISCLOSURE_CHEVRON_MOTION_CLASS } from "../ui/icon-swap";
import { SquareIcon } from "lucide-react";
import { RotateCcwIcon } from "lucide-react";
import { readAloudController } from "../../speech/readAloud";
import { setReadAloudRevealer } from "../../speech/readAloudHighlight";
import { readAloudSourceAt } from "../../speech/readAloudHighlight";
import { toastReadAloudError } from "./ReadAloudButton";
import { T, useGT, useMessages, Var } from "gt-react";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import {
  historyGapSeamsByRow,
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  threadErrorText,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadBoundary,
  type ThreadHistoryAutoLoadGap,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
  type ThreadHistoryGapSeam,
} from "@t3tools/client-runtime/state/threads";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironment } from "../../state/environments";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ToolCallDiffTarget } from "../../diffPanelStore";
import { AudioPreviewUnmountContext } from "../files/AudioPreview";
import { ThreadFindTimelineContext } from "./ThreadFindProvider";
import { MarkdownFindContext } from "./markdownFindContext";
import { ChatCanvasTimelineContext } from "./ChatCanvasContext";
import { WorkLogBlock } from "./WorkLog";
import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import type { WorktreeSetupSnapshot } from "@t3tools/contracts";
import { deriveTimelineMinimapItems } from "./timelineMinimapItems";
import {
  type AssistantCitation,
  type EnvironmentId,
  type MessageId,
  type MessageReplyReference,
  type OrchestrationV2TurnItem,
  type RunAttemptId,
  type ServerProviderSkill,
  type RunId,
  type SubagentId,
  CommandId,
  ThreadId,
} from "@t3tools/contracts";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { resolveWorkGroupScrollAnchor } from "@t3tools/client-runtime/work-log/scroll-anchor";
import type { WorkflowOpening } from "@t3tools/client-runtime/state/subagentRuntime";
import { observeResize } from "~/lib/observeResize";
import { preserveReadingPosition } from "~/lib/preserveReadingPosition";
import { useStableCallback } from "~/hooks/useStableCallback";

const NOOP_USE_ARTIFACT_TEMPLATE = () => {};
const EMPTY_PENDING_APPROVALS: ReadonlyArray<PendingApproval> = [];
const EMPTY_RESPONDING_REQUEST_IDS: TimelineRowSharedState["respondingRequestIds"] = [];

const NOOP_OPEN_ATTACHMENT = (_attachment: ChatFileAttachment) => {};

import { resolveChatListAnchoredEndSpace } from "@t3tools/shared/chatList";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import {
  memo,
  use,
  useContext,
  useLayoutEffect,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import {
  LegendList,
  type LegendListRef,
  type MaintainScrollAtEndOptions,
} from "@legendapp/list/react";
import {
  type PendingApproval,
  type TimelineEntry,
  workEntryDisplayIndicatesToolFailure,
} from "../../session-logic";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import { type ChatFileAttachment, type TurnDiffSummary } from "../../types";
import {
  ArrowRightIcon,
  BotIcon,
  CircleAlertIcon,
  GitForkIcon,
  MessagesSquareIcon,
  Minimize2Icon,
  ChevronRightIcon,
} from "lucide-react";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import { ExpandedImagePreview } from "./ExpandedImagePreview";
import { TimelineComposerSpacer } from "./TimelineComposerSpacer";
import {
  CHAT_TIMELINE_ANCHOR_OFFSET,
  timelineContentOverflowsViewport,
  readTimelinePosition,
  type RememberedTimelinePosition,
  rememberTimelinePosition,
} from "./timelineScrollAnchoring";
import { AssistantSelectionToolbar } from "./AssistantSelectionToolbar";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { type AssistantCitationRequest } from "./AssistantCitationSource";
import { useAssistantCitationTarget } from "./useAssistantCitationTarget";
import { worktreeSetupAgentStarted } from "@t3tools/client-runtime/worktree-setup";
import { resolveCitationPhase, type CitedHistory } from "./citationProcedure";
import {
  resolveTimelineIsAtEnd,
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapCurrentIndex,
  isTimelineMinimapTurnVisible,
  resolveTimelineMinimapVisibleRange,
  resolveTimelineMinimapHitStrip,
  TIMELINE_MINIMAP_TARGET_OFFSET,
  timelineTurnFoldRunIdsByEntryId,
  timelineRowHistoryEndOrdinal,
  liveAnswerPreview,
  type MessagesTimelineRow,
  type TimelineReplyTopicSummary,
  type TimelineLatestRun,
} from "./MessagesTimeline.logic";
import { type ThreadFindMatch } from "./threadFind";
import { useThreadFindNavigation } from "./useThreadFindNavigation";
import { TooltipProvider, TooltipScrollDismissArea } from "../ui/tooltip";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn, randomUUID } from "~/lib/utils";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import { type HandoffTimelineRun } from "./V2LifecycleRow";
import { TimelineSystemDivider } from "./TimelineSystemDivider";

import { latestSettledWorkGroupIds } from "./betterTimelineRows";
import { forwardWheelToTimeline } from "./timelineMinimapWheel";
import { TimelineMinimap } from "./TimelineMinimap";
import { SmoothScrollbar } from "../SmoothScrollbar";
import {
  type TimelineRowSharedState,
  type TimelineRowActivityState,
  TimelineDisclosureCtx,
  TimelineRowCtx,
  TimelineRowActivityCtx,
  type WorkGroupViewState,
  type TimelineRow,
} from "./timelineRowContext";
import { McpServerIconsProvider } from "./McpServerIconsContext";
import { TimelineRowTimestamp, ActivityShimmerOverlay } from "./TimelineRowParts";
import {
  WorkGroupSection,
  WorkingTimelineRow,
  ThinkingTimelineRow,
  LiveWorkEntryTimelineRow,
  WorkGroupDisclosure,
  WorkGroupToggleTimelineRow,
} from "./TimelineWorkGroupRows";
import { ViewedImagesTimelineRow } from "./TimelineWorkEntryRow";
import { UserMessageDividers, UserMessageRow } from "./TimelineUserMessageRow";
import {
  AssistantTimelineRow,
  AssistantMetaTimelineRow,
  ProposedPlanTimelineRow,
  HtmlRenderTimelineRow,
  SentMessageTimelineRow,
  McpAppTimelineRow,
} from "./TimelineAssistantRows";
import { V2EventTimelineRow } from "./TimelineV2EventRow";
import {
  measuredEndOffset,
  measuredTimelineRow,
  settleListScroll,
  startTimelinePositionRestore,
} from "./useTimelinePositionRestore";
import {
  attachTimelineViewport,
  nextListOpening,
  type TimelineListOpening,
  type TimelineViewport,
} from "./timelineViewport";
import { useThreadFindPositionReader } from "./useThreadFindPositionReader";
import { ThreadActivityAnnouncer } from "./ThreadActivityAnnouncer";
import { useStableHandoffRuns, useIncrementalTimelineRows, useStableRows } from "./useTimelineRows";
import { useClientSettings } from "../../hooks/useSettings";
import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";

function timelineListStateFor(identity: string): {
  readonly identity: string;
  readonly rememberedPosition: RememberedTimelinePosition | undefined;
  readonly workGroupViewState: WorkGroupViewState;
} {
  const rememberedPosition = readTimelinePosition(identity);
  return {
    identity,
    rememberedPosition,
    workGroupViewState: rememberedPosition?.disclosures?.workGroupState ?? {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    },
  };
}

const TIMELINE_LIST_HEADER = <div className="h-3 sm:h-4" />;
const TIMELINE_LIST_FADE_HEADER = (
  <div className="h-[var(--workspace-titlebar-scroll-fade-height)]" />
);
function TimelineListFooter({
  composerInset,
  transitionDurationMs,
  onGrow,
  status,
  children,
}: {
  readonly composerInset: number;
  readonly transitionDurationMs: number;
  readonly onGrow: (() => void) | undefined;
  readonly status: ReactNode;
  readonly children?: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports growth of the footer's content, which the list does not follow
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !onGrow) return;
    let height = content.offsetHeight;
    return observeResize(content, () => {
      const next = content.offsetHeight;
      if (next > height) onGrow();
      height = next;
    });
  }, [onGrow]);
  return (
    <div>
      <div ref={contentRef}>{children}</div>
      <div className="relative min-h-4 overflow-clip">
        {status === null ? null : (
          <div className="pointer-events-none absolute inset-x-0 top-0">{status}</div>
        )}
        <TimelineComposerSpacer
          height={composerInset}
          transitionDurationMs={transitionDurationMs}
          onHeightChange={onGrow ?? (() => {})}
        />
        <div aria-hidden className="h-3 sm:h-4" />
      </div>
    </div>
  );
}

const EMPTY_TIMELINE_SKILLS: ReadonlyArray<ServerProviderSkill> = [];
const TIMELINE_MAINTAIN_SCROLL_AT_END = {
  animated: false,
  on: {
    dataChange: true,
    footerLayout: false,
    itemLayout: true,
    layout: true,
  },
} as const satisfies MaintainScrollAtEndOptions;
const EMPTY_RUN_IDS: ReadonlySet<RunId> = new Set();
const EMPTY_REPLY_TOPIC_THREADS: ReadonlyArray<EnvironmentThreadShell> = [];
const EMPTY_INLINE_REPLY_ENTRIES: ReadonlyArray<TimelineEntry> = [];
const EMPTY_TIMELINE_ENTRIES: ReadonlyArray<TimelineEntry> = [];
const TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH = {
  ...TIMELINE_MAINTAIN_SCROLL_AT_END,
  animated: true,
} as const satisfies MaintainScrollAtEndOptions;

const CITED_HISTORY_LOADING: CitedHistory = { _tag: "loading" };
const END_OPENING_SCROLL_SENTINEL = Object.freeze({});

export interface MessagesTimelineHistoryControls {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: (throughEntryId?: string, runId?: RunId | null) => void;
  readonly gaps?: ReadonlyArray<ThreadHistoryGapSeam>;
  readonly onLoadGap?: (seamItemId: string) => Promise<unknown>;
}

type ReplySource = Pick<MessageReplyReference, "messageId" | "replyTopicId">;

interface MessagesTimelineProps {
  onOpenTurnDiff?: ((runId: RunId, filePath?: string) => void) | undefined;
  /** The composer already shows the working status, so the timeline omits its own row. */
  composerWorkingStatusVisible?: boolean;
  /** The composer bubble shows this run's task list, so the timeline omits its task rows. */
  composerPlanRunId?: RunId | null;
  /** User messages spoken in a running voice mode stay out of the timeline until it ends. */
  hiddenMessageIds?: ReadonlySet<string> | undefined;
  /** Better T3 holds streamed-text motion while the environment is disconnected. */
  presentationConnected?: boolean;
  /** Bumps on reconnect, so text that streamed while away does not replay its motion. */
  presentationConnectionGeneration?: number;
  composerOverflowInset?: number;
  onContentOverflowChange?: ((overflows: boolean) => void) | undefined;
  deepPlanReview?: TimelineRowSharedState["deepPlanReview"];
  replyTopicId?: SubagentId | undefined;
  replyTopicThreads?: ReadonlyArray<EnvironmentThreadShell>;
  replySourceJump?: { readonly source: ReplySource; readonly key: string } | undefined;
  onJumpToParentReplySource?: ((source: ReplySource) => boolean) | undefined;
  inlineReplyEntries?: ReadonlyArray<TimelineEntry>;
  onForkBoundary?: TimelineRowSharedState["onForkBoundary"];
  forkAvailable?: boolean;
  forkPendingBoundary?: TimelineRowSharedState["forkPendingBoundary"];
  onOpenAgents?: TimelineRowSharedState["onOpenAgents"];
  retryAction?: TimelineRowSharedState["retryAction"];
  responseMetrics?: TimelineRowSharedState["responseMetrics"];
  composerInsetTransitionDurationMs?: number;
  onReplyMessage?: TimelineRowSharedState["onReplyMessage"];
  messageEditingEnabled?: boolean;

  pendingApprovals?: ReadonlyArray<PendingApproval>;
  heldApprovalRequestIds?: ReadonlySet<string> | undefined;
  respondingRequestIds?: TimelineRowSharedState["respondingRequestIds"];
  canOperateThread?: boolean;
  onRespondToApproval?: TimelineRowSharedState["onRespondToApproval"];
  citationRequest?: AssistantCitationRequest | null;
  citationHistory?: CitedHistory;
  onCiteAssistantText?: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => boolean;
  onAskAssistantTextInSideChat?: (citation: AssistantCitation) => boolean;
  onReplyToResponse?: TimelineRowSharedState["onReplyToResponse"];
  isWorking: boolean;
  /** The thread is catching up from a cached copy, whose working state may be stale. */
  syncing?: boolean;
  runlessWorkActive?: boolean;
  activeTurnStartedAt?: string | null;
  /** Replaces "Thinking" while the active run's provider has not started a turn. */
  providerStartingLabel?: string | null;
  providerStarting?: NonNullable<ThreadRunSummary["providerStarting"]> | null;
  worktreeSetup?: WorktreeSetupSnapshot | null;
  onCancelWorktreeSetup?: () => void;
  retryableWorkspacePreparationRunIds?: ReadonlySet<RunId>;
  onRetryWorkspacePreparation?: (runId: RunId) => void;
  onWorktreeSetupWorkLocally?: () => void;
  onOpenWorktreeSetupTerminal?: (terminalId: string) => void;
  isPreparingWorktree?: boolean;
  isCompacting?: boolean;
  awaitingUser?: "approval" | "input" | null;
  /** Which request is waiting, so a second one of the same kind is announced too. */
  awaitingRequestId?: string | null;
  footer?: ReactNode;
  /** A transient line in the timeline's existing end padding. */
  footerStatus?: ReactNode;

  listRef: React.RefObject<LegendListRef | null>;
  timelineEntries: ReadonlyArray<TimelineEntry>;
  latestRun: TimelineLatestRun | null;
  /** The run the screen reader announcer follows; see announcedRun. */
  announcedRun?: { readonly runId: RunId; readonly status: TimelineLatestRun["status"] } | null;
  /** See isDetailBehindShell. */
  detailBehindShell?: boolean;
  runningRunId?: RunId | null;
  turnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  routeThreadKey: string;
  displayThreadKey?: string;
  /** Off where another region already speaks the thread's status, like a subagent's bar. */
  announceTurnStatus?: boolean;
  onOpenToolDiff?: (target: ToolCallDiffTarget) => void;
  onOpenThread: (
    threadId: OrchestrationV2TurnItem["threadId"],
    environmentId?: EnvironmentId,
    /** How the click asked to open a subagent or side chat; a plain click when absent. */
    intent?: SideThreadOpenIntent,
  ) => void;
  renderHtmlRender?: TimelineRowSharedState["renderHtmlRender"];
  turnItemSource?: TimelineRowSharedState["turnItemSource"];
  /**
   * The thread this one is a subagent or side chat of; `open` is absent when it cannot be
   * opened from here.
   */
  parentThreadLink?: {
    readonly title: string;
    /** A side chat's inherited rows collapse into this link. */
    readonly sideChat?: boolean;
    /** Where it runs, when that is another environment. */
    readonly environmentLabel?: string;
    /** What this thread is to it, when not its subagent or side chat: `Step of`, say. */
    readonly relation?: { readonly label: string; readonly actionLabel: string };
    readonly open?: () => void;
  } | null;
  workflowOpening?: WorkflowOpening | null;
  onForkFromRun?: (input: {
    readonly sourceThreadId: ThreadId;
    readonly runId: RunId;
  }) => Promise<void>;
  supportsConversationRollback: boolean;
  threadStartCheckpointAvailable?: boolean;
  availableRevertTurnCounts?: ReadonlyMap<RunId | null, number> | undefined;
  onRevertToTurnCount: (targetTurnCount: number, messageId: MessageId) => void;
  onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  onSendAppMessage?: (text: string) => Promise<void>;
  onVisualizationAction?: (prompt: string) => void;
  onRunShellCommand?: (command: string) => void;
  isRevertingCheckpoint: boolean;
  onImageExpand: (preview: ExpandedImagePreview) => void;
  onFileOpen?: (attachment: ChatFileAttachment) => void;
  onFileDownload?: (attachment: ChatFileAttachment) => void;
  activeThreadEnvironmentId: EnvironmentId;
  markdownCwd: string | undefined;
  resolvedTheme: "light" | "dark";
  timestampFormat: TimestampFormat;
  workspaceRoot: string | undefined;
  skills?: ReadonlyArray<ServerProviderSkill>;
  runs: ReadonlyArray<HandoffTimelineRun>;
  anchorMessageId: MessageId | null;
  onAnchorReady: (messageId: MessageId, anchorIndex: number) => void;
  onAnchorSizeChanged: (messageId: MessageId, size: number) => void;
  contentInsetEndAdjustment: number;
  onIsAtEndChange: (isAtEnd: boolean) => void;
  /** Disable while reading history to prevent LegendList re-pinning near the bottom. */
  liveFollowEnabled: boolean;
  /** Receives the list's viewport when it mounts; the returned cleanup runs when it goes away. */
  onViewportAttach?: (viewport: TimelineViewport) => () => void;
  /** The footer's content grew, such as a new queued turn or status line. */
  onFooterGrow?: () => void;
  findOpen?: boolean;
  hideEmptyPlaceholder?: boolean;
  /** Composer space to center the empty state against; held steady through collapse. */
  emptyPlaceholderInset: number;
  topFadeEnabled?: boolean;
  historyControls?: MessagesTimelineHistoryControls | undefined;
  inlineHistoryControls?: MessagesTimelineHistoryControls | undefined;
  findExpanded?: boolean;
  findQuery?: string;
  activeFindMatch?: ThreadFindMatch | null;
  findNavigationId?: number;
}

export function MessagesTimeline(props: MessagesTimelineProps) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Speech follows the displayed thread rather than the lifetime of virtualized message rows.
  useEffect(
    () => () => {
      if (readAloudController.getSnapshot().id?.startsWith(`${props.routeThreadKey}:`))
        readAloudController.stop();
    },
    [props.routeThreadKey],
  );
  const find = useContext(ThreadFindTimelineContext);
  const findOpen = find?.findOpen ?? props.findOpen;
  return (
    <McpServerIconsProvider environmentId={props.activeThreadEnvironmentId}>
      <ConversationTimeline
        {...props}
        {...find}
        liveFollowEnabled={!findOpen && props.liveFollowEnabled}
      />
    </McpServerIconsProvider>
  );
}

const ConversationTimeline = memo(function ConversationTimeline({
  composerWorkingStatusVisible = false,
  composerPlanRunId = null,
  hiddenMessageIds,
  presentationConnected = true,
  presentationConnectionGeneration = 0,
  onReplyMessage,
  onForkBoundary,
  forkAvailable = true,
  forkPendingBoundary = null,
  onOpenAgents,
  retryAction = null,
  replyTopicId,
  replyTopicThreads = EMPTY_REPLY_TOPIC_THREADS,
  replySourceJump,
  onJumpToParentReplySource,
  inlineReplyEntries = EMPTY_INLINE_REPLY_ENTRIES,
  messageEditingEnabled = false,
  responseMetrics,
  composerOverflowInset,
  onContentOverflowChange,
  deepPlanReview,
  composerInsetTransitionDurationMs = 0,
  pendingApprovals = EMPTY_PENDING_APPROVALS,
  heldApprovalRequestIds,
  respondingRequestIds = EMPTY_RESPONDING_REQUEST_IDS,
  canOperateThread = false,
  onRespondToApproval,
  citationRequest = null,
  citationHistory = CITED_HISTORY_LOADING,
  onCiteAssistantText,
  onAskAssistantTextInSideChat,
  onReplyToResponse,
  isWorking,
  syncing = false,
  runlessWorkActive = false,
  activeTurnStartedAt = null,
  providerStartingLabel = null,
  providerStarting = null,
  worktreeSetup = null,
  footer = null,
  footerStatus = null,
  onCancelWorktreeSetup,
  retryableWorkspacePreparationRunIds = EMPTY_RUN_IDS,
  onRetryWorkspacePreparation,
  onWorktreeSetupWorkLocally,
  onOpenWorktreeSetupTerminal,
  isPreparingWorktree = false,
  isCompacting = false,
  awaitingUser = null,
  awaitingRequestId = null,
  listRef,
  timelineEntries,
  findOpen = false,
  findExpanded = false,
  findQuery = "",
  activeFindMatch = null,
  findNavigationId = 0,
  latestRun,
  announcedRun = null,
  detailBehindShell = false,
  runningRunId = null,
  turnDiffSummaries,
  routeThreadKey,
  displayThreadKey,
  announceTurnStatus = true,
  onOpenToolDiff,
  onOpenTurnDiff,
  onOpenThread,
  renderHtmlRender,
  turnItemSource,
  parentThreadLink = null,
  workflowOpening = null,
  onForkFromRun,
  supportsConversationRollback,
  threadStartCheckpointAvailable = false,
  availableRevertTurnCounts,
  onRevertToTurnCount,
  onUseArtifactTemplate = NOOP_USE_ARTIFACT_TEMPLATE,
  onSendAppMessage,
  onVisualizationAction,
  onRunShellCommand,
  isRevertingCheckpoint,
  onImageExpand,
  onFileOpen = NOOP_OPEN_ATTACHMENT,
  onFileDownload = NOOP_OPEN_ATTACHMENT,
  activeThreadEnvironmentId,
  markdownCwd,
  resolvedTheme,
  timestampFormat,
  workspaceRoot,
  skills = EMPTY_TIMELINE_SKILLS,
  runs: runsProp,
  anchorMessageId,
  onAnchorReady,
  onAnchorSizeChanged,
  contentInsetEndAdjustment: composerInsetEnd,
  onIsAtEndChange,
  liveFollowEnabled,
  onViewportAttach,
  onFooterGrow,
  hideEmptyPlaceholder = false,
  emptyPlaceholderInset,
  topFadeEnabled = false,
  historyControls,
  inlineHistoryControls,
}: MessagesTimelineProps) {
  const chatVisualMode = useChatVisualMode();
  const presentationMotionPreference = useBetterT3DeviceFeature("chat.presentationMotion");
  const characterStreamingMotion = useBetterT3DeviceFeature("chat.characterStreamingMotion");
  const nativeSubagentPreference = useBetterT3DeviceFeature("agent.nativeSubagentDisplay");
  const nativeSubagentDisplay = turnItemSource !== undefined || nativeSubagentPreference;
  const reasoningEnabled = useClientSettings((settings) => settings.showReasoning);
  const workingReasoningPreference = useBetterT3DeviceFeature("agent.reasoningWorkingOverlay");
  const inlineReasoningPreference = useBetterT3DeviceFeature("agent.reasoningInMessage");
  const workingReasoningDialogAvailable = useWorkingReasoningDialogAvailable();
  const showWorkingReasoning =
    reasoningEnabled && workingReasoningPreference && workingReasoningDialogAvailable;
  const showReasoning = reasoningEnabled && !showWorkingReasoning;
  const showMessageReasoning = showReasoning && inlineReasoningPreference;
  const editMessage = useAtomCommand(threadEnvironment.editMessage, { reportFailure: false });
  const [editing, setEditing] = useState<{
    readonly threadKey: string;
    readonly message: import("../../types").ChatMessage;
    readonly draftRef: { current: string };
  } | null>(null);
  const windowsHost =
    useAtomValue(serverEnvironment.configValueAtom(activeThreadEnvironmentId))?.environment.platform
      .os === "windows";
  const gt = useGT();
  const canvas = use(ChatCanvasTimelineContext);
  const previewEndInset = canvas?.previewEndInset;
  const contentInsetEndAdjustment =
    previewEndInset == null ? composerInsetEnd : Math.max(composerInsetEnd, previewEndInset);
  const listIdentityKey = displayThreadKey ?? routeThreadKey;
  // LegendList keys its WeakMap size cache by keyExtractor; a per-mount instance lets
  // unmounted timelines and their detached DOM be collected.
  const [keyExtractor] = useState(createTimelineKeyExtractor);
  // Snapshot restore positions on identity changes; ongoing scroll writes must not move them.
  // Find open at the opening is part of the snapshot: opening find later
  // announces its own navigation (threadFindStore's announceOpening).
  const [listState, setListState] = useState(() => ({
    ...timelineListStateFor(listIdentityKey),
    findOpenAtOpening: findOpen,
  }));
  const [expandedRunIds, setExpandedRunIds] = useState<ReadonlySet<RunId>>(
    () => listState.rememberedPosition?.disclosures?.runs ?? new Set(),
  );
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => listState.rememberedPosition?.disclosures?.workGroups ?? new Set(),
  );
  const [expandedAttemptIds, setExpandedAttemptIds] = useState<ReadonlySet<RunAttemptId>>(
    () => listState.rememberedPosition?.disclosures?.attempts ?? new Set(),
  );
  // A list that opens on a thread with find open takes the opening step below,
  // so the restore runs and releases follow once for find.
  const [positionedThreadKey, setPositionedThreadKey] = useState<string | null>(() =>
    listState.rememberedPosition?.atEnd === false || findOpen ? null : listIdentityKey,
  );
  const restoringThreadPosition = positionedThreadKey !== listIdentityKey;
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const presentationMotion =
    chatVisualMode === "better-t3" && presentationMotionPreference && !prefersReducedMotion;
  const [settlingListIdentity, setSettlingListIdentity] = useState<string | null>(listIdentityKey);
  const [playingAudioRows, setPlayingAudioRows] = useState<ReadonlyMap<HTMLAudioElement, string>>(
    () => new Map(),
  );
  const [fullscreenAppRowId, setFullscreenAppRowId] = useState<string | null>(null);
  let paintedExpandedRunIds = expandedRunIds;
  let paintedExpandedWorkGroupIds = expandedWorkGroupIds;
  let paintedExpandedAttemptIds = expandedAttemptIds;
  const identityChanged = listState.identity !== listIdentityKey;
  const { rememberedPosition, workGroupViewState } = identityChanged
    ? timelineListStateFor(listIdentityKey)
    : listState;
  if (identityChanged) {
    setPlayingAudioRows(new Map());
    setListState({
      identity: listIdentityKey,
      rememberedPosition,
      workGroupViewState,
      findOpenAtOpening: findOpen,
    });
    setPositionedThreadKey(null);
    setSettlingListIdentity(listIdentityKey);
    // A viewer pinned in another thread must not keep live follow off here,
    // nor when that thread comes back.
    setFullscreenAppRowId(null);
    paintedExpandedRunIds = rememberedPosition?.disclosures?.runs ?? new Set();
    paintedExpandedWorkGroupIds = rememberedPosition?.disclosures?.workGroups ?? new Set();
    paintedExpandedAttemptIds = rememberedPosition?.disclosures?.attempts ?? new Set();
    setExpandedRunIds(paintedExpandedRunIds);
    setExpandedWorkGroupIds(paintedExpandedWorkGroupIds);
    setExpandedAttemptIds(paintedExpandedAttemptIds);
  }
  const citationThreadRef = parseScopedThreadKey(routeThreadKey);
  const openPullRequest = useOpenPrLink(citationThreadRef ?? undefined);
  const [minimapStripMap] = useState(() => new Map<string, HTMLSpanElement>());
  const normalizedFindQuery = findQuery.trim();
  const findActive = findExpanded;
  const preserveDisclosurePosition = (
    anchorKey: string,
    opening: boolean,
    pauseLiveFollow = false,
  ) => {
    const list = listRef.current;
    if (!list || (!pauseLiveFollow && isWorking && list.getState().isFollowingEnd)) return;
    list.cancelScroll();
    // A close keeps the first visible row in place instead. An anchor on the control asks for
    // an offset past the new end once the rows below cannot fill the view, which the list pads
    // with blank space for a frame.
    if (opening) list.anchorVisibleContent({ key: anchorKey });
  };

  // Turn and attempt folds reveal later rows rather than growing their own row.
  const onToggleTurnFold = (runId: RunId) => {
    preserveDisclosurePosition(`turn-fold:${runId}`, !expandedRunIds.has(runId));
    setExpandedRunIds((existing) => {
      const next = new Set(existing);
      if (next.has(runId)) {
        next.delete(runId);
      } else {
        next.add(runId);
      }
      return next;
    });
  };
  const onToggleWorkGroup = useStableCallback((groupId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey, !expandedWorkGroupIds.has(groupId), true);
    setExpandedWorkGroupIds((existing) => {
      const next = new Set(existing);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  });
  const onToggleAttemptFold = (attemptId: RunAttemptId) => {
    preserveDisclosurePosition(`attempt-fold:${attemptId}`, !expandedAttemptIds.has(attemptId));
    setExpandedAttemptIds((existing) => {
      const next = new Set(existing);
      if (next.has(attemptId)) {
        next.delete(attemptId);
      } else {
        next.add(attemptId);
      }
      return next;
    });
  };

  // An interrupted run opens its fold; a newer run closes the previous run's.
  const [observedLatestRun, setObservedLatestRun] = useState({
    identity: listIdentityKey,
    runId: latestRun?.runId,
    status: latestRun?.status,
  });
  if (
    observedLatestRun.identity !== listIdentityKey ||
    observedLatestRun.runId !== latestRun?.runId ||
    observedLatestRun.status !== latestRun?.status
  ) {
    setObservedLatestRun({
      identity: listIdentityKey,
      runId: latestRun?.runId,
      status: latestRun?.status,
    });
    const previousRunId = observedLatestRun.runId;
    if (
      observedLatestRun.identity === listIdentityKey &&
      latestRun &&
      previousRunId !== undefined
    ) {
      if (latestRun.runId === previousRunId) {
        if (observedLatestRun.status === "running" && latestRun.status === "interrupted") {
          setExpandedRunIds((existing) => new Set(existing).add(latestRun.runId));
        }
      } else {
        setExpandedRunIds((existing) => {
          if (!existing.has(previousRunId)) return existing;
          const next = new Set(existing);
          next.delete(previousRunId);
          return next;
        });
      }
    }
  }

  const preferredToolCallVisibility = useClientSettings((settings) => settings.toolCallVisibility);
  const screenReaderAnnouncements = useClientSettings(
    (settings) => settings.screenReaderAnnouncements,
  );
  const toolCallVisibility =
    findActive && preferredToolCallVisibility === "zen" ? "hideAll" : preferredToolCallVisibility;
  const revealedMessageId = citationRequest?.citation.messageId ?? null;
  // Imported turns and post-steer work fold under synthetic keys, not the entries' run ids.
  const findFoldRunIds = findActive
    ? timelineTurnFoldRunIdsByEntryId({
        timelineEntries,
        showReasoning,
        showWorkingReasoning,
        latestRun,
        runningRunId,
        isWorking,
        runlessWorkActive,
        toolCallVisibility,
        revealedMessageId,
      })
    : null;
  const activeFindRunId =
    findActive && activeFindMatch ? findFoldRunIds?.get(activeFindMatch.entryId) : undefined;
  const [expandedFindRunId, setExpandedFindRunId] = useState<RunId | undefined>();
  if (expandedFindRunId !== activeFindRunId) {
    setExpandedFindRunId(activeFindRunId);
    if (activeFindRunId) {
      setExpandedRunIds((previous) =>
        previous.has(activeFindRunId) ? previous : new Set(previous).add(activeFindRunId),
      );
    }
  }
  // A cited response folded inside a turn opens its fold once per activation;
  // the user can fold it again. Only a citation that can still land opens one.
  // The marker stops the O(entries) fold lookup once the entry is found, since
  // the href stays in the URL after the citation settles.
  const [citationExpandedFor, setCitationExpandedFor] = useState<string | null>(null);
  // Back/Forward can restore an earlier activation key, so the marker clears
  // between activations and a revisit opens the fold again.
  if (!citationRequest && citationExpandedFor !== null) setCitationExpandedFor(null);
  const citedEntry =
    citationRequest &&
    citationExpandedFor !== citationRequest.key &&
    citationHistory._tag !== "failed"
      ? timelineEntries.find(
          (entry) =>
            (entry.kind === "message" &&
              entry.message.role === "assistant" &&
              entry.message.id === citationRequest.citation.messageId) ||
            ((entry.kind === "sent-message" || entry.kind === "proposed-plan") &&
              entry.id === citationRequest.citation.messageId),
        )
      : undefined;
  if (citationRequest && citedEntry) {
    const citedRunId = (
      findFoldRunIds ??
      timelineTurnFoldRunIdsByEntryId({
        timelineEntries,
        showReasoning,
        showWorkingReasoning,
        latestRun,
        runningRunId,
        isWorking,
        runlessWorkActive,
        toolCallVisibility,
        revealedMessageId,
      })
    ).get(citedEntry.id);
    setCitationExpandedFor(citationRequest.key);
    if (citedRunId) {
      setExpandedRunIds((previous) =>
        previous.has(citedRunId) ? previous : new Set(previous).add(citedRunId),
      );
    }
    const citedAttempt = citedEntry.attempt;
    if (citedAttempt?.status === "superseded") {
      setExpandedAttemptIds((previous) =>
        previous.has(citedAttempt.id) ? previous : new Set(previous).add(citedAttempt.id),
      );
    }
  }
  const visibleExpandedRunIds =
    !activeFindRunId || paintedExpandedRunIds.has(activeFindRunId)
      ? paintedExpandedRunIds
      : new Set(paintedExpandedRunIds).add(activeFindRunId);

  const activeFindAttemptId = activeFindMatch
    ? timelineEntries.find((entry) => entry.id === activeFindMatch.entryId)?.attempt?.id
    : undefined;
  const [expandedFindAttemptId, setExpandedFindAttemptId] = useState<RunAttemptId | undefined>();
  if (expandedFindAttemptId !== activeFindAttemptId) {
    setExpandedFindAttemptId(activeFindAttemptId);
    if (activeFindAttemptId) {
      setExpandedAttemptIds((previous) =>
        previous.has(activeFindAttemptId) ? previous : new Set(previous).add(activeFindAttemptId),
      );
    }
  }
  const visibleExpandedAttemptIds =
    activeFindAttemptId && !paintedExpandedAttemptIds.has(activeFindAttemptId)
      ? new Set(paintedExpandedAttemptIds).add(activeFindAttemptId)
      : paintedExpandedAttemptIds;

  const isVisiblePendingApproval = (approval: PendingApproval) =>
    !heldApprovalRequestIds?.has(approval.requestId);
  const pendingApprovalRequestIds = new Set(
    pendingApprovals.filter(isVisiblePendingApproval).map((approval) => approval.requestId),
  );
  const parentRows = useIncrementalTimelineRows(`${listIdentityKey}\0${workspaceRoot ?? ""}`, {
    chatVisualMode,
    inlineReplyTimes:
      chatVisualMode === "better-t3" && inlineReplyEntries.length > 0
        ? new Set(
            inlineReplyEntries.flatMap((entry) =>
              entry.kind === "message" && entry.projectedItem ? [entry.createdAt] : [],
            ),
          )
        : undefined,
    nativeSubagentDisplay,
    showReasoning,
    showWorkingReasoning,
    showMessageReasoning,
    hideWorkingIndicator:
      chatVisualMode === "better-t3" &&
      composerWorkingStatusVisible &&
      !isCompacting &&
      !isPreparingWorktree &&
      worktreeSetup?.phase !== "running",
    composerPlanRunId,
    hiddenMessageIds,
    timelineEntries,
    pendingApprovalRequestIds,
    latestRun,
    runningRunId,
    expandedRunIds: visibleExpandedRunIds,
    expandedAttemptIds: visibleExpandedAttemptIds,
    expandedWorkGroupIds: paintedExpandedWorkGroupIds,
    isWorking,
    runlessWorkActive,
    activeTurnStartedAt,
    turnDiffSummaries,
    supportsConversationRollback,
    threadStartCheckpointAvailable,
    historyGaps: historyControls?.gaps?.length ? historyControls.gaps : undefined,
    availableRevertTurnCounts,
    worktreeSetup,
    toolCallVisibility,
    revealedMessageId,
  });
  const rawRows = insertInlineReplyMessageRows(parentRows, inlineReplyEntries);
  const rowMotion = useChatRowPresence(
    rawRows,
    listIdentityKey,
    presentationMotion,
    visibleExpandedRunIds,
  );
  const rows = useStableRows(rowMotion.rows, listIdentityKey);
  const readAloudSettings = useClientSettings((settings) => settings.readAloud);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Lends the read-aloud player a way back to a reply that virtualization unmounted.
  useEffect(
    () =>
      setReadAloudRevealer((id) => {
        const index = rows.findIndex(
          (row) => row.kind === "message" && `${routeThreadKey}:${row.message.id}` === id,
        );
        if (index === -1) return false;
        void listRef.current?.scrollToIndex({
          index,
          animated: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
        });
        return true;
      }),
    [rows, routeThreadKey, listRef],
  );
  // Read aloud reads only finished replies, as the reply's own button does.
  const readableText = (messageId: string) => {
    const row = rows.find(
      (candidate) => candidate.kind === "message" && candidate.message.id === messageId,
    );
    return row?.kind === "message" &&
      row.message.role === "assistant" &&
      !row.message.streaming &&
      row.message.text.trim()
      ? row.message.text
      : null;
  };
  const readFromHere =
    readAloudSettings.provider === "off"
      ? undefined
      : {
          canRead: (messageId: string) => readableText(messageId) !== null,
          read: (messageId: string, node: Node, offset: number) => {
            const markdown = readableText(messageId);
            if (markdown === null) return;
            const id = `${routeThreadKey}:${messageId}`;
            const from = readAloudSourceAt(id, markdown, node, offset);
            void (
              from === null
                ? readAloudController.start(id, markdown, readAloudSettings)
                : readAloudController.start(id, markdown, readAloudSettings, from)
            ).then(() => toastReadAloudError(id, gt`Could not read aloud`));
          },
        };
  const matchedApprovalRequestIds = new Set<string>();
  for (const row of pendingApprovalRequestIds.size > 0 ? rows : []) {
    const entries =
      row.kind === "work" ? row.groupedEntries : row.kind === "work-live" ? [row.entry] : [];
    for (const entry of entries) {
      const item = entry.projectedItem?.item;
      if (item?.type === "approval_request") matchedApprovalRequestIds.add(item.requestId);
    }
  }
  const unmatchedPendingApprovals = pendingApprovals.filter(
    (approval) =>
      isVisiblePendingApproval(approval) && !matchedApprovalRequestIds.has(approval.requestId),
  );
  // Run status/timestamps change per stream event; keep them out of shared row context.
  const runs = useStableHandoffRuns(runsProp);
  const minimapItems = deriveTimelineMinimapItems(rows);
  const minimapRowIndices = minimapItems.map((item) => item.rowIndex);
  const restoreRowIndex =
    restoringThreadPosition && rememberedPosition?.atEnd === false
      ? rows.findIndex((row) => row.id === rememberedPosition.rowId)
      : -1;
  const restoringAlwaysRender =
    restoringThreadPosition && restoreRowIndex >= 0 ? { indices: [restoreRowIndex] } : undefined;
  const showsEmptyState =
    rows.length === 0 &&
    unmatchedPendingApprovals.length === 0 &&
    !isWorking &&
    parentThreadLink === null &&
    historyControls === undefined &&
    !inlineHistoryControls?.hasMoreHistory &&
    !inlineHistoryControls?.error &&
    footer === null;
  const [listOpening, setListOpening] = useState<TimelineListOpening>(() =>
    nextListOpening({ mounted: false }, !showsEmptyState, listIdentityKey),
  );
  const nextOpening = nextListOpening(listOpening, !showsEmptyState, listIdentityKey);
  if (nextOpening !== listOpening) setListOpening(nextOpening);
  const listOpenedOn = nextOpening.mounted ? nextOpening.identity : null;
  const viewportRef = useRef<TimelineViewport | null>(null);
  const navigateTimeline = () => viewportRef.current?.navigate({ releasesFollow: true });
  const restoreReady = restoringThreadPosition && rows.length > 0;
  // Z: syncs LegendList's scroll position with which thread it shows. The list
  // is not keyed per thread and reports no "new data" event, and the restore
  // must land before paint, after LegendList's own layout effects applied the
  // new data. A citation request that arrives mid-restore takes over.
  const { findOpenAtOpening } = identityChanged ? { findOpenAtOpening: findOpen } : listState;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores LegendList's scroll position for the shown thread before paint, after the list's own layout
  useLayoutEffect(() => {
    const list = listRef.current;
    const viewport = viewportRef.current;
    if (!restoreReady || !list || !viewport) return;
    return startTimelinePositionRestore({
      list,
      viewport,
      listIdentityKey,
      listOpenedOn,
      rememberedPosition,
      citationPending: citationRequest !== null,
      releaseForFind: findOpenAtOpening,
      onPositioned: setPositionedThreadKey,
    });
  }, [
    citationRequest,
    findOpenAtOpening,
    listIdentityKey,
    listOpenedOn,
    listRef,
    rememberedPosition,
    restoreReady,
    viewportRef,
  ]);

  const [timelineViewportElement, setTimelineViewportElement] = useState<HTMLDivElement | null>(
    null,
  );
  const [timelineScrollElement, setTimelineScrollElement] = useState<HTMLElement | null>(null);
  const { streamingMotionReady, canAnimateInitialText } = useChatPresentationMotion({
    identity: `${listIdentityKey}:${presentationConnectionGeneration}`,
    mode: chatVisualMode,
    enabled: presentationMotion,
    textMotion: characterStreamingMotion && !prefersReducedMotion,
    // Text that arrives while history loads or the reader is scrolled away is not new to them.
    connected:
      presentationConnected &&
      !syncing &&
      !historyControls?.loading &&
      !inlineHistoryControls?.loading &&
      liveFollowEnabled,
    entries: timelineEntries,
    rows,
    viewport: timelineViewportElement,
  });
  useChatInteractionMotion(timelineViewportElement, presentationMotion, listIdentityKey);
  useTimelineRestingPointer(timelineViewportElement);
  const {
    target: readyCitationRequest,
    positioning: citationPositioning,
    onListLoad: onCitationListLoad,
    alwaysRender: citationAlwaysRender,
  } = useAssistantCitationTarget({
    request: citationRequest,
    phase: citationRequest
      ? resolveCitationPhase({
          history: citationHistory,
          messageId: citationRequest.citation.messageId,
          entries: timelineEntries,
          rows,
        })
      : null,
    viewport: timelineViewportElement,
    onManualNavigation: navigateTimeline,
  });
  const [findListReady, setFindListReady] = useState(false);
  const reportContentOverflow = useStableCallback((rowCount?: number, inset?: number) =>
    onContentOverflowChange?.(
      (rowCount ?? rows.length) > 0 &&
        timelineContentOverflowsViewport(listRef.current?.getState(), {
          composerInset: inset ?? composerOverflowInset ?? contentInsetEndAdjustment,
          anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
        }),
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Report measured transcript overflow after committed rows or reserved composer space change.
  useLayoutEffect(
    () => reportContentOverflow(rows.length, composerOverflowInset ?? contentInsetEndAdjustment),
    [reportContentOverflow, rows.length, composerOverflowInset, contentInsetEndAdjustment],
  );
  const opensAtEnd = !findActive && citationRequest === null && rememberedPosition?.atEnd !== false;
  const handleListLoad = () => {
    // Our follow owns the end from here. LegendList keeps the opening's end target and replays that
    // scroll when the footer and rows change later, so a finished turn jumped to the top. Any
    // imperative scroll ends the target, a missing item without moving; anchors and restores scroll.
    if (opensAtEnd && anchorMessageId === null && !restoringThreadPosition) {
      void listRef.current?.scrollToItem({ item: END_OPENING_SCROLL_SENTINEL, animated: false });
    }
    reportContentOverflow();
    onCitationListLoad();
    setFindListReady(true);
  };
  const [minimapHasPersistentGutter, setMinimapHasPersistentGutter] = useState(false);
  // Every full-screen viewer reports false when it unmounts, so a row that leaves the list
  // while full screen releases its pin too.
  const onAppFullscreenChange = (rowId: string, fullscreen: boolean) => {
    setFullscreenAppRowId((current) => (fullscreen ? rowId : current === rowId ? null : current));
  };
  const selectedRowIds = useSelectedTimelineRowIds(timelineViewportElement);
  const alwaysRenderIndices = [
    ...(restoringAlwaysRender?.indices ?? []),
    ...timelineRowSpanIndices(rows, selectedRowIds),
  ];
  // Screen readers can only reach headings in the DOM. Keeping the first and
  // last messages mounted lets heading navigation wrap to either end.
  const firstMessageRow = rows.find(isMessageRow);
  const lastMessageRow = rows.findLast(isMessageRow);
  const alwaysRenderKeys = [
    ...(firstMessageRow ? [firstMessageRow.id] : []),
    ...(lastMessageRow && lastMessageRow !== firstMessageRow ? [lastMessageRow.id] : []),
    ...(citationAlwaysRender?.keys ?? []),
    ...(fullscreenAppRowId === null ? [] : [fullscreenAppRowId]),
    ...new Set(
      [...playingAudioRows].filter(([audio]) => audio.isConnected).map(([, rowId]) => rowId),
    ),
  ];
  const alwaysRender =
    alwaysRenderIndices.length === 0 && alwaysRenderKeys.length === 0
      ? undefined
      : {
          ...(alwaysRenderIndices.length === 0 ? {} : { indices: alwaysRenderIndices }),
          ...(alwaysRenderKeys.length === 0 ? {} : { keys: alwaysRenderKeys }),
        };
  const [minimapHitStrip, setMinimapHitStrip] = useState({ left: 0, width: 0 });
  const [minimapCurrentIndex, setMinimapCurrentIndex] = useState<number | null>(null);
  const [minimapAtEnd, setMinimapAtEnd] = useState(false);
  const handleAnchorReady = (info: { anchorIndex: number | undefined }) => {
    if (anchorMessageId !== null && info.anchorIndex !== undefined) {
      onAnchorReady(anchorMessageId, info.anchorIndex);
    }
  };
  const handleAnchorSizeChanged = (size: number) => {
    if (anchorMessageId !== null) {
      onAnchorSizeChanged(anchorMessageId, size);
    }
  };
  const anchoredEndSpaceConfig = resolveChatListAnchoredEndSpace(
    rows,
    anchorMessageId,
    (row) => (row.kind === "message" && row.message.role === "user" ? row.message.id : null),
    { anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET },
  );
  const anchoredEndSpace = anchoredEndSpaceConfig
    ? {
        ...anchoredEndSpaceConfig,
        onReady: handleAnchorReady,
        onSizeChanged: handleAnchorSizeChanged,
      }
    : undefined;
  const maintainVisibleContentPosition = {
    data: true,
    size: true,
  };

  const refreshMinimap = useStableCallback(() => {
    const state = listRef.current?.getState?.();
    if (restoringThreadPosition || state?.data !== rows) return;
    if (!state || minimapItems.length === 0) {
      return;
    }

    const firstBufferedIndex = state.startBuffered;
    const firstBufferedRow: HTMLElement | undefined =
      firstBufferedIndex == null ? undefined : state.elementAtIndex(firstBufferedIndex);
    const firstBufferedTop =
      firstBufferedIndex == null ? undefined : state.positionAtIndex(firstBufferedIndex);
    const viewport = listRef.current?.getScrollableNode() ?? undefined;
    // Cached row positions exclude the header and pending scroll adjustments.
    const scroll =
      firstBufferedRow && viewport && firstBufferedTop !== undefined
        ? firstBufferedTop +
          viewport.getBoundingClientRect().top -
          firstBufferedRow.getBoundingClientRect().top
        : state.scroll;
    const visibleRange = resolveTimelineMinimapVisibleRange({ ...state, scroll });
    // Long threads share a strip between items; it is in view if any of them is.
    const stripsInView = new Map<HTMLSpanElement, boolean>();
    for (const [index, item] of minimapItems.entries()) {
      const strip = minimapStripMap.get(item.id);
      if (!strip) continue;
      const inView = isTimelineMinimapTurnVisible(
        item.rowIndex,
        minimapItems[index + 1]?.rowIndex,
        visibleRange.start,
        visibleRange.end,
      );
      stripsInView.set(strip, inView || stripsInView.get(strip) === true);
    }
    for (const [strip, inView] of stripsInView) {
      const next = inView ? "true" : "false";
      // Avoid dirtying style state on every scroll tick for unchanged strips.
      if (strip.dataset.inView !== next) {
        strip.dataset.inView = next;
      }
    }
    // Ignore rows ending within the offset minimap navigation leaves above its target, or
    // Next turn keeps retargeting the same row. 1px absorbs device-pixel scroll rounding.
    const currentInset = TIMELINE_MINIMAP_TARGET_OFFSET + 1;
    const currentRange = resolveTimelineMinimapVisibleRange({
      ...state,
      scroll: scroll + currentInset,
      scrollLength: state.scrollLength - currentInset,
    });
    const nextCurrentIndex = resolveTimelineMinimapCurrentIndex({
      visibleStart: currentRange.start,
      visibleEnd: currentRange.end,
      rowIndices: minimapRowIndices,
    });
    setMinimapCurrentIndex((current) =>
      current === nextCurrentIndex ? current : nextCurrentIndex,
    );
    // The exact bottom, not the follow re-arm zone: Next can still scroll inside that zone.
    setMinimapAtEnd(
      viewport !== undefined &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1,
    );
  });

  const minimapRefreshFrameRef = useRef<number | null>(null);
  const scheduleMinimapRefresh = useStableCallback(() => {
    if (minimapRefreshFrameRef.current !== null) return;
    // LegendList recycles row containers before React commits their positions.
    minimapRefreshFrameRef.current = requestAnimationFrame(() => {
      minimapRefreshFrameRef.current = null;
      refreshMinimap();
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the minimap skips refreshes until the restore commits, and the restore can land without a scroll event
  useLayoutEffect(() => {
    if (!restoringThreadPosition) scheduleMinimapRefresh();
  }, [restoringThreadPosition, scheduleMinimapRefresh]);

  // The measurement the last remember wrote, so a follow release can rewrite
  // it without reading render state from a listener.
  const lastRememberedRef = useRef<{
    readonly data: unknown;
    readonly threadKey: string;
    readonly position: Parameters<typeof rememberTimelinePosition>[1];
  } | null>(null);
  const rememberPosition = (followingEnd: boolean) => {
    const state = listRef.current?.getState?.();
    if (restoringThreadPosition || state?.data !== rows) return;
    const isAtEnd = resolveTimelineIsAtEnd(state);
    const position = state.data.length ? resolveWorkGroupScrollAnchor(state) : undefined;
    if (position && isAtEnd !== undefined) {
      const index = state.indexByKey(position.rowId);
      const row =
        index === undefined
          ? undefined
          : measuredTimelineRow(state.elementAtIndex(index), position.rowId);
      const element = listRef.current?.getScrollableNode();
      if (row && element) {
        const measured = {
          ...position,
          offsetWithinRow: element.getBoundingClientRect().top - row.getBoundingClientRect().top,
          scrollOffset: element.scrollTop,
          atEnd: isAtEnd,
          disclosures: {
            runs: paintedExpandedRunIds,
            workGroups: paintedExpandedWorkGroupIds,
            attempts: paintedExpandedAttemptIds,
            workGroupState: workGroupViewState,
          },
        };
        lastRememberedRef.current = { data: rows, threadKey: listIdentityKey, position: measured };
        rememberTimelinePosition(listIdentityKey, measured, followingEnd);
      }
    }
    return isAtEnd;
  };
  // A follow release without a scroll after it would leave the position
  // remembered as following.
  const rememberReleasedPosition = () => {
    const last = lastRememberedRef.current;
    if (last && listRef.current?.getState().data === last.data) {
      rememberTimelinePosition(last.threadKey, last.position, false);
    }
  };

  const gapSeamsByRow = historyGapSeamsByRow(
    historyControls?.gaps,
    rows,
    timelineRowHistoryEndOrdinal,
  );
  const historyAutoLoadSuppressed =
    restoringThreadPosition ||
    settlingListIdentity !== null ||
    findActive ||
    citationPositioning ||
    anchoredEndSpace !== undefined;
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadThreadKeyRef = useRef(listIdentityKey);
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const headerSizeRef = useRef(0);
  const handleListMetricsChange = useStableCallback((metrics: { readonly headerSize: number }) => {
    headerSizeRef.current = Number.isFinite(metrics.headerSize) ? metrics.headerSize : 0;
    scheduleMinimapRefresh();
  });
  const cancelAutoLoadSettleFrame = () => {
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
      autoLoadSettleFrameRef.current = null;
    }
  };
  const dispatchHistoryAutoLoad = (type: "scroll" | "intent-up" | "sync" | "layout-settled") => {
    if (historyControls === undefined && historyAutoLoadRef.current.phase === "idle") return;
    const listState = listRef.current?.getState?.();
    const scrollNode = listRef.current?.getScrollableNode();
    if (!listState || !scrollNode || listState.data !== rows) return;
    const viewport: ThreadHistoryAutoLoadViewport = {
      scrollOffset: scrollNode.scrollTop,
      viewportSize: scrollNode.clientHeight,
      contentSize: scrollNode.scrollHeight,
      timestampMs: performance.now(),
      suppressed: historyAutoLoadSuppressed,
    };
    const gaps: ThreadHistoryAutoLoadGap[] = [];
    if (gapSeamsByRow.size > 0 && historyControls?.onLoadGap) {
      const headerSize = headerSizeRef.current;
      for (const [rowId, seams] of gapSeamsByRow) {
        const rowPosition = rowId === null ? undefined : listState.positionByKey(rowId);
        const offset =
          rowId === null
            ? scrollNode.scrollHeight
            : rowPosition !== undefined && Number.isFinite(rowPosition)
              ? headerSize + rowPosition
              : Number.NaN;
        for (const seamItemId of seams) {
          gaps.push({ seamItemId, offset });
        }
      }
    }
    const firstRow = rows[0];
    const leadingItemId =
      firstRow === undefined
        ? null
        : firstRow.kind === "work" || firstRow.kind === "work-live"
          ? (firstRow.groupedEntries[0]?.id ?? firstRow.id)
          : firstRow.id;
    const boundary: ThreadHistoryAutoLoadBoundary = {
      hasMoreHistory: historyControls?.hasMoreHistory ?? false,
      loading: historyControls?.loading ?? false,
      error: historyControls?.error ?? null,
      leadingItemId,
      gaps,
    };
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport,
      boundary,
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && historyControls) {
      if (next.effect.target.kind === "top") {
        historyControls.onLoadEarlier();
      } else {
        void historyControls.onLoadGap?.(next.effect.target.seamItemId);
      }
    }
  };
  const dispatchHistoryAutoLoadStable = useStableCallback(dispatchHistoryAutoLoad);

  const handleScroll = () => {
    reportContentOverflow();
    if (restoringThreadPosition || listRef.current?.getState?.().data !== rows) return;
    const isAtEnd = rememberPosition(liveFollowEnabled && !anchoredEndSpace);
    if (isAtEnd !== undefined && !citationPositioning) {
      onIsAtEndChange(isAtEnd);
    }
    scheduleMinimapRefresh();
    if (historyControls !== undefined || historyAutoLoadRef.current.phase !== "idle") {
      dispatchHistoryAutoLoad("scroll");
    }
  };
  const handleScrollStable = useStableCallback(handleScroll);
  const historyHasMore = historyControls?.hasMoreHistory ?? false;
  const historyLoading = historyControls?.loading ?? false;
  const historyError = historyControls?.error ?? null;
  const firstHistoryRow = rows[0];
  const historyLeadingItemId =
    firstHistoryRow === undefined
      ? null
      : firstHistoryRow.kind === "work" || firstHistoryRow.kind === "work-live"
        ? (firstHistoryRow.groupedEntries[0]?.id ?? firstHistoryRow.id)
        : firstHistoryRow.id;
  const historyGapsSignature =
    historyControls?.gaps?.map((gap) => `${gap.seamItemId}:${gap.ordinal}`).join(",") ?? "";
  const syncHistoryAutoLoadStable = useStableCallback(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly error: string | null;
      readonly leadingItemId: string | null;
      readonly gapsSignature: string;
      readonly suppressed: boolean;
    }) => {
      if (autoLoadThreadKeyRef.current !== snapshot.threadKey) {
        autoLoadThreadKeyRef.current = snapshot.threadKey;
        cancelAutoLoadSettleFrame();
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase !== "settling") {
        cancelAutoLoadSettleFrame();
        return undefined;
      }
      cancelAutoLoadSettleFrame();
      autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
        autoLoadSettleFrameRef.current = null;
        if (historyAutoLoadRef.current.phase === "settling") {
          dispatchHistoryAutoLoadStable("layout-settled");
        }
      });
      return () => cancelAutoLoadSettleFrame();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with thread switches, load completion, and layout settle
  useEffect(
    () =>
      syncHistoryAutoLoadStable({
        threadKey: listIdentityKey,
        hasMoreHistory: historyHasMore,
        loading: historyLoading,
        error: historyError,
        leadingItemId: historyLeadingItemId,
        gapsSignature: historyGapsSignature,
        suppressed: historyAutoLoadSuppressed,
      }),
    [
      historyAutoLoadSuppressed,
      historyError,
      historyGapsSignature,
      historyHasMore,
      historyLeadingItemId,
      historyLoading,
      listIdentityKey,
      syncHistoryAutoLoadStable,
    ],
  );
  const citationPositioningIdentityRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- citation positioning suppresses onIsAtEndChange during scroll, and settling emits no further scroll event
  useLayoutEffect(() => {
    if (citationPositioning) {
      citationPositioningIdentityRef.current = listIdentityKey;
      return;
    }
    const settledSameThread = citationPositioningIdentityRef.current === listIdentityKey;
    citationPositioningIdentityRef.current = null;
    if (settledSameThread) handleScrollStable();
  }, [citationPositioning, handleScrollStable, listIdentityKey]);

  const measureTimelineGutter = (viewportElement: HTMLElement) => {
    const lane = viewportElement.querySelector<HTMLElement>("[data-timeline-root]");
    // ChatCanvas can shift the lane off center, so measure the gutter the minimap sits in.
    const sideGutter = lane
      ? lane.getBoundingClientRect().left - viewportElement.getBoundingClientRect().left
      : 0;
    const nextHasPersistentGutter = resolveTimelineMinimapHasPersistentGutter(sideGutter);
    setMinimapHasPersistentGutter((current) =>
      current === nextHasPersistentGutter ? current : nextHasPersistentGutter,
    );
    const nextHitStrip = resolveTimelineMinimapHitStrip(sideGutter);
    setMinimapHitStrip((current) =>
      current.left === nextHitStrip.left && current.width === nextHitStrip.width
        ? current
        : nextHitStrip,
    );
  };
  // Rows added, removed or rewrapped (chat width) change the content size,
  // which moves the scroll position, the overflow, and the content lane width.
  const lastContentSizeRef = useRef<{
    identity: string;
    height: number;
    wasWorking: boolean;
  } | null>(null);
  const stopEndCorrectionRef = useRef<(() => void) | null>(null);
  const canCorrectEndFor = useStableCallback(
    (identity: string) =>
      identity === listIdentityKey &&
      liveFollowEnabled &&
      !anchoredEndSpace &&
      !restoringThreadPosition &&
      settlingListIdentity === null &&
      !citationPositioning &&
      !findActive &&
      fullscreenAppRowId === null,
  );
  const handleContentSizeChanged = useStableCallback((laidOutData: unknown) => {
    // The first laid-out content of a newly shown thread ends its settling; a
    // frame the previous thread scheduled laid out the previous thread's rows.
    if (laidOutData === rows) {
      setSettlingListIdentity((current) => (current === listIdentityKey ? null : current));
      if (historyAutoLoadRef.current.phase === "settling") {
        cancelAutoLoadSettleFrame();
        dispatchHistoryAutoLoad("layout-settled");
      }
      const list = listRef.current;
      const viewport = viewportRef.current;
      const element = viewport?.scrollNode;
      if (list && viewport && element) {
        const state = list.getState();
        const previous = lastContentSizeRef.current;
        const height = state.contentLength;
        lastContentSizeRef.current = { identity: listIdentityKey, height, wasWorking: isWorking };
        // A turn folding or a large streamed batch can move the measured end by
        // more than a viewport before LegendList's estimated scroll settles.
        if (
          previous?.identity === listIdentityKey &&
          (isWorking || previous.wasWorking) &&
          state.scrollLength > 0 &&
          Math.abs(height - previous.height) >= state.scrollLength &&
          canCorrectEndFor(listIdentityKey) &&
          state.isFollowingEnd
        ) {
          stopEndCorrectionRef.current?.();
          let cancelled = false;
          const releaseHold = viewport.holdProgrammaticScroll();
          const stop = () => {
            if (cancelled) return;
            cancelled = true;
            unsubscribe();
            releaseHold();
            if (stopEndCorrectionRef.current === stop) stopEndCorrectionRef.current = null;
          };
          const unsubscribe = viewport.subscribe(stop);
          stopEndCorrectionRef.current = stop;
          void settleListScroll(
            list,
            measuredEndOffset,
            () =>
              cancelled ||
              listRef.current !== list ||
              viewportRef.current !== viewport ||
              !canCorrectEndFor(listIdentityKey) ||
              !element.isConnected,
          ).then(stop);
        }
      }
    }
    handleScroll();
  });
  // The content lane only moves or changes width with the viewport, the chat
  // width setting or the canvas insets (which resize its row frame), never with
  // streamed content; measuring per content frame would force a layout on every chunk.
  const measuredLaneWidthRef = useRef<string | null>(null);
  const observeLaneWidth = (lane: HTMLDivElement | null) => {
    const frame = lane?.parentElement;
    if (!lane || !frame) return;
    return observeResize([frame, lane], () => {
      const widths = `${frame.clientWidth}:${lane.clientWidth}`;
      if (widths === measuredLaneWidthRef.current) return;
      measuredLaneWidthRef.current = widths;
      const viewportElement = lane.closest<HTMLElement>("[data-assistant-citation-viewport]");
      if (viewportElement) measureTimelineGutter(viewportElement);
    });
  };
  const attachTimelineViewportElement = (viewportElement: HTMLDivElement | null) => {
    setTimelineViewportElement(viewportElement);
    if (!viewportElement) return;
    const stopObserving = observeResize(viewportElement, () => {
      measureTimelineGutter(viewportElement);
      scheduleMinimapRefresh();
    });
    return () => {
      stopObserving();
      setTimelineViewportElement(null);
    };
  };

  const threadShell = useQuietThreadShell(citationThreadRef);
  const forkedFrom =
    threadShell?.forkedFrom?.type === "run" && threadShell.lineage.sideChat !== true
      ? threadShell.forkedFrom
      : null;
  const forkSourceShell = useQuietThreadShell(
    forkedFrom ? scopeThreadRef(activeThreadEnvironmentId, forkedFrom.threadId) : null,
  );
  const translate = useInterfaceTranslator().message;
  const [replySourceRequest, setReplySourceRequest] = useState<{
    readonly identity: string;
    readonly source: ReplySource;
    readonly loadedThroughCount: number | null;
  } | null>(null);
  const [handledReplySourceJump, setHandledReplySourceJump] = useState<string | null>(null);
  if (replySourceJump && replySourceJump.key !== handledReplySourceJump) {
    setHandledReplySourceJump(replySourceJump.key);
    setReplySourceRequest({
      identity: listIdentityKey,
      source: replySourceJump.source,
      loadedThroughCount: null,
    });
  }
  const scrollToReplySource = (
    source: ReplySource,
    timelineRows: ReadonlyArray<MessagesTimelineRow>,
  ) => {
    const index = timelineRows.findIndex(
      (row) =>
        row.kind === "message" &&
        timelineMessageMatchesReplySource(row.message, source, replyTopicId),
    );
    const list = listRef.current;
    if (index < 0 || list === null) return false;
    navigateTimeline();
    void list.scrollToIndex({
      index,
      animated: !prefersReducedMotion,
      viewPosition: 0.25,
    });
    return true;
  };
  const replySourceHistory = (source: ReplySource) =>
    source.replyTopicId === replyTopicId
      ? { entries: timelineEntries, controls: historyControls }
      : { entries: inlineReplyEntries, controls: inlineHistoryControls };
  const onJumpToReplySource = useStableCallback((source: ReplySource) => {
    if (scrollToReplySource(source, rows)) return true;
    if (replyTopicId !== undefined && source.replyTopicId !== replyTopicId) {
      return onJumpToParentReplySource?.(source) ?? false;
    }
    const { entries, controls } = replySourceHistory(source);
    const loaded = entries.some(
      (entry) =>
        entry.kind === "message" &&
        timelineMessageMatchesReplySource(entry.message, source, replyTopicId),
    );
    if (!loaded && controls?.hasMoreHistory !== true && controls?.loading !== true) return false;
    setReplySourceRequest({ identity: listIdentityKey, source, loadedThroughCount: null });
    return true;
  });
  const pendingReplySource =
    replySourceRequest?.identity === listIdentityKey ? replySourceRequest : null;
  const advanceReplySource = useEffectEvent(
    (
      request: NonNullable<typeof replySourceRequest>,
      timelineRows: ReadonlyArray<MessagesTimelineRow>,
      entries: ReadonlyArray<TimelineEntry>,
      controls: MessagesTimelineHistoryControls | undefined,
    ) => {
      const finish = (found: boolean) => {
        setReplySourceRequest(null);
        if (!found)
          toastManager.add({ type: "info", title: translate("chat.reply.sourceUnavailable") });
      };
      if (scrollToReplySource(request.source, timelineRows)) return finish(true);
      const entry = entries.find(
        (candidate) =>
          candidate.kind === "message" &&
          timelineMessageMatchesReplySource(candidate.message, request.source, replyTopicId),
      );
      if (entry) {
        const runId = timelineTurnFoldRunIdsByEntryId({
          timelineEntries: entries,
          showReasoning,
          showWorkingReasoning,
          latestRun,
          runningRunId,
          isWorking,
          runlessWorkActive,
        }).get(entry.id);
        if (runId && !expandedRunIds.has(runId)) {
          setExpandedRunIds((previous) => new Set(previous).add(runId));
          return;
        }
        if (entry.attempt?.status === "superseded" && !expandedAttemptIds.has(entry.attempt.id)) {
          const attemptId = entry.attempt.id;
          setExpandedAttemptIds((previous) => new Set(previous).add(attemptId));
          return;
        }
        return finish(false);
      }
      if (controls?.loading) return;
      if (
        controls?.hasMoreHistory &&
        !controls.error &&
        request.loadedThroughCount !== entries.length
      ) {
        setReplySourceRequest({ ...request, loadedThroughCount: entries.length });
        controls.onLoadEarlier();
        return;
      }
      finish(false);
    },
  );
  const pendingReplyHistory = pendingReplySource
    ? replySourceHistory(pendingReplySource.source)
    : null;
  const pendingReplyEntries = pendingReplyHistory?.entries;
  const pendingReplyControls = pendingReplyHistory?.controls;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the source's turn or pages history until the requested reply source mounts, then scrolls the list to it
  useEffect(() => {
    if (!pendingReplySource || !pendingReplyEntries || (!findListReady && rows.length > 0)) return;
    // oxlint-disable-next-line react/set-state-in-effect -- the request ends once the list scrolled to its source or history ran out
    advanceReplySource(pendingReplySource, rows, pendingReplyEntries, pendingReplyControls);
  }, [pendingReplySource, findListReady, rows, pendingReplyEntries, pendingReplyControls]);

  // Built from props after the last hook so the compiler can memoize the row context; a map
  // made before a hook would rebuild it, and re-render every row, on each streamed update.
  const pendingApprovalsByRequestId = new Map(
    pendingApprovals
      .filter(isVisiblePendingApproval)
      .map((approval) => [approval.requestId, approval]),
  );
  const forkDividerAfterRowId = forkedFrom ? resolveForkDividerAfterRowId(rows) : null;
  const replyTopicsByMessageId = groupReplyTopics(
    deriveTimelineReplyTopics(replyTopicThreads, citationThreadRef?.threadId),
  );
  const editAvailable =
    messageEditingEnabled && canOperateThread && presentationConnected && !isWorking;
  // Kept as text so a row update that leaves the latest groups alone keeps the context value.
  const recentWorkGroupKey =
    chatVisualMode === "better-t3" ? latestSettledWorkGroupIds(rows).join("\n") : "";
  const recentWorkGroupIds: ReadonlySet<string> = new Set(
    recentWorkGroupKey === "" ? [] : recentWorkGroupKey.split("\n"),
  );
  const disclosureState = { expandedWorkGroupIds, recentWorkGroupIds };
  const sharedState: TimelineRowSharedState = {
    onOpenTurnDiff,
    chatVisualMode,
    streamingMotionEnabled: streamingMotionReady,
    canAnimateInitialText,
    forkDividerAfterRowId,
    replyTopicsByMessageId,
    onJumpToReplySource,
    onOpenReplyTopic: citationThreadRef
      ? (threadId) => useRightPanelStore.getState().openThread(citationThreadRef, threadId)
      : undefined,
    showWorkingReasoning,
    responseMetrics,
    deepPlanReview,
    presentationMotion,
    onReplyMessage,
    onForkBoundary,
    forkAvailable,
    forkPendingBoundary,
    onOpenAgents,
    retryAction,
    editAvailable,
    onEditMessage:
      messageEditingEnabled && canOperateThread
        ? (message) =>
            setEditing({
              threadKey: routeThreadKey,
              message,
              draftRef: { current: extractVoiceFileContext(message.text).text },
            })
        : undefined,
    editingMessage:
      editing?.threadKey === routeThreadKey && citationThreadRef
        ? {
            messageId: editing.message.id,
            content: (
              <InlineMessageEditor
                draftRef={editing.draftRef}
                available={editAvailable}
                onClose={() => setEditing(null)}
                onSave={async (text) => {
                  const result = await editMessage({
                    environmentId: activeThreadEnvironmentId,
                    input: {
                      threadId: citationThreadRef.threadId,
                      messageId: editing.message.id,
                      expectedText: editing.message.text,
                      text: appendVoiceFileContext(
                        text,
                        extractVoiceFileContext(editing.message.text).references,
                      ),
                    },
                  });
                  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                }}
              />
            ),
          }
        : null,

    pendingApprovals: pendingApprovalsByRequestId,
    respondingRequestIds,
    canOperateThread,
    onRespondToApproval,
    citationRequest: readyCitationRequest,
    onReplyToResponse,
    listRef,
    timestampFormat,
    routeThreadKey,
    threadRef: citationThreadRef,
    markdownCwd,
    resolvedTheme,
    workspaceRoot,
    windowsHost,
    skills,
    runs,
    activeThreadEnvironmentId,
    onRevertToTurnCount,
    onRunShellCommand,
    findActive,
    onImageExpand,
    onFileOpen,
    onUseArtifactTemplate,
    onSendAppMessage,
    onVisualizationAction,
    onAppFullscreenChange,
    onFileDownload,
    openPullRequest,
    onOpenToolDiff,
    onOpenThread,
    renderHtmlRender,
    turnItemSource,
    workflowOpening,
    onForkFromRun,
    onToggleTurnFold,
    onToggleAttemptFold,
    onToggleWorkGroup,
    onToggleWorkEntry: (anchorKey, opening) => preserveDisclosurePosition(anchorKey, opening, true),
    onCancelWorktreeSetup: onCancelWorktreeSetup ?? null,
    retryableWorkspacePreparationRunIds,
    onRetryWorkspacePreparation: onRetryWorkspacePreparation ?? null,
    onWorktreeSetupWorkLocally: onWorktreeSetupWorkLocally ?? null,
    onOpenWorktreeSetupTerminal: onOpenWorktreeSetupTerminal ?? null,
    workGroupViewState,
  };
  const compactionAwaitingRow =
    isCompacting &&
    !rows.some(
      (row) =>
        (row.kind === "context-compaction" && row.active) ||
        (row.kind === "working" && row.compacting),
    );
  const backgroundWorktreeSetup =
    worktreeSetup !== null &&
    worktreeSetup.phase === "running" &&
    worktreeSetupAgentStarted(worktreeSetup) &&
    latestRun?.startedAt != null
      ? worktreeSetup
      : null;
  const activityState: TimelineRowActivityState = {
    isWorking,
    isCompacting: compactionAwaitingRow,
    isRevertingCheckpoint,
    backgroundWorktreeSetup,
    awaitingUser: awaitingUser !== null,
    isPreparingWorktree,
    providerStartingLabel,
    providerStarting,
    latestRunId: latestRun?.runId ?? null,
    liveAnswerPreview:
      isWorking && toolCallVisibility === "zen" ? liveAnswerPreview(timelineEntries) : null,
  };
  // Mounted in both the empty and filled timeline so a thread's first turn
  // starts from a baseline instead of a fresh, silent region.
  const activityAnnouncer = (
    <ThreadActivityAnnouncer
      threadKey={announceTurnStatus ? listIdentityKey : null}
      status={awaitingUser ?? (isWorking ? "working" : "idle")}
      requestId={awaitingRequestId}
      runId={announcedRun?.runId ?? null}
      runStatus={announcedRun?.status ?? null}
      detailBehind={detailBehindShell}
      level={screenReaderAnnouncements}
      entries={screenReaderAnnouncements === "status" ? EMPTY_TIMELINE_ENTRIES : timelineEntries}
      workspaceRoot={workspaceRoot}
      windowsHost={windowsHost}
    />
  );
  const listHeaderLeadingContent =
    parentThreadLink === null ? (
      topFadeEnabled ? (
        TIMELINE_LIST_FADE_HEADER
      ) : (
        TIMELINE_LIST_HEADER
      )
    ) : (
      <div className="messages-timeline-row-frame">
        <div className="chat-content-lane pt-1 sm:pt-2">
          <TimelineSystemDivider
            label={
              parentThreadLink.relation?.label ??
              (parentThreadLink.sideChat
                ? gt({
                    context: "divider label; the parent thread title follows as a link",
                  })`Context from`
                : gt({
                    context: "divider label; the parent thread title follows as a link",
                  })`Subagent of`)
            }
            detail={
              parentThreadLink.environmentLabel === undefined
                ? parentThreadLink.title
                : gt`${{ title: parentThreadLink.title }} on ${{ environment: parentThreadLink.environmentLabel }}`
            }
            icon={parentThreadLink.sideChat ? MessagesSquareIcon : BotIcon}
            {...(parentThreadLink.open === undefined
              ? {}
              : {
                  actionLabel: parentThreadLink.relation?.actionLabel ?? gt`Open parent thread`,
                  onAction: parentThreadLink.open,
                })}
          />
        </div>
      </div>
    );
  const forkSourceThreadId = forkedFrom?.threadId;
  const listHeader = (
    <>
      {parentThreadLink === null ? listHeaderLeadingContent : null}
      {historyControls || inlineHistoryControls ? (
        <TimelineHistoryControl
          hasMoreHistory={Boolean(
            historyControls?.hasMoreHistory || inlineHistoryControls?.hasMoreHistory,
          )}
          loading={historyLoading}
          error={historyControls?.error ?? inlineHistoryControls?.error ?? null}
          onLoadEarlier={() => {
            if (historyControls?.hasMoreHistory) historyControls.onLoadEarlier();
            if (inlineHistoryControls?.hasMoreHistory) inlineHistoryControls.onLoadEarlier();
          }}
        />
      ) : null}
      {parentThreadLink !== null ? listHeaderLeadingContent : null}
      {forkSourceThreadId ? (
        <div className="messages-timeline-row-frame" data-fork-provenance="true">
          <div className="chat-content-lane">
            <TimelineSystemDivider
              label={translate("chat.timeline.forkedFrom")}
              detail={forkSourceShell?.title ?? gt`another thread`}
              icon={GitForkIcon}
              actionLabel={gt`Open source thread`}
              onAction={() => onOpenThread(forkSourceThreadId)}
            />
          </div>
        </div>
      ) : null}
    </>
  );

  const registerTimeline = canvas?.registerTimeline;
  const shouldPreserveReadingPosition = useStableCallback(
    () =>
      !liveFollowEnabled &&
      !anchoredEndSpace &&
      !findActive &&
      !citationPositioning &&
      !restoringThreadPosition,
  );
  // Stable so the list attaches once per mount, not on every render.
  const setTimelineList = useStableCallback((list: LegendListRef | null) => {
    listRef.current = list;
    const scrollNode: HTMLElement | null = list?.getScrollableNode() ?? null;
    registerTimeline?.(scrollNode);
    setTimelineScrollElement(scrollNode);
    const viewport = scrollNode
      ? attachTimelineViewport(scrollNode, (frame) => {
          const rowId = frame.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
          if (rowId && list) {
            list.cancelScroll();
            list.anchorVisibleContent({ key: rowId });
          }
        })
      : null;
    viewportRef.current = viewport;
    const stopPreservingReadingPosition = scrollNode
      ? preserveReadingPosition(scrollNode, shouldPreserveReadingPosition)
      : undefined;
    const stopListeningToViewportNavigation = viewport?.subscribe((navigation) => {
      if (
        (navigation.source === "wheel" || navigation.source === "key") &&
        navigation.direction === "up" &&
        scrollNode &&
        scrollNode.scrollTop <= 1
      ) {
        dispatchHistoryAutoLoadStable("intent-up");
      }
    });
    const detachViewport = viewport ? onViewportAttach?.(viewport) : undefined;
    const stopRememberingRelease = viewport?.onFollowReleased(rememberReleasedPosition);
    let contentSizeFrame: number | null = null;
    // LegendList lays rows out from layout effects; the next frame sees them settled.
    let scheduledData: unknown = null;
    const scheduleContentSizeChanged = () => {
      if (!list) return;
      const laidOutData = list.getState().data;
      if (contentSizeFrame !== null) {
        if (scheduledData === laidOutData) return;
        cancelAnimationFrame(contentSizeFrame);
      }
      scheduledData = laidOutData;
      contentSizeFrame = requestAnimationFrame(() => {
        contentSizeFrame = null;
        handleContentSizeChanged(laidOutData);
      });
    };
    const stopListeningToContentSize = list
      ?.getState()
      .listen("totalSize", () => scheduleContentSizeChanged());
    const stopListeningToHeaderSize = list?.getState().listen("headerSize", (size) => {
      headerSizeRef.current = Number.isFinite(size) ? size : 0;
    });
    scheduleContentSizeChanged();
    return () => {
      stopListeningToContentSize?.();
      stopListeningToHeaderSize?.();
      stopListeningToViewportNavigation?.();
      stopPreservingReadingPosition?.();
      stopRememberingRelease?.();
      stopEndCorrectionRef.current?.();
      lastContentSizeRef.current = null;
      cancelAutoLoadSettleFrame();
      headerSizeRef.current = 0;
      if (contentSizeFrame !== null) cancelAnimationFrame(contentSizeFrame);
      detachViewport?.();
      viewport?.dispose();
      if (viewportRef.current === viewport) viewportRef.current = null;
      if (minimapRefreshFrameRef.current !== null) {
        cancelAnimationFrame(minimapRefreshFrameRef.current);
        minimapRefreshFrameRef.current = null;
      }
      listRef.current = null;
      registerTimeline?.(null);
      setTimelineScrollElement(null);
    };
  });

  useThreadFindPositionReader({
    threadKey: listIdentityKey,
    navigate: navigateTimeline,
    timelineViewportElement,
    findFoldRunIds,
    timelineEntries,
    latestRun,
    runningRunId,
    isWorking,
    runlessWorkActive,
    toolCallVisibility,
    rows,
    contentInsetEndAdjustment,
  });

  const activeFindDeferredTurnKey =
    activeFindMatch === null
      ? null
      : timelineEntries
          .flatMap((entry) => {
            if (entry.kind !== "work") return [];
            const deferredWork = entry.entry.projectedItem?.item.deferredWork;
            if (deferredWork?.deferredTurn !== true) return [];
            if (activeFindMatch.runId !== null && entry.entry.runId !== activeFindMatch.runId) {
              return [];
            }
            return [deferredWork.cursor];
          })
          .join("\n") || null;

  useThreadFindNavigation({
    // Find reveals its match only after the opening restore settles; both
    // scroll the list directly, so the restore would otherwise pull it back.
    listReady: findListReady && !restoringThreadPosition,
    historyControls,
    deferredTurnKey: activeFindDeferredTurnKey,
    entries: timelineEntries,
    container: timelineViewportElement,
    query: normalizedFindQuery,
    match: activeFindMatch,
    navigationId: findNavigationId,
    rowIndex: activeFindMatch ? rows.findIndex((row) => row.id === activeFindMatch.entryId) : -1,
    listRef,
    contentInsetEndAdjustment,
  });

  // LegendList moves rows one commit late; per-row providers prevent thread context leaks.
  const onAudioPlaybackChange = (rowId: string, event: SyntheticEvent) => {
    const audio = event.target;
    if (!(audio instanceof HTMLAudioElement)) return;
    setPlayingAudioRows((current) => {
      const playing = !audio.paused && !audio.ended;
      if (playing === current.has(audio)) return current;
      const next = new Map(current);
      if (playing) next.set(audio, rowId);
      else next.delete(audio);
      return next;
    });
  };
  const onAudioUnmount = useStableCallback((audio: HTMLAudioElement) => {
    setPlayingAudioRows((current) => {
      if (!current.has(audio)) return current;
      const next = new Map(current);
      next.delete(audio);
      return next;
    });
  });
  const gapRowsKey = gapSeamsByRow.size === 0 ? "" : JSON.stringify([...gapSeamsByRow]);
  const onLoadGap = historyControls?.onLoadGap;
  const gapControls = (rowId: string | null) =>
    onLoadGap
      ? gapSeamsByRow
          .get(rowId)
          ?.map((seam) => (
            <TimelineHistoryGap
              key={seam}
              loading={historyLoading}
              onLoad={() => onLoadGap(seam)}
            />
          ))
      : null;
  const renderItem = ({ item }: { item: MessagesTimelineRow }) => (
    <TimelineMessageOwner
      state={sharedState}
      replyThreadId={item.kind === "message" ? item.inlineReplyThreadId : undefined}
    >
      {gapControls(item.id)}
      <div
        className="messages-timeline-row-frame"
        onPlayCapture={(event) => onAudioPlaybackChange(item.id, event)}
        onPauseCapture={(event) => onAudioPlaybackChange(item.id, event)}
        onEndedCapture={(event) => onAudioPlaybackChange(item.id, event)}
      >
        <div
          ref={observeLaneWidth}
          // An HTML preview can run wider than this lane, which stays the chat column's width.
          className={cn("chat-content-lane", item.kind !== "html-render" && "overflow-x-clip")}
          data-timeline-root="true"
        >
          <AudioPreviewUnmountContext value={onAudioUnmount}>
            <ChatRowMotionContext value={rowMotion}>
              <ChatTimelineRowMotion
                id={item.id}
                status={isStatusRow(item)}
                className={cn(
                  "min-w-0",
                  item.kind === "message" && item.inlineReplyThreadId !== undefined && "ps-3",
                )}
              >
                <TimelineRowContent row={item} />
              </ChatTimelineRowMotion>
            </ChatRowMotionContext>
          </AudioPreviewUnmountContext>
        </div>
      </div>
    </TimelineMessageOwner>
  );
  const listExtraData = {
    identity: listIdentityKey,
    rowCount: rows.length,
    sharedState,
    gapRowsKey,
    gapLoading: gapSeamsByRow.size > 0 && historyLoading,
  };
  const timelineListFooter = (
    <TimelineListFooter
      composerInset={anchoredEndSpace ? 0 : contentInsetEndAdjustment}
      transitionDurationMs={composerInsetTransitionDurationMs}
      onGrow={onFooterGrow}
      status={footerStatus}
    >
      {gapControls(null)}
      {footer}
      {unmatchedPendingApprovals.length > 0 ? (
        <TimelineRowCtx value={sharedState}>
          <div className="messages-timeline-row-frame">
            <div className="chat-content-lane overflow-x-clip" data-timeline-root="true">
              <WorkLogBlock>
                {unmatchedPendingApprovals.map((approval) => (
                  <TimelinePendingApprovalRow key={approval.requestId} approval={approval} />
                ))}
              </WorkLogBlock>
            </div>
          </div>
        </TimelineRowCtx>
      ) : null}
    </TimelineListFooter>
  );

  const forwardMinimapWheel = (event: WheelEvent) => {
    const scrollNode = listRef.current?.getScrollableNode();
    if (scrollNode) forwardWheelToTimeline(event, scrollNode);
  };

  if (showsEmptyState) {
    return (
      <>
        {activityAnnouncer}
        <div
          className="relative flex h-full min-h-0 items-center justify-center ps-(--chat-lane-inset-start) pe-(--chat-lane-inset-end)"
          data-timeline-loading={hideEmptyPlaceholder ? "true" : undefined}
          style={{ paddingBottom: hideEmptyPlaceholder ? undefined : emptyPlaceholderInset }}
        >
          {footerStatus === null ? null : (
            <div className="chat-composer-lane pointer-events-none absolute inset-x-0 top-0">
              {listHeaderLeadingContent}
              {footerStatus}
            </div>
          )}
          {hideEmptyPlaceholder ? null : (
            <p className="text-sm text-muted-foreground">
              <T>Send a message to start the conversation.</T>
            </p>
          )}
        </div>
      </>
    );
  }

  return (
    <TooltipProvider>
      {activityAnnouncer}
      <MarkdownFindContext value={findActive}>
        <TimelineDisclosureCtx value={disclosureState}>
          <TimelineRowActivityCtx value={activityState}>
            <TooltipScrollDismissArea
              ref={attachTimelineViewportElement}
              className="relative h-full min-h-0"
              data-chat-presentation={chatVisualMode}
              data-presentation-motion={presentationMotion}
              data-reply-gutter={
                onReplyMessage !== undefined && chatVisualMode !== "better-t3" ? true : undefined
              }
              data-assistant-citation-viewport="true"
              // Scopes the find ::highlight rules in index.css to a timeline that is searching.
              data-thread-find-highlights={findActive ? "" : undefined}
            >
              {(onCiteAssistantText || onAskAssistantTextInSideChat || readFromHere) &&
              citationThreadRef ? (
                <AssistantSelectionToolbar
                  viewport={timelineViewportElement}
                  threadRef={citationThreadRef}
                  {...(onCiteAssistantText ? { onCite: onCiteAssistantText } : {})}
                  {...(onAskAssistantTextInSideChat
                    ? { onAskInSideChat: onAskAssistantTextInSideChat }
                    : {})}
                  {...(readFromHere ? { readFromHere } : {})}
                />
              ) : null}
              <LegendList<MessagesTimelineRow>
                ref={setTimelineList}
                data={rows}
                extraData={listExtraData}
                keyExtractor={keyExtractor}
                getItemType={getItemType}
                renderItem={renderItem}
                estimatedItemSize={90}
                initialScrollAtEnd={
                  !findActive && citationRequest === null && rememberedPosition?.atEnd !== false
                }
                // Legend needs a data refresh to mount new pins without a scroll event.
                dataVersion={`${readyCitationRequest?.key ?? listIdentityKey}:${alwaysRenderKeys.join(",")}`}
                {...(alwaysRender ? { alwaysRender } : {})}
                onLoad={handleListLoad}
                {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
                contentInsetEndAdjustment={anchoredEndSpace ? contentInsetEndAdjustment : 0}
                maintainScrollAtEnd={
                  citationPositioning ||
                  (restoringThreadPosition && rememberedPosition?.atEnd === false) ||
                  anchoredEndSpace ||
                  !liveFollowEnabled ||
                  fullscreenAppRowId !== null
                    ? false
                    : isWorking &&
                        !syncing &&
                        !prefersReducedMotion &&
                        settlingListIdentity === null
                      ? TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH
                      : TIMELINE_MAINTAIN_SCROLL_AT_END
                }
                // A restore owns the scroll position until it lands. Anchoring would
                // move it for the previous thread's header as the list swaps threads.
                maintainVisibleContentPosition={
                  findActive || citationPositioning || restoringThreadPosition
                    ? false
                    : maintainVisibleContentPosition
                }
                maintainScrollAtEndThreshold={1}
                onScroll={handleScroll}
                onItemSizeChanged={scheduleMinimapRefresh}
                onMetricsChange={handleListMetricsChange}
                // Keyboard scrolling only moves the focused element; F6 and clicks land here.
                tabIndex={-1}
                data-workspace-focus-default
                // LegendList defaults this to true and writes inline overflowX: "auto", overriding overflow-x-hidden.
                showsHorizontalScrollIndicator={false}
                className={cn(
                  "messages-timeline-scroll scrollbar-gutter-both h-full min-h-0 overflow-x-hidden overscroll-y-contain [overflow-anchor:none]",
                  topFadeEnabled && "topbar-scroll-fade",
                )}
                ListHeaderComponent={listHeader}
                ListFooterComponent={timelineListFooter}
              />
              <SmoothScrollbar
                scrollElement={timelineScrollElement}
                settling={
                  restoringThreadPosition || settlingListIdentity !== null || citationPositioning
                }
                onPress={navigateTimeline}
              />
              <TimelineMinimap
                items={minimapItems}
                hasPersistentGutter={minimapHasPersistentGutter}
                hitStrip={minimapHitStrip}
                currentIndex={minimapCurrentIndex}
                atEnd={minimapAtEnd}
                stripMap={minimapStripMap}
                onWheel={forwardMinimapWheel}
                onSelect={(item) => {
                  navigateTimeline();
                  void listRef.current?.scrollToIndex({
                    index: item.rowIndex,
                    animated: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
                    viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
                  });
                }}
              />
            </TooltipScrollDismissArea>
          </TimelineRowActivityCtx>
        </TimelineDisclosureCtx>
      </MarkdownFindContext>
    </TooltipProvider>
  );
});

function TimelineHistoryControl(props: MessagesTimelineHistoryControls) {
  const gt = useGT();
  const messages = useMessages();
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane flex flex-col gap-1.5 pb-2">
        {props.hasMoreHistory ? (
          <TimelineHistoryDivider
            disabled={props.loading}
            aria-label={gt`Load earlier turns`}
            onClick={() => props.onLoadEarlier()}
          >
            {props.loading ? gt`Loading earlier turns…` : gt`Load earlier turns`}
          </TimelineHistoryDivider>
        ) : null}
        {props.error !== null ? (
          <p role="status" className="wrap-anywhere text-center text-muted-foreground text-xs">
            {threadErrorText(props.error, messages)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function TimelineHistoryGap({
  loading = false,
  onLoad,
}: {
  loading?: boolean;
  onLoad: () => Promise<unknown>;
}) {
  const gt = useGT();
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane pb-4">
        <TimelineHistoryDivider
          dashed
          disabled={loading}
          onClick={() => {
            void onLoad();
          }}
        >
          {loading ? gt`Loading skipped turns…` : gt`Load skipped turns`}
        </TimelineHistoryDivider>
      </div>
    </div>
  );
}

function TimelineHistoryDivider({
  dashed = false,
  children,
  ...props
}: {
  readonly dashed?: boolean;
  readonly children: ReactNode;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly "aria-label"?: string;
}) {
  const rule = cn(
    "h-px flex-1",
    dashed ? "border-border/70 border-t border-dashed" : "bg-border/70",
  );
  return (
    <button
      type="button"
      {...props}
      className="flex w-full cursor-pointer items-center gap-3 py-1.5 text-muted-foreground text-xs hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
    >
      <span aria-hidden="true" className={rule} />
      <span className="shrink-0">{children}</span>
      <span aria-hidden="true" className={rule} />
    </button>
  );
}

function groupReplyTopics(topics: ReadonlyArray<TimelineReplyTopicSummary>) {
  const grouped = new Map<MessageId, TimelineReplyTopicSummary[]>();
  for (const topic of topics) {
    const siblings = grouped.get(topic.messageId);
    if (siblings) siblings.push(topic);
    else grouped.set(topic.messageId, [topic]);
  }
  return grouped;
}

function TimelineMessageOwner({
  state,
  replyThreadId,
  children,
}: {
  state: TimelineRowSharedState;
  replyThreadId: ThreadId | undefined;
  children: ReactNode;
}) {
  const rowState =
    replyThreadId === undefined
      ? state
      : ({
          ...state,
          threadRef: scopeThreadRef(state.activeThreadEnvironmentId, replyThreadId),
          inlineReply: true,
          retryAction: null,
          onEditMessage: undefined,
          editingMessage: null,
          onForkBoundary: undefined,
          onForkFromRun: undefined,
          onOpenTurnDiff: undefined,
          responseMetrics: null,
        } satisfies TimelineRowSharedState);
  return <TimelineRowCtx value={rowState}>{children}</TimelineRowCtx>;
}

function isMessageRow(row: MessagesTimelineRow) {
  return row.kind === "message" && row.message.role !== "system";
}

// LegendList recycles a row's container once it leaves the draw buffer, which
// moves a native selection's ends onto other rows. Pin the selected rows.
function useSelectedTimelineRowIds(viewport: HTMLElement | null) {
  const [rowIds, setRowIds] = useState<ReadonlyArray<string>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange to track which timeline rows a native selection covers
  useEffect(() => {
    if (!viewport) return;
    const update = () => {
      const selection = document.getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null;
      const next: string[] = [];
      if (range?.intersectsNode(viewport)) {
        for (const row of viewport.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
          const rowId = row.dataset.timelineRowId;
          if (rowId && range.intersectsNode(row)) next.push(rowId);
        }
      }
      setRowIds((current) =>
        current.length === next.length && current.every((id, i) => id === next[i]) ? current : next,
      );
    };
    document.addEventListener("selectionchange", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      setRowIds([]);
    };
  }, [viewport]);
  return rowIds;
}

// Rows between the selected ones are covered too, even if not mounted right now.
function timelineRowSpanIndices(
  rows: ReadonlyArray<MessagesTimelineRow>,
  rowIds: ReadonlyArray<string>,
): number[] {
  if (rowIds.length === 0) return [];
  const selected = new Set(rowIds);
  const first = rows.findIndex((row) => selected.has(row.id));
  const last = rows.findLastIndex((row) => selected.has(row.id));
  if (first < 0) return [];
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

function createTimelineKeyExtractor() {
  return (item: MessagesTimelineRow) => item.id;
}

// LegendList estimates unmeasured rows from their type's average. Long messages of equal length
// can differ in height by orders of magnitude, so each gets its own type to avoid nested-update loops.
function getItemType(item: MessagesTimelineRow) {
  if (item.kind !== "message") return item.kind;
  const lengthBucket = Math.max(0, Math.floor(Math.log2(item.message.text.length / 1000)));
  return lengthBucket < 2
    ? `message:${item.message.role}:${lengthBucket}`
    : `message:${item.message.id}`;
}

function betterT3RowSpacing(row: TimelineRow): string {
  if (row.kind === "message" && row.message.role === "user") return "pb-7 sm:pb-8";
  if (row.kind === "message" && row.message.role === "assistant") {
    return "pb-4";
  }
  if (row.kind === "assistant-meta" || row.kind === "proposed-plan") return "pb-6";
  return row.kind === "work" && row.isExpandedToolGroup ? "pb-1" : "pb-2.5";
}

function classicRowSpacing(row: TimelineRow): string {
  if (row.kind === "work-live" && row.expanded) return "pb-0";
  return (row.kind === "message" && row.message.role === "assistant" && !row.showAssistantMeta) ||
    row.kind === "work" ||
    row.kind === "work-toggle" ||
    row.kind === "activity-group"
    ? "pb-2"
    : "pb-4";
}

/** The group's most important status: failed, then warning, then running, then done. */
function workGroupTone(row: TimelineRow): ChatStatusTone | undefined {
  if (row.kind !== "work-live" && row.kind !== "work-toggle") return undefined;
  const entries = row.kind === "work-live" ? row.groupedEntries : (row.detailEntries ?? []);
  if (
    row.kind === "work-toggle" ? row.hasFailure : entries.some(workEntryDisplayIndicatesToolFailure)
  ) {
    return "error";
  }
  if (entries.some((entry) => entry.sourceActivityKind === "runtime.warning")) return "warning";
  return row.kind === "work-live" && row.active ? "info" : "success";
}

function worktreeSetupTone(row: Extract<TimelineRow, { kind: "worktree-setup" }>): ChatStatusTone {
  const { phase } = row.snapshot;
  return phase === "failed"
    ? "error"
    : phase === "cancelled"
      ? "warning"
      : phase === "done"
        ? "success"
        : "info";
}

const TimelineRowContent = memo(function TimelineRowContent({ row }: { row: TimelineRow }) {
  const ctx = use(TimelineRowCtx);
  const { chatVisualMode } = ctx;
  const better = chatVisualMode === "better-t3";
  const onReply =
    row.kind === "message" && timelineMessageCanReply(ctx, row.message)
      ? () => ctx.onReplyMessage?.(row.message)
      : undefined;
  const replyTopics =
    row.kind === "message" && row.inlineReplyThreadId === undefined
      ? ctx.replyTopicsByMessageId?.get(row.message.id)
      : undefined;
  const openReplyTopic = ctx.onOpenReplyTopic;
  const messageContent =
    row.kind !== "message" ? null : row.message.role === "user" ? (
      <UserMessageRow row={row} />
    ) : row.message.role === "assistant" ? (
      <AssistantTimelineRow row={row} />
    ) : null;

  const isExpandedToolGroup = row.kind === "work" && row.isExpandedToolGroup;
  const isSubagentGroup = row.kind === "event" && row.projectedItem.item.type === "subagent";
  const isWorkLogRow =
    row.kind === "work" ||
    row.kind === "work-live" ||
    row.kind === "work-toggle" ||
    row.kind === "thinking";
  const isExpandedToolGroupHeader =
    (row.kind === "work-toggle" || row.kind === "work-live" || row.kind === "thinking") &&
    row.expanded === true;
  const tone = better ? workGroupTone(row) : undefined;
  const groupHeader =
    row.kind === "work-live" || row.kind === "work-toggle" ? (
      <ChatStatusSurface enabled={better} tone={tone} quiet compact>
        {row.kind === "work-live" ? (
          <LiveWorkEntryTimelineRow row={row} statusDot={tone} />
        ) : (
          <WorkGroupToggleTimelineRow row={row} statusDot={tone} />
        )}
      </ChatStatusSurface>
    ) : null;
  const workRows = (
    <>
      {row.kind === "work" ? (
        <WorkGroupSection
          anchorKey={row.id}
          groupedEntries={row.groupedEntries}
          isExpandedToolGroup={row.isExpandedToolGroup}
          displayLabel={row.displayLabel}
        />
      ) : null}
      {row.kind === "work-live" || row.kind === "work-toggle" ? (
        better ? (
          <WorkGroupDisclosure row={row}>{groupHeader}</WorkGroupDisclosure>
        ) : (
          groupHeader
        )
      ) : null}
      {row.kind === "thinking" ? (
        <ChatStatusSurface enabled={better} compact>
          <ThinkingTimelineRow row={row} />
        </ChatStatusSurface>
      ) : null}
    </>
  );

  return (
    <div
      className={cn(
        better
          ? betterT3RowSpacing(row)
          : chatVisualMode === "classic"
            ? classicRowSpacing(row)
            : isWorkLogRow || isSubagentGroup
              ? undefined
              : row.kind === "turn-fold" || row.kind === "working"
                ? "pb-1.5"
                : row.kind === "message" && row.groupedWithNext
                  ? "pb-1"
                  : (row.kind === "message" &&
                        row.message.role === "assistant" &&
                        !row.showAssistantMeta) ||
                      row.kind === "worktree-setup" ||
                      row.kind === "event" ||
                      row.kind === "attempt-fold" ||
                      row.kind === "html-render" ||
                      row.kind === "sent-message" ||
                      row.kind === "mcp-app" ||
                      row.kind === "viewed-images"
                    ? "pb-2"
                    : "pb-4",
        (row.kind === "message" && row.message.role === "assistant") ||
          row.kind === "assistant-meta"
          ? "group/assistant"
          : null,
        tone && "better-chat-work-group",
      )}
      data-chat-tone={tone && quietChatTone(tone)}
      data-timeline-row-id={row.id}
      data-timeline-row-kind={row.kind}
      data-message-id={
        row.kind === "message" || row.kind === "assistant-meta" ? row.message.id : undefined
      }
      data-message-role={row.kind === "message" ? row.message.role : undefined}
    >
      {isWorkLogRow ? (
        !better && chatVisualMode !== "classic" ? (
          <WorkLogBlock
            continues={row.continuesWorkLog}
            layout={
              isExpandedToolGroup
                ? "group-content"
                : isExpandedToolGroupHeader
                  ? "group-header"
                  : "standalone"
            }
          >
            {workRows}
          </WorkLogBlock>
        ) : (
          workRows
        )
      ) : null}
      {row.kind === "activity-group" ? <TimelineReasoningGroup row={row} /> : null}
      {row.kind === "turn-fold" ? <TurnFoldTimelineRow key={row.id} row={row} /> : null}
      {row.kind === "attempt-fold" ? <AttemptFoldTimelineRow row={row} /> : null}
      {row.kind === "context-compaction" ? (
        <ChatStatusSurface enabled={better} tone={row.failed ? "error" : "info"} compact>
          <ContextCompactionTimelineRow row={row} />
        </ChatStatusSurface>
      ) : null}
      {row.kind === "message" && row.message.role === "user" ? (
        <UserMessageDividers row={row} />
      ) : null}
      {row.kind === "message" ? (
        onReply && row.message.role !== "system" ? (
          <MessageReplyGesture role={row.message.role} onReply={onReply} showAction={!better}>
            {messageContent}
          </MessageReplyGesture>
        ) : (
          messageContent
        )
      ) : null}
      {openReplyTopic
        ? replyTopics?.map((topic) => (
            <ReplyTopicChip
              key={topic.threadId}
              topic={topic}
              align={row.kind === "message" && row.message.role === "user" ? "end" : "start"}
              onOpen={openReplyTopic}
            />
          ))
        : null}
      {row.kind === "assistant-meta" ? <AssistantMetaTimelineRow row={row} /> : null}
      {row.kind === "proposed-plan" ? <ProposedPlanTimelineRow row={row} /> : null}
      {row.kind === "html-render" ? <HtmlRenderTimelineRow row={row} /> : null}
      {row.kind === "sent-message" ? <SentMessageTimelineRow row={row} /> : null}
      {row.kind === "viewed-images" ? <ViewedImagesTimelineRow row={row} /> : null}
      {row.kind === "mcp-app" ? <McpAppTimelineRow row={row} /> : null}
      {row.kind === "working" ? (
        <ChatStatusSurface enabled={better} tone="info" compact>
          <WorkingTimelineRow row={row} />
        </ChatStatusSurface>
      ) : null}
      {row.kind === "worktree-setup" ? (
        <ChatStatusSurface enabled={better} tone={worktreeSetupTone(row)}>
          <WorktreeSetupTimelineRow row={row} />
        </ChatStatusSurface>
      ) : null}
      {row.kind === "event" ? <V2EventTimelineRow row={row} /> : null}
      {ctx.forkDividerAfterRowId === row.id ? <ForkStartDivider /> : null}
    </div>
  );
});

function ForkStartDivider() {
  const translate = useInterfaceTranslator().message;
  return (
    <div data-fork-start-divider="true">
      <TimelineSystemDivider label={translate("chat.timeline.forkStartsHere")} icon={GitForkIcon} />
    </div>
  );
}

function ReplyTopicChip({
  topic,
  align,
  onOpen,
}: {
  topic: TimelineReplyTopicSummary;
  align: "start" | "end";
  onOpen: (threadId: ThreadId) => void;
}) {
  const ctx = use(TimelineRowCtx);
  const translate = useInterfaceTranslator().message;
  const environmentId = ctx.activeThreadEnvironmentId;
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const retryTurn = useAtomCommand(threadEnvironment.retryTurn, { reportFailure: false });
  const retryPermitted = useAtomValue(threadEnvironment.retryTurn.permissionAtom(environmentId));
  const retrySupported =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.threadRetry === true;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (command: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await command();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : translate("chat.reply.actionFailed"));
    }
    setBusy(false);
  };
  const { status, retry } = topic;
  const title = topic.title ?? translate("chat.reply.topic");
  const label = status === null ? title : `${title} · ${translate(`chat.reply.status.${status}`)}`;
  const active = status === "pending" || status === "running" || status === "waiting";
  const alert = error ?? topic.statusMessage;
  return (
    <div
      className={cn(
        "flex flex-col gap-1 pt-1",
        align === "end" ? "items-end pe-1" : "items-start ps-1",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="ghost-muted"
          data-reply-topic-thread-id={topic.threadId}
          aria-label={`${label}. ${translate("chat.reply.openSideChat")}`}
          onClick={() => onOpen(topic.threadId)}
        >
          <MessagesSquareIcon />
          <span className="max-w-[min(22rem,65vw)] truncate">{label}</span>
          <ChevronRightIcon />
        </Button>
        {active ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!ctx.canOperateThread || busy}
            onClick={() =>
              void run(() => interruptTurn({ environmentId, input: { threadId: topic.threadId } }))
            }
          >
            <SquareIcon />
            {translate("chat.reply.stop")}
          </Button>
        ) : null}
        {retry !== null && retrySupported ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!retryPermitted || busy}
            onClick={() =>
              void run(() =>
                retryTurn({
                  environmentId,
                  input: {
                    type: "message.retry",
                    commandId: CommandId.make(randomUUID()),
                    threadId: topic.threadId,
                    messageId: retry.messageId,
                    runId: retry.runId,
                  },
                }),
              )
            }
          >
            <RotateCcwIcon />
            {translate("chat.reply.retry")}
          </Button>
        ) : null}
      </div>
      {alert ? (
        <p role="alert" className="text-xs text-destructive">
          {alert}
        </p>
      ) : null}
    </div>
  );
}

function WorktreeSetupTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "worktree-setup" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const terminalId = row.snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  return (
    <WorktreeSetupCard
      snapshot={row.snapshot}
      embedded={row.embedded}
      onCancel={row.embedded ? null : ctx.onCancelWorktreeSetup}
      onWorkLocally={
        !row.embedded && row.snapshot.phase === "running" ? ctx.onWorktreeSetupWorkLocally : null
      }
      onOpenTerminal={onOpenTerminal}
    />
  );
}

function ContextCompactionTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "context-compaction" }>;
}) {
  const gt = useGT();
  const label =
    row.title && row.compacted
      ? row.tokenCounts
        ? gt`${{ title: row.title }} ${{ before: row.tokenCounts.before }} → ${{ after: row.tokenCounts.after }} tokens`
        : row.title
      : row.label;
  const content = (
    <span className="flex min-w-0 items-center gap-1.5">
      {row.failed ? (
        <CircleAlertIcon aria-hidden="true" className="size-3 shrink-0" />
      ) : (
        <Minimize2Icon aria-hidden="true" className="size-3" />
      )}
      {row.tokenCounts ? (
        <>
          {row.title ? (
            <T>
              <Var>{row.title}</Var> <Var>{row.tokenCounts.before}</Var>
              <ArrowRightIcon aria-hidden="true" className="size-3" />
              <Var>{row.tokenCounts.after}</Var> tokens
            </T>
          ) : (
            <T>
              Context compacted <Var>{row.tokenCounts.before}</Var>
              <ArrowRightIcon aria-hidden="true" className="size-3" />
              <Var>{row.tokenCounts.after}</Var> tokens
            </T>
          )}
        </>
      ) : row.failure ? (
        <span className="shrink-0 whitespace-nowrap">{label}</span>
      ) : (
        label
      )}
      {row.failure ? (
        // oxlint-disable-next-line t3code/no-untranslated-copy -- separator before server-authored failure text
        <span className="min-w-0 opacity-80">&middot; {row.failure}</span>
      ) : null}
    </span>
  );
  return (
    <div
      role="separator"
      aria-label={row.failure ? `${label}: ${row.failure}` : label}
      className={cn(
        "mx-auto flex w-full max-w-(--chat-content-max-width) items-center gap-3 py-1 text-xs",
        row.failed ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <span className={cn("h-px flex-1", row.failed ? "bg-destructive/30" : "bg-border/70")} />
      <span
        ref={row.active ? observeVisibleAnimation : undefined}
        className="relative min-w-0 overflow-hidden"
      >
        {content}
        {row.active ? <ActivityShimmerOverlay>{content}</ActivityShimmerOverlay> : null}
      </span>
      <span className={cn("h-px flex-1", row.failed ? "bg-destructive/30" : "bg-border/70")} />
    </div>
  );
}

function useDeferredWorkLoading(
  row: { expanded: boolean; deferredWorkItemIds?: ReadonlyArray<string> },
  onToggle: () => void,
) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const ref = parseScopedThreadKey(ctx.routeThreadKey);
  const environmentId = ref?.environmentId;
  const threadId = ref?.threadId;
  const anchorsKey = row.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey || environmentId === undefined || threadId === undefined) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (row.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [row.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey && failed ? gt`Couldn't load work. Click to retry.` : null;
  const loading = ref !== null && row.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error && row.expanded) load();
    else onToggle();
  };

  return { loading, error, toggle };
}

function WorkHistorySkeleton() {
  const gt = useGT();
  return (
    <div role="status" aria-label={gt`Loading work history`} className="space-y-2 px-1 pb-1 pt-3">
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex items-center gap-2" aria-hidden="true">
          <Skeleton className="size-3 shrink-0" />
          <Skeleton
            shape="pill"
            className={index === 0 ? "h-2.5 w-2/5" : index === 1 ? "h-2.5 w-3/5" : "h-2.5 w-1/3"}
          />
        </div>
      ))}
    </div>
  );
}

function TurnFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "turn-fold" }> }) {
  const ctx = use(TimelineRowCtx);
  const better = ctx.chatVisualMode === "better-t3";
  const { loading, error, toggle } = useDeferredWorkLoading(row, () =>
    ctx.onToggleTurnFold(row.runId),
  );
  const timestamp = (
    <TimelineRowTimestamp
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      className={better ? "better-chat-turn-timestamp" : "ms-auto"}
      pill={better}
    />
  );

  return (
    <div
      className={
        better ? undefined : "group/timeline-row border-b border-border/60 pb-2 pe-0.5 pt-1"
      }
    >
      {/* Better T3 centers the fold as a pill between two fading rules. */}
      <div
        className={cn(
          "relative flex items-center gap-1",
          better && "better-chat-turn-divider group/timeline-row",
        )}
      >
        <button
          type="button"
          aria-expanded={row.expanded}
          data-scroll-anchor-ignore
          onClick={toggle}
          aria-busy={loading}
          className={cn(
            "flex cursor-pointer select-none items-center gap-1 rounded-md px-1 text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            ctx.chatVisualMode === "classic" ? "text-xs" : "text-sm leading-relaxed",
          )}
        >
          <span className={better ? "min-w-0 truncate" : undefined}>
            {row.label}
            {error ? ` · ${error}` : ""}
          </span>
          <ChevronRightIcon
            className={cn("size-3.5", row.expanded && "rotate-90", DISCLOSURE_CHEVRON_MOTION_CLASS)}
          />
        </button>
        {better ? null : timestamp}
      </div>
      {loading ? <WorkHistorySkeleton /> : null}
    </div>
  );
}

function AttemptFoldTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "attempt-fold" }> }) {
  const ctx = use(TimelineRowCtx);
  const { loading, error, toggle } = useDeferredWorkLoading(row, () =>
    ctx.onToggleAttemptFold(row.attemptId),
  );

  return (
    <div>
      <button
        type="button"
        aria-expanded={row.expanded}
        data-scroll-anchor-ignore
        data-superseded-attempt-id={row.attemptId}
        onClick={toggle}
        aria-busy={loading}
        className="flex w-full cursor-pointer select-none items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2 text-left transition-colors hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-inset focus-visible:ring-ring/70"
      >
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground",
            row.expanded && "rotate-90",
            DISCLOSURE_CHEVRON_MOTION_CLASS,
          )}
        />
        <span className="text-xs font-medium text-foreground/80">
          {row.label}
          {error ? ` · ${error}` : ""}
        </span>
        <span className="text-2xs text-muted-foreground">
          <T>Cut off by a steer</T>
        </span>
      </button>
      {loading ? <WorkHistorySkeleton /> : null}
    </div>
  );
}
