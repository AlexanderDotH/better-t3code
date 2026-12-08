import {
  ChatBubbleSurface,
  ChatStatusBubble,
  CHAT_STATUS_COMPACT_VERTICAL_SPACE,
} from "./ChatBubble";
import { ThreadThinkingIndicator } from "./ThreadThinkingIndicator";
import { ThreadReasoningDialog } from "./ThreadReasoningDialog";
import type { ReasoningDisplayMode } from "@t3tools/client-runtime/chat-presentation";
import { ThreadReasoningDetails, ThreadReasoningHeader } from "./ThreadReasoningDisclosure";
import {
  createThreadReasoningCache,
  presentThreadReasoning,
  resolveMobileReasoningDisplayMode,
  workingReasoningGroups,
  workingReasoningForGroup,
} from "../../lib/threadReasoning";
import { ChatPresentationMotion, ChatPresentationMotionContext } from "./ChatPresentationMotion";
import { useNativeChatPresentationMotion } from "./use-chat-presentation-motion";
import { ChangedFilesSummary } from "./ChangedFilesSummary";
import { changedFileMotionId, COLLAPSED_CHANGED_FILE_COUNT } from "./changed-files-summary";
import { ThreadForkButton } from "./ThreadForkButton";
import { useThreadForkAction, type ThreadForkAction } from "./use-thread-fork-action";
import { useThreadRetryAction, type ThreadRetryAction } from "./use-thread-retry-action";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { MessageImageCard } from "./MessageImageCard";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import {
  selectV2ResponseMetrics,
  type ResponseMetrics,
} from "@t3tools/client-runtime/response-metrics";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useMobileGitWorkbenchAvailability } from "../../state/use-git-workbench-availability";
import { mobileGitWorkbenchCanActivate } from "../../state/git-workbench-availability";
import { ResponseMetricsDetails } from "./ResponseMetricsDetails";
import { VisualizationMarkdownText } from "../visualizations/VisualizationMarkdownText";
import { ThreadMessageReplyAction, ThreadMessageReplyGesture } from "./MessageReplyAction";
import { MessageReplyPreview } from "./MessageReplyPreview";
import { mergeReplyFeed } from "./inline-reply-feed";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { ThreadMarkdownVideo, ThreadMediaVisibleContext } from "./ThreadMarkdownVideo";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import {
  enrichedContextLinkCustomization,
  enrichedThreadLinkCustomization,
  withChipIcon,
} from "../../native/useEnrichedLinkVariants";
import {
  enrichedSkillDisplayName,
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../lib/enrichedLinkPresentation";
import { ThreadContextDivider } from "./thread-context-divider";
import {
  ThreadHandoffDivider,
  ThreadHandoffRow,
  ThreadModelSwitchDivider,
} from "./thread-handoff-row";
import { GuestBubbleTint, GuestMessageName } from "./guestMessageStyle";
import { ThreadGuestPendingMessage, useThreadGuestShare } from "./ThreadGuestShareBar";
import { LinkRequestCard } from "./LinkRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import {
  WorktreeWorkingHeader,
  WorktreeSetupCard,
  type WorktreeSetupCardProps,
} from "./worktree-setup-card";
import * as Haptics from "expo-haptics";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { useViewabilityAmount, type LegendListRef } from "@legendapp/list/react-native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import {
  IDLE_COMPACTING_LABELS,
  resolveUserMessageFileCards,
  resolveUserMessagePresentation,
} from "@t3tools/client-runtime/user-message";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import type { WorkflowOpening } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  AuthFilesystemReadScope,
  idleCompactionOf,
  type OrchestrationMessageContext,
  ThreadId,
  type ChatAttachment,
  type ChatFileAttachment,
  type ChatImageAttachment,
  type EnvironmentId,
  type MessageId,
  type MessageReplyReference,
  type OrchestrationV2MessageReply,
  type OrchestrationV2ProjectedTurnItem,
  type RunId,
  type ScheduledTaskId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  assistantCitationLabel,
  parseAssistantCitationHref,
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";
import type { AssistantCitation } from "@t3tools/contracts";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { PROMPT_LINK_MAX_PROMPT_LENGTH } from "@t3tools/shared/promptLinks";
import {
  parseComposerContextHref,
  collectComposerContextReferences,
  replaceComposerContextReferences,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import { ComposerContextSheet } from "../../components/ComposerContextSheet";
import { writeComposerContextClipboard } from "../../lib/composerContextClipboard";
import {
  codexArtifactTemplatePresentationLabel,
  type CodexArtifactTemplate,
} from "@t3tools/shared/codexArtifactTemplates";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  executeAtomQuery,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  classifyMarkdownImageSource,
  markdownImageSourceFragment,
} from "@t3tools/client-runtime/markdown-images";
import { resolveViewedImageAsset } from "@t3tools/client-runtime/work-log/presentation";
import {
  renderCodexInlineDirectivesAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "@t3tools/shared/codexMarkdownDirectives";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "@t3tools/shared/chatList";
import { imageMimeType } from "@t3tools/shared/image";
import { videoMimeType } from "@t3tools/shared/video";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type ComponentPropsWithRef,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  Image,
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  type ColorValue,
  useWindowDimensions,
  View,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useResolveClassNames } from "uniwind";
import { useFilePreviewGallery, FilePreviewGallery } from "../../components/FilePreviewGallery";
import { assetImageSource } from "../../lib/assetImageSource";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { isFileBackedComposerAttachment } from "../../lib/composerImages";
import { useLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import { messageImageGallery } from "./messageImageGallery";
import { MARKDOWN_IMAGE_MAX_WIDTH, resolveMarkdownImageDisplaySize } from "./markdownImageSize";
import { FilePreviewModal, type FilePreviewSource } from "../../components/FilePreviewModal";
import { inlineFilePreviewKind, isPdfFile } from "../../lib/filePreview";
import { ThreadInlineFilePreview } from "./ThreadInlineFilePreview";
import { flattenThemeColor } from "../../lib/mobileTheme";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, FadeInDown, type SharedValue } from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { IOS_NAV_BAR_HEIGHT } from "../../lib/layoutMetrics";
import { FONT_FAMILIES } from "../../lib/fontFamilies";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { splitMarkdownDetails } from "../../lib/markdownDetails";
import { hasWideMarkdownBlock } from "../../lib/wideMarkdownBlocks";
import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type MarkdownImageSourceResolver,
  type MarkdownLinkCustomization,
  type NativeMarkdownTextStyle,
  type SelectableMarkdownSkill,
} from "../../native/SelectableMarkdownText";

import { AppText as Text } from "../../components/ui/AppText";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/VideoPreviewModal";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { attachmentVideoPreviewSource } from "../../lib/videoPreviewSource";
import { CopyTextButton } from "./CopyTextButton";
import { getReviewSectionIdForCheckpoint } from "../review/reviewModel";
import { setReviewSelectedSectionId } from "../review/reviewState";
import { Menu } from "../../components/ui/Menu";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { copyPromptLink } from "../prompt-links/prompt-link-actions";
import { parseReviewCommentMessageSegments } from "../review/reviewCommentSelection";
import {
  ReviewCommentCard,
  useReviewCommentColors,
  type ReviewCommentColors,
} from "../review/ReviewCommentCard";
import { cn } from "../../lib/cn";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadFeedInitialContentInset,
  deriveThreadWorkLogSizing,
  type LayoutVariant,
} from "../../lib/layout";
import { uuidv4 } from "../../lib/uuid";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import {
  createThreadFeedCache,
  threadFeedCompactionLabels,
  failedFeedRunIds,
  deriveThreadFeedPresentation,
  threadFeedRunIsUnsettled,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  isLinkRequestActivityGroup,
  isSecretRequestActivityGroup,
  type ThreadFeedEntry,
  type ThreadFeedActivity,
  type ThreadFeedLatestRun,
  messageFoldRunId,
} from "../../lib/threadActivity";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import {
  resolveThreadFeedLiveFollow,
  resolveThreadFeedReflowAnchor,
  resolveThreadFeedReflowOffset,
  resolveThreadFeedReflowScroll,
  type ThreadFeedLiveFollowEvent,
  type ThreadFeedReflowAnchor,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-live-follow";
import {
  collapsedWorkLogHeight,
  ThreadDisclosureChevron,
  THREAD_DISCLOSURE_TRANSITION_MS,
  ThreadWorkGroupToggle,
  ThreadThinkingRow,
  ThreadWorkLog,
  WORK_GROUP_TOGGLE_HEIGHT,
} from "./thread-work-log";
import {
  appendGuestPendingMessages,
  appendPendingThreadMessages,
  createThreadFeedGrouping,
  isCompactionCommandFeedEntry,
  type GroupedThreadFeedRow,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { resolveThreadFeedFixedItemSize } from "./thread-feed-item-size";
import { htmlRenderFrameHeight } from "@t3tools/shared/htmlRender";
import { htmlRenderRowHeight, ThreadHtmlRender } from "./HtmlRenderWebView";
import { ThreadMcpApp } from "./McpAppWebView";
import { assetEnvironment, useAssetUrl, useRefreshAssetUrl } from "../../state/assets";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { readEnvironmentScope, usePreparedConnection } from "../../state/session";
import { projectEnvironment } from "../../state/projects";
import {
  needsWorkspaceBasenameLookup,
  pickWorkspaceBasenameMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import {
  resolveThreadLink,
  useLiveThreadLinkLabels,
  useQuietThreadShell,
  useThreadChipIcons,
} from "../../state/entities";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { composerDocumentAttachmentRecord } from "../../lib/composerContext";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { ThreadWorkflowOpening, useWorkflowOpening } from "./thread-workflow-opening";
import { useAtomCommand } from "../../state/use-atom-command";
import { useV2ItemSupport } from "../../state/v2-item-support";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { waitForThreadShellReady } from "./threadForkNavigation";
import { resolveUserMessageIntentBadge } from "./userMessageIntentBadge";
import { fileChipClipboardPath, fileChipMenu, resolveFileChipTarget } from "./fileChipMenu";
import { useFileChipShare } from "./useFileChipShare";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "./ThreadMarkdownImage";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceDetail } from "../workspace/useSelectWorkspaceDetail";
import { currentInterfaceTranslator } from "../../localization/currentInterfaceTranslator";
import { InlineMessageEditor } from "./InlineMessageEditor";
import { TimelineMessageMenu } from "./TimelineMessageMenu";
import {
  useTimelineMessageActions,
  type TimelineMessageActions,
} from "./use-timeline-message-actions";
import { extractVoiceFileContext } from "@t3tools/shared/voiceFileContext";
import { ThreadFindBar, ThreadFindText } from "./ThreadFindBar";
import {
  createThreadFindIndex,
  nextFindMatchIndex,
  reconcileFindMatchIndex,
  type ThreadFindMatch,
} from "../../lib/threadFind";
import { timelineControlAtom } from "./timeline-controls";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { buildAssistantQuote } from "../../lib/assistantQuote";
import { AssistantQuoteComment } from "./AssistantQuoteComment";
import { requestThreadMessageJump } from "./threadMessageJump";
import { stagePendingTerminalLaunch } from "../terminal/terminalLaunchContext";
import { terminalEnvironment } from "../../state/terminal";
import { MessageReplyTopicStatus, useTimelineReplyTopics } from "./ThreadReplyTopicStatus";
import type { ReplyTopicSummary } from "../../lib/replyTopicStatus";
import { TimelinePullRequestCards, useTimelinePullRequestLinks } from "./TimelinePullRequestCards";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../../persistence/mobile-preferences";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { formatTimelineTimestamp } from "../../lib/timelineTimestamp";
import { TimelineJumpList } from "./TimelineJumpList";
import type { ThreadFeedHistoryControls } from "./threadFeedHistory";
import type { TimestampFormat } from "@t3tools/contracts";
import type { TimelineToolDiffTarget } from "./use-timeline-review-sections";
import {
  captureComposerDraftInsertion,
  insertComposerDraftText,
} from "../../state/use-composer-drafts";
import type { SelectableMarkdownTextProps } from "../../native/SelectableMarkdownText.types";

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  // iOS blockquotes and selectable text measure separately; definite bubble width matches UIKit's drawing width.
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

const TURN_FOLD_HEIGHT = 42;
const FEED_PADDING_TOP = 12;
const THREAD_FIND_MATCH_TOP_GAP = 96;
// Rows re-measure within a commit or two of a width change. LegendList also defers imperative
// scrolls for 100ms after it compensates a size change, and a deferred restore could land
// under a drag that starts meanwhile.
const FEED_REFLOW_SETTLE_MS = 200;
// A fold resizes the feed in steps about 200ms apart. Holding the place taken at the first step
// across all of them keeps a passing moment off the end from re-anchoring the rest to a row.
const FEED_REFLOW_HOLD_MS = 600;
const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
// A bubble's text needs more room than a plain row's, or it touches the rounded corners.
const BETTER_CHAT_BUBBLE_HORIZONTAL_PADDING = 14;
// Better T3 rows between messages (tools, thoughts, folds) get room of their own, like chat bubbles.
const BETTER_CHAT_STATUS_ROW_GAP = 8;
const THREAD_FEED_DISCLOSURE_ENTER_TRANSITION = FadeIn.delay(
  THREAD_DISCLOSURE_TRANSITION_MS,
).duration(140);

// Virtualization remounts old rows; only newly created content should replay an entrance.
const FRESH_ENTRY_WINDOW_MS = 3_000;
function isFreshTimestamp(input: string): boolean {
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ENTRY_WINDOW_MS;
}

export interface ThreadFeedHandle {
  /** A send re-arms following the end, whatever the reader had scrolled to. */
  readonly resetEndFollow: () => void;
}

export interface ThreadFeedProps {
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly setupWorkingStartedAt?: string | null;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly onEditPendingMessage: ((message: QueuedThreadMessage) => void) | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while the thread's creation is queued: reading detail then caches a not-found as deleted. */
  readonly detailRef: ScopedThreadRef | null;
  readonly threadTitle: string;
  readonly workspaceRoot?: string | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly inlineReplyFeed?: ReadonlyArray<ThreadFeedEntry> | undefined;
  readonly currentReply?: OrchestrationV2MessageReply | undefined;
  readonly onOpenReplySource?: (
    reference: MessageReplyReference,
    messageThreadId: ThreadId,
  ) => void;
  readonly pendingHandoff?: HandoffEndpoints | null;
  readonly contentPresentation: ThreadContentPresentation;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: MessageId | null;
  /** A message to scroll to once it is in the feed; see `onJumpedToMessage`. */
  readonly jumpToEntryId?: string | null;
  readonly onJumpedToMessage?: () => void;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly contentTopInset?: number;
  readonly contentBottomInset?: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onEndFollowEnabledChange?: (enabled: boolean) => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
}

async function waitForThreadShell(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): Promise<boolean> {
  const atom = environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, threadId));
  return waitForThreadShellReady({
    read: () => appAtomRegistry.get(atom) !== null,
  });
}

const USER_MESSAGE_COPY_MENU_ACTIONS = [
  {
    id: "copy-prompt-link",
    get title() {
      return currentInterfaceTranslator().message("mobile.ui.copyPromptLink");
    },
    image: "link",
  },
];

function UserMessageCopyButton(props: {
  readonly text: string;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
}) {
  const translator = useMobileInterfaceTranslator();
  const button = (
    <CopyTextButton
      accessibilityLabel={translator.message("mobile.thread.copyMessage")}
      text={props.text}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = replaceComposerContextReferences(props.text, (reference) => reference.label);
  if (linkText.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return button;
  return (
    <Menu
      actions={USER_MESSAGE_COPY_MENU_ACTIONS}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") void copyPromptLink(linkText);
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

function AssistantForkButton(props: {
  readonly environmentId: EnvironmentId;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
}) {
  const translator = useMobileInterfaceTranslator();
  const support = useV2ItemSupport({
    environmentId: props.environmentId,
    sourceThreadId: props.projectedItem.sourceThreadId,
    sourceItemId: props.projectedItem.sourceItemId,
  });
  const forkFromRun = useAtomCommand(threadEnvironment.forkFromRun, "fork from response");
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const canFork = canForkProjectedAssistantItem({
    projectedItem: props.projectedItem,
    capabilities: support.providerSession?.capabilities,
  });
  const runId = props.projectedItem.item.runId;

  if (!canFork || runId === null) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={translator.message("mobile.ui.forkFromThisResponse")}
      disabled={busy}
      onPress={() => {
        const targetThreadId = ThreadId.make(uuidv4());
        setBusy(true);
        void Haptics.selectionAsync();
        void forkFromRun({
          environmentId: props.environmentId,
          input: {
            sourceThreadId: props.projectedItem.sourceThreadId,
            targetThreadId,
            runId,
            title: `${props.sourceTitle} fork`,
            creationSource: "mobile",
          },
        })
          .then(async (result) => {
            if (result._tag !== "Success") return;
            const targetThreadReady = await waitForThreadShell(props.environmentId, targetThreadId);
            if (!targetThreadReady) {
              Dialog.alert(
                translator.message("mobile.thread.forkCreated"),
                translator.message("mobile.thread.forkNotSynced"),
              );
              return;
            }
            selectDetail({
              name: "Thread",
              params: { environmentId: props.environmentId, threadId: targetThreadId },
            });
          })
          .finally(() => setBusy(false));
      }}
      className="h-7 w-7 items-center justify-center disabled:opacity-40"
      style={
        Platform.OS === "android"
          ? { width: props.buttonSize, height: props.buttonSize }
          : undefined
      }
    >
      {busy ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView
          name="arrow.triangle.branch"
          size={props.iconSize}
          tintColor={props.iconColor}
          type="monochrome"
        />
      )}
    </Pressable>
  );
}

function MessageImage(props: {
  readonly source: ComponentPropsWithRef<typeof ExpoImage>["source"];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly onLoad?: () => void;
  readonly onError?: () => void;
}) {
  const imageStyle = useResolveClassNames(props.className);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const displaySize =
    props.maxWidth !== undefined && size !== null
      ? resolveMarkdownImageDisplaySize({
          sourceWidth: size.width,
          sourceHeight: size.height,
          availableWidth: props.maxWidth,
        })
      : null;
  return (
    <ExpoImage
      source={props.source}
      cachePolicy="memory-disk"
      style={[
        imageStyle,
        props.maxWidth !== undefined
          ? (displaySize ?? {
              width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH),
              aspectRatio: 1.3,
            })
          : props.height !== undefined
            ? { height: props.height }
            : undefined,
      ]}
      contentFit={props.maxWidth === undefined ? "cover" : "contain"}
      onLoad={(event) => {
        if (props.maxWidth !== undefined) setSize(event.source);
        props.onLoad?.();
      }}
      onError={props.onError}
    />
  );
}

function MessageAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const withGallery = useFilePreviewGallery();
  const sourceIdentifier = useId();
  const resource = {
    _tag: "attachment" as const,
    attachmentId: props.attachmentId,
    fileName: props.name,
    mimeType: props.mimeType,
  };
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedImage = useRef(false);

  if (uri === null) {
    return (
      <View
        className={`${props.className} items-center justify-center`}
        style={
          props.maxWidth !== undefined
            ? { width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH), aspectRatio: 1.3 }
            : props.height !== undefined
              ? { height: props.height }
              : undefined
        }
      >
        <AppActivityIndicator />
      </View>
    );
  }

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`Open ${props.name}`}
        onPress={() =>
          props.onPressPreview(
            withGallery({
              kind: "image",
              environmentId: props.environmentId,
              resource,
              name: props.name,
              sourceIdentifier,
              actionsSource: {
                name: props.name,
                mimeType: props.mimeType,
                environmentId: props.environmentId,
                resource,
              },
            }),
          )
        }
      >
        <MessageImage
          source={assetImageSource(props.environmentId, resource, uri)}
          className={props.className}
          maxWidth={props.maxWidth}
          height={props.height}
          onLoad={() => {
            retriedImage.current = false;
          }}
          onError={() => {
            if (retriedImage.current) return;
            retriedImage.current = true;
            void refreshAssetUrl();
          }}
        />
      </Pressable>
    </PresentationSource>
  );
}

function isImageAttachment(attachment: ChatAttachment): attachment is ChatImageAttachment {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function isFileAttachment(attachment: ChatAttachment): attachment is ChatFileAttachment {
  return attachment.type === "file";
}

function isMediaAttachment(attachment: ChatAttachment): boolean {
  return (
    isImageAttachment(attachment) ||
    (isFileAttachment(attachment) && videoMimeType(attachment) !== null)
  );
}

function MessageAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly standaloneMedia?: boolean;
  readonly standaloneFile?: boolean;
  readonly available?: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  const sourceIdentifier = useId();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const preparedConnection = usePreparedConnection(props.environmentId);
  const { attachment } = props;
  const videoType = videoMimeType(attachment);
  const isPdf = isPdfFile(attachment);
  const fileTypeLabel = isPdf
    ? "PDF"
    : (attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ?? "File");
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes);
  const httpBaseUrl = Option.isSome(preparedConnection)
    ? preparedConnection.value.httpBaseUrl
    : null;
  const openingRef = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setOpening(false);
      return () => {
        openingRef.current?.abort();
        openingRef.current = null;
      };
      // oxlint-disable-next-line react/memo-dependencies -- Changing the attachment or connection cancels the previous file open even while this screen stays focused.
    }, [props.environmentId, attachment.id, httpBaseUrl]),
  );

  const shareFile = (sourceIdentifier?: string) => {
    if (props.available === false || httpBaseUrl === null || openingRef.current) return;
    const controller = new AbortController();
    openingRef.current = controller;
    setOpening(true);
    const finish = (message: string | null) => {
      if (message !== null && !controller.signal.aborted) {
        Dialog.alert(translator.message("mobile.ui.couldNotOpenAttachment"), message);
      }
      if (openingRef.current === controller) {
        openingRef.current = null;
        setOpening(false);
      }
    };
    void (async () => {
      const result = await createAssetUrl({
        environmentId: props.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
          },
        },
      });
      if (controller.signal.aborted) return finish(null);
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        return finish(error instanceof Error ? error.message : "The attachment is unavailable.");
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) return finish("The attachment could not be opened.");
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment,
          signal: controller.signal,
          sourceIdentifier,
        }),
      );
      if (shared._tag === "Failure") {
        const error = squashAtomCommandFailure(shared);
        return finish(error instanceof Error ? error.message : "The attachment is unavailable.");
      }
      finish(null);
    })();
  };

  const openAttachment = () =>
    isPdf
      ? props.onPressPreview({
          kind: "pdf",
          name: attachment.name,
          environmentId: props.environmentId,
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: "application/pdf",
          },
          sourceIdentifier,
        })
      : navigation.navigate("ThreadAttachment", {
          environmentId: String(props.environmentId),
          ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
          attachmentId: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: String(attachment.sizeBytes),
        });
  const inlineKind = inlineFilePreviewKind(attachment);
  if (inlineKind) {
    return (
      <PresentationSource identifier={sourceIdentifier}>
        <ThreadInlineFilePreview
          key={attachment.id}
          source={{
            kind: "document",
            name: attachment.name,
            mimeType: attachment.mimeType,
            environmentId: props.environmentId,
            resource: {
              _tag: "attachment",
              attachmentId: attachment.id,
              fileName: attachment.name,
              mimeType: attachment.mimeType,
              disposition: "inline",
            },
          }}
          sizeBytes={attachment.sizeBytes}
          onOpen={openAttachment}
          onPlaybackStart={props.onPlaybackStart}
          onLongPress={() => shareFile(sourceIdentifier)}
        />
      </PresentationSource>
    );
  }

  if (videoType !== null) {
    return (
      <View
        className={props.standaloneMedia ? undefined : "my-1"}
        style={{ width: props.standaloneMedia ? 320 : 224, maxWidth: "100%" }}
      >
        <ThreadMarkdownVideo
          source={attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier)}
          onPlaybackStart={props.onPlaybackStart}
          borderRadius={props.standaloneMedia ? 20 : undefined}
        />
      </View>
    );
  }

  const disabled = props.available === false || opening || httpBaseUrl === null;
  return (
    <PresentationSource
      identifier={sourceIdentifier}
      className="my-1"
      style={{ width: 280, maxWidth: "100%" }}
    >
      <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${attachment.name}`}
          accessibilityValue={{ text: `${fileTypeLabel}, ${sizeLabel}` }}
          accessibilityState={{ disabled, busy: opening }}
          disabled={disabled}
          className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
          onLongPress={() => shareFile(sourceIdentifier)}
          onPress={openAttachment}
        >
          <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
            {opening ? (
              <AppActivityIndicator size="small" />
            ) : (
              <PierreEntryIcon path={attachment.name} kind="file" size={26} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
              {attachment.name}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {fileTypeLabel} · {sizeLabel}
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {props.standaloneFile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Download ${attachment.name}`}
            accessibilityState={{ disabled, busy: opening }}
            disabled={disabled}
            className="mr-1 min-h-11 w-11 items-center justify-center rounded-lg active:bg-subtle disabled:opacity-40"
            onPress={() => shareFile(sourceIdentifier)}
          >
            <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
      </View>
    </PresentationSource>
  );
}

function UserMessageMedia(props: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly pendingAttachments: QueuedThreadMessage["attachments"];
  readonly environmentId: EnvironmentId;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const attachments = [...props.pendingAttachments, ...props.attachments];
  const collage =
    attachments.length > 1 &&
    attachments.every(isImageAttachment) &&
    !attachments.some((attachment) => attachment.source !== undefined);
  const imageProps = (index: number) => ({
    className: "w-full bg-user-bubble-foreground/15",
    maxWidth: collage ? undefined : props.maxWidth,
    height: !collage
      ? undefined
      : attachments.length === 2 || (attachments.length === 3 && index === 0)
        ? 192
        : attachments.length === 3
          ? (192 - StyleSheet.hairlineWidth) / 2
          : 96,
  });
  const media = [
    ...props.pendingAttachments.map((attachment, index) => {
      const image = isImageAttachment(attachment);
      return {
        id: attachment.id,
        name: attachment.name,
        source: image ? attachment.source : undefined,
        image,
        content:
          image && attachment.uploadedAttachmentId ? (
            <MessageAttachmentImage
              environmentId={props.environmentId}
              attachmentId={attachment.uploadedAttachmentId}
              name={attachment.name}
              mimeType={attachment.mimeType}
              {...imageProps(index)}
              onPressPreview={props.onPressPreview}
            />
          ) : !image && attachment.uploadedAttachmentId ? (
            <ThreadMarkdownVideo
              source={attachmentVideoPreviewSource(props.environmentId, {
                ...attachment,
                type: "file",
                id: attachment.uploadedAttachmentId,
              })}
              onPlaybackStart={props.onPlaybackStart}
              borderRadius={20}
            />
          ) : (
            <PendingMessageMedia
              attachment={attachment}
              {...imageProps(index)}
              onPressPreview={props.onPressPreview}
              onPlaybackStart={props.onPlaybackStart}
            />
          ),
      };
    }),
    ...props.attachments.map((attachment, index) => ({
      id: attachment.id,
      name: attachment.name,
      source: isImageAttachment(attachment) ? attachment.source : undefined,
      image: isImageAttachment(attachment),
      content: isImageAttachment(attachment) ? (
        <MessageAttachmentImage
          environmentId={props.environmentId}
          attachmentId={attachment.id}
          name={attachment.name}
          mimeType={attachment.mimeType}
          {...imageProps(props.pendingAttachments.length + index)}
          onPressPreview={props.onPressPreview}
        />
      ) : isFileAttachment(attachment) ? (
        <MessageAttachmentFile
          environmentId={props.environmentId}
          attachment={attachment}
          onPressPreview={props.onPressPreview}
          onPlaybackStart={props.onPlaybackStart}
          standaloneMedia
        />
      ) : null,
    })),
  ];
  return collage ? (
    <View
      className="overflow-hidden rounded-[20px] bg-border"
      style={{ width: 320, maxWidth: "100%", alignSelf: "flex-end", gap: StyleSheet.hairlineWidth }}
    >
      {media.length === 3 ? (
        <View className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
          <View className="min-w-0" style={{ flex: 3 }}>
            {media[0]!.content}
          </View>
          <View className="min-w-0" style={{ flex: 2, gap: StyleSheet.hairlineWidth }}>
            {media[1]!.content}
            {media[2]!.content}
          </View>
        </View>
      ) : (
        media
          .filter((_, index) => index % 2 === 0)
          .map((item, index) => (
            <View key={item.id} className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
              <View className="min-w-0 flex-1">{item.content}</View>
              {media[index * 2 + 1] ? (
                <View className="min-w-0 flex-1">{media[index * 2 + 1]!.content}</View>
              ) : null}
            </View>
          ))
      )}
      <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
    </View>
  ) : (
    <View className="items-end gap-2">
      {media.map((item) => (
        <View
          key={item.id}
          className="overflow-hidden rounded-[20px]"
          style={{ width: item.image ? undefined : 320, maxWidth: "100%" }}
        >
          {item.source ? (
            <MessageImageCard name={item.name} source={item.source}>
              {item.content}
            </MessageImageCard>
          ) : (
            item.content
          )}
          <View
            pointerEvents="none"
            className="absolute inset-0 rounded-[20px] border border-border"
          />
        </View>
      ))}
    </View>
  );
}

function PendingMessageMedia(props: {
  readonly attachment: QueuedThreadMessage["attachments"][number];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const withGallery = useFilePreviewGallery();
  const { attachment } = props;
  const fileBacked = isFileBackedComposerAttachment(attachment);
  const preview = useLocalAttachmentPreview(fileBacked ? attachment : null);
  if (isImageAttachment(attachment)) {
    const uri = fileBacked ? preview.uri : (attachment.dataUrl ?? attachment.previewUri);
    return (
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`Open ${attachment.name}`}
        onPress={() => {
          const source = composerImageGallery([attachment])[0];
          if (source) props.onPressPreview(withGallery(source));
        }}
      >
        <MessageImage
          source={uri === null ? undefined : { uri }}
          className={props.className}
          maxWidth={props.maxWidth}
          height={props.height}
        />
      </Pressable>
    );
  }
  if (preview.uri === null) {
    return (
      <View className="aspect-video items-center justify-center bg-black">
        {preview.error ? (
          <Text className="p-3 text-center text-xs text-white/70">{preview.error.message}</Text>
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }
  return (
    <ThreadMarkdownVideo
      source={{
        type: "media",
        name: attachment.name,
        mimeType: attachment.mimeType,
        uri: preview.uri,
      }}
      onPlaybackStart={props.onPlaybackStart}
      borderRadius={20}
    />
  );
}

/** A message's files as its bubble shows them; a guest's waiting message uses it too. */
function MessageAttachmentList(props: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  return props.attachments.map((attachment) =>
    isImageAttachment(attachment) ? (
      <MessageAttachmentImage
        key={attachment.id}
        environmentId={props.environmentId}
        attachmentId={attachment.id}
        name={attachment.name}
        mimeType={attachment.mimeType}
        className="mt-1.5 aspect-[1.3] w-full rounded-[18px] bg-subtle-strong"
        onPressPreview={props.onPressPreview}
      />
    ) : isFileAttachment(attachment) ? (
      <MessageAttachmentFile
        key={attachment.id}
        environmentId={props.environmentId}
        attachment={attachment}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
    ) : (
      <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
    ),
  );
}

function MessageAttachmentUnknown(props: { readonly name: string }) {
  return (
    <View className="flex-row items-center gap-2 py-1">
      <PierreEntryIcon path={props.name} kind="file" size={16} />
      <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
        {props.name}
      </Text>
    </View>
  );
}

// LegendList only computes hook visibility when the list has a viewability config.
const THREAD_MEDIA_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

// The composer and overlays beside the feed keep UIKit from finding it on its own, so
// register it with the screen controller. Header minimization observes this scroll view.
function ThreadFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} />
    </NativeScrollViewMarker>
  );
}

function ThreadMediaVisibility(props: {
  readonly children: ReactNode;
  readonly motionId?: string;
}) {
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ThreadFeedEntry>(
    useCallback((token) => setVisible(token.sizeVisible > 0), []),
  );
  return (
    <ThreadMediaVisibleContext value={visible}>
      {props.motionId === undefined ? (
        props.children
      ) : (
        <ChatPresentationMotion motionId={props.motionId}>{props.children}</ChatPresentationMotion>
      )}
    </ThreadMediaVisibleContext>
  );
}

function RetryMessageButton(props: {
  readonly action: ThreadRetryAction;
  readonly tintColor: ColorValue;
}) {
  const translator = useMobileInterfaceTranslator();
  const label = translator.message(
    props.action.pending ? "chat.timeline.retrying" : "chat.timeline.retry",
  );
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: props.action.pending, disabled: !props.action.available }}
      disabled={!props.action.available}
      hitSlop={8}
      onPress={props.action.onRetry}
      className="size-7 items-center justify-center disabled:opacity-40"
    >
      {props.action.pending ? (
        <AppActivityIndicator size="small" />
      ) : (
        <SymbolView name="arrow.clockwise" size={14} tintColor={props.tintColor} />
      )}
    </Pressable>
  );
}

function ForkSourceHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly iconColor: ColorValue;
}) {
  const translator = useMobileInterfaceTranslator();
  const openLinkedThread = useOpenLinkedThread();
  const thread = useQuietThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  const forkedFrom =
    thread?.forkedFrom?.type === "run" && thread.lineage.sideChat !== true
      ? thread.forkedFrom
      : null;
  const source = useQuietThreadShell(
    forkedFrom ? scopeThreadRef(props.environmentId, forkedFrom.threadId) : null,
  );
  if (forkedFrom === null) return null;
  const label = translator.message("mobile.thread.forkedFrom");
  const title = source?.title ?? translator.message("mobile.thread.forkSourceFallback");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${title}`}
      accessibilityHint={translator.message("mobile.thread.forkSourceOpen")}
      disabled={source === null}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(forkedFrom.threadId),
        })
      }
      className="mb-3 min-h-11 flex-row items-center gap-2 px-1 active:opacity-70 disabled:opacity-60"
    >
      <SymbolView name="arrow.triangle.branch" size={13} tintColor={props.iconColor} />
      <Text
        className="min-w-0 shrink font-t3-medium text-xs text-foreground-muted"
        numberOfLines={1}
      >
        {label} {title}
      </Text>
    </Pressable>
  );
}

interface MarkdownLinkHandlers {
  readonly onRunCommand?: (command: string) => void;
  readonly onAction?: (prompt: string) => void;
  readonly onLinkPress: (href: string) => void;
  readonly fileContextMenu: (href: string) => MarkdownFileContextMenu | undefined;
  readonly onFileContextMenuAction: (href: string, actionId: string) => void;
  readonly onImagePress?: (href: string) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
}

interface MarkdownStyleSets {
  readonly user: MarkdownStyleSet;
  readonly assistant: MarkdownStyleSet;
}

interface MarkdownStyleSet {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "chart.bar.xaxis",
  spreadsheet: "chart.bar.xaxis",
  site: "safari",
  "google-docs": "doc.text",
  "google-slides": "chart.bar.xaxis",
  "google-sheets": "chart.bar.xaxis",
  image: "camera",
  email: "text.bubble",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const translator = useMobileInterfaceTranslator();
  return (
    <View className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3">
      <View className="relative h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[props.template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <View className="absolute -right-1 -bottom-1 h-4 w-4 items-center justify-center rounded-full bg-fuchsia-500">
          <SymbolView
            name={{ ios: "sparkles", android: "auto_awesome" }}
            size={9}
            tintColor="white"
            type="monochrome"
          />
        </View>
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
          {props.template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(props.template.artifactKind)}
        </Text>
      </View>
      {props.onUse ? (
        <Button
          label={translator.message("chat.templates.use")}
          tone="secondary"
          accessibilityLabel={`Use ${props.template.displayName} template`}
          onPress={() => props.onUse?.(props.template)}
        />
      ) : null}
    </View>
  );
}

const AssistantMarkdownContent = memo(function AssistantMarkdownContent(props: {
  readonly onSelectionAction?: SelectableMarkdownTextProps["onSelectionAction"];
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
}) {
  const liveMarkdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const threadIcons = useThreadChipIcons(props.environmentId, liveMarkdown);
  const linkHandlers: MarkdownLinkHandlers = {
    ...props.linkHandlers,
    linkCustomization: (href) =>
      withChipIcon(props.linkHandlers.linkCustomization?.(href), threadIcons.get(href)),
  };

  return (
    <AssistantMarkdownBlocks
      onSelectionAction={props.onSelectionAction}
      environmentId={props.environmentId}
      markdown={liveMarkdown}
      markdownStyles={props.markdownStyles}
      linkHandlers={linkHandlers}
      onUseArtifactTemplate={props.onUseArtifactTemplate}
      renderImage={props.renderImage}
      skills={props.skills}
    />
  );
});

// Folds split first, so an artifact card inside a fold stays inside it.
function AssistantMarkdownBlocks(props: {
  readonly onSelectionAction?: SelectableMarkdownTextProps["onSelectionAction"];
  readonly environmentId: EnvironmentId;
  readonly markdown: string;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
}) {
  const blocks = useMemo(
    () =>
      splitMarkdownDetails(props.markdown).map((block) =>
        block.kind === "details"
          ? block
          : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
      ),
    [props.markdown],
  );
  return blocks.map((block) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          initiallyOpen={block.open}
        >
          <AssistantMarkdownBlocks {...props} markdown={block.body} />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      return (
        <VisualizationMarkdownText
          onSelectionAction={props.onSelectionAction}
          onAction={props.linkHandlers.onAction}
          environmentId={props.environmentId}
          key={`markdown:${offset}`}
          markdown={renderCodexInlineDirectivesAsMarkdown(segment.markdown)}
          skills={props.skills}
          textStyle={props.markdownStyles.nativeTextStyle}
          {...props.linkHandlers}
          renderImage={props.renderImage}
        />
      );
    });
  });
}

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen);
  const iconSubtleColor = useUniwindTheme()["--color-icon-subtle"];
  return (
    <View className="my-2 border-y border-border">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-10 flex-row items-center gap-2 py-2"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={iconSubtleColor}
        />
        <Text className="min-w-0 shrink font-t3-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? <View className="pb-3 pl-5">{props.children}</View> : null}
    </View>
  );
}

function useMarkdownStyles(): MarkdownStyleSets {
  const { appearance } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const markdownBodyColor = theme["--color-md-body"];
  const markdownStrongColor = theme["--color-md-strong"];
  const markdownLinkColor = theme["--color-md-link"];
  const markdownBlockquoteBorder = theme["--color-md-blockquote-border"];
  const markdownCodeBg = theme["--color-md-code-bg"];
  const markdownCodeText = theme["--color-md-code-text"];
  const markdownInlineCodeText = theme["--color-foreground-secondary"];
  const markdownHrColor = theme["--color-md-hr"];
  // Native chip drawing parses opaque hex only, and this role is translucent.
  const contextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-user-bubble"],
  );
  const markdownUserBodyColor = theme["--color-user-bubble-foreground"];
  const markdownUserCodeBg = theme["--color-md-user-code-bg"];
  const markdownUserCodeText = theme["--color-md-user-code-text"];
  const markdownUserInlineCodeText = theme["--color-user-bubble-foreground-muted"];
  const markdownUserFenceBg = theme["--color-md-user-fence-bg"];
  const regularFontFamily = FONT_FAMILIES.regular;
  const boldFontFamily = FONT_FAMILIES.bold;

  return {
    user: {
      nativeTextStyle: {
        color: markdownUserBodyColor,
        strongColor: markdownUserBodyColor,
        mutedColor: markdownUserBodyColor,
        linkColor: markdownUserBodyColor,
        inlineCodeColor: markdownUserInlineCodeText,
        codeColor: markdownUserCodeText,
        codeBackgroundColor: markdownUserCodeBg,
        codeBlockBackgroundColor: markdownUserFenceBg,
        fileTextColor: markdownUserBodyColor,
        quoteMarkerColor: markdownUserBodyColor,
        dividerColor: markdownUserBodyColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
      },
    },
    assistant: {
      nativeTextStyle: {
        color: markdownBodyColor,
        strongColor: markdownStrongColor,
        mutedColor: markdownBodyColor,
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownCodeText,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
      },
    },
  };
}

/** Messages from other agents fold to one line so the user's own messages stay easy to find. */
function AgentMessageFoldHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId?: ThreadId;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly iconSubtleColor: ColorValue;
}) {
  const senderShell = useQuietThreadShell(
    props.senderThreadId ? scopeThreadRef(props.environmentId, props.senderThreadId) : null,
  );
  const label = senderShell?.title.trim() || "Agent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${props.summary}`}
      accessibilityHint={`Double tap to ${props.expanded ? "hide" : "show"} the message.`}
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={4}
      className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className="max-w-[50%] shrink-0 font-t3-medium text-sm text-user-bubble-foreground-muted"
      >
        {label}
      </Text>
      <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
        {props.summary}
      </Text>
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

function OpenSenderThreadButton(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId: ThreadId;
}) {
  const translator = useMobileInterfaceTranslator();
  const openLinkedThread = useOpenLinkedThread();
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(props.senderThreadId),
        })
      }
    >
      <Text className="font-t3-medium text-xs text-foreground-secondary">
        {translator.message("mobile.ui.openThread")}
      </Text>
    </Pressable>
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function ThreadAutomationMessageRow(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
  readonly timestampLabel: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly bubbleColor: ColorValue;
  readonly bubbleMaxWidth: number | "85%";
  readonly contentMaxWidth: number;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
}) {
  const translator = useMobileInterfaceTranslator();
  const navigation = useNavigation();
  const tasks = useEnvironmentQuery(
    props.scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const taskTitle = tasks.data?.tasks.find((task) => task.id === props.scheduledTaskId)?.title;
  const summary = taskTitle ?? props.text.trim().split(/\r?\n/, 1)[0] ?? "";

  return (
    <View className="mb-5 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: props.bubbleColor,
          maxWidth: props.bubbleMaxWidth,
          ...(props.expanded ? { width: props.bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Automation: ${summary}`}
          accessibilityHint={`Double tap to ${props.expanded ? "hide" : "show"} the prompt.`}
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={4}
          className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={14}
            weight="medium"
            tintColorClassName="accent-user-bubble-foreground-muted"
            type="monochrome"
          />
          <Text className="font-t3-medium text-sm text-user-bubble-foreground-muted">
            {translator.message("mobile.ui.automation")}
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
        {props.expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext value={props.contentMaxWidth}>
              <UserMessageContent
                text={props.text}
                environmentId={props.environmentId}
                context={props.context}
                markdownStyles={props.markdownStyles}
                reviewCommentColors={props.reviewCommentColors}
                skills={props.skills}
                linkHandlers={props.linkHandlers}
                renderImage={props.renderImage}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {props.expanded ? (
        <View className="mt-1 flex-row items-center justify-end gap-2 pr-0.5">
          {props.scheduledTaskId ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => openSettings(navigation, "SettingsScheduledTasks")}
            >
              <Text className="font-t3-medium text-xs text-foreground-secondary">
                {translator.message("mobile.ui.openAutomation")}
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {props.timestampLabel}
          </Text>
          <UserMessageCopyButton
            text={props.text}
            onCopy={undefined}
            tintColor={props.iconSubtleColor}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Leads with why T3 Code compacted, when it did so without being asked. */
function compactionLabel(label: string, title: string | undefined) {
  return title !== undefined && label.startsWith("Context compacted")
    ? title + label.slice("Context compacted".length)
    : label;
}

function RunFoldButton({
  entry,
  environmentId,
  threadId,
  onToggle,
  rowSizing,
  iconColor,
  centered = false,
}: {
  entry: Extract<ThreadFeedEntry, { type: "run-fold" }>;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onToggle: (runId: RunId) => void;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  iconColor: ColorValue;
  /** Hugs its label so the row around it can center it. */
  centered?: boolean;
}) {
  const translator = useMobileInterfaceTranslator();
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = entry.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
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
    if (entry.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [entry.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey && failed ? "Couldn't load work. Tap to retry." : null;
  const loading = entry.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error && entry.expanded) load();
    else onToggle(entry.runId);
  };

  return (
    <View className={centered ? "min-w-0 shrink" : "min-w-0 flex-1"}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded, busy: loading }}
        onPress={toggle}
        hitSlop={4}
        className={cn(
          "min-h-11 min-w-0 flex-row items-center gap-2",
          centered ? "justify-center" : "flex-1",
        )}
        style={{ minHeight: Math.max(TURN_FOLD_HEIGHT - 3.5, rowSizing.estimatedRowHeight) }}
      >
        <Text
          key={rowSizing.textSizeKey}
          numberOfLines={1}
          className="shrink font-t3-medium text-sm tabular-nums text-foreground-muted"
        >
          {entry.foldKind === "earlier"
            ? translator.message("mobile.thread.earlierWork")
            : entry.foldKind === "stopped"
              ? entry.duration
                ? translator.message("mobile.thread.stoppedAfter", { duration: entry.duration })
                : translator.message("mobile.thread.stoppedResponse")
              : entry.duration
                ? translator.message("mobile.thread.workedFor", { duration: entry.duration })
                : translator.message("mobile.thread.worked")}
          {error ? ` · ${error}` : ""}
        </Text>
        <ThreadDisclosureChevron
          expanded={entry.expanded}
          collapsedDirection="right"
          size={15}
          tintColor={iconColor}
        />
      </Pressable>
      {loading ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="gap-2 px-1 pb-2"
        >
          {(["40%", "60%", "33%"] as const).map((width) => (
            <View key={width} className="flex-row items-center gap-2">
              <View className="size-3 rounded bg-subtle-strong" />
              <View className="h-2.5 rounded-full bg-subtle-strong" style={{ width }} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function renderFeedEntry(
  info: { item: ThreadFeedRow; index: number },
  props: Pick<
    ThreadFeedProps,
    | "environmentId"
    | "onUseArtifactTemplate"
    | "skills"
    | "dispatchingMessageId"
    | "onEditPendingMessage"
    | "threadId"
    | "workspaceRoot"
  > & {
    readonly copiedRowId: string | null;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
    readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
    readonly terminalAssistantMessageIds: ReadonlySet<string>;
    readonly unsettledTurnId: RunId | null;
    readonly compactionLabelsByEntryId: ReadonlyMap<string, { title: string; compacting: string }>;
    readonly failedRunIds: ReadonlySet<RunId>;
    readonly onCopyWorkRow: (rowId: string, value: string) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey?: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey?: string, groupId?: string) => void;
    readonly onToggleTurnFold: (runId: RunId) => void;
    readonly onOpenTurnDiff:
      | ((checkpoint: ThreadCheckpointSummary, filePath?: string) => void)
      | null;
    readonly onOpenToolDiff:
      | ((target: TimelineToolDiffTarget & { readonly filePath: string }) => void)
      | undefined;
    /** Better T3 chat lists a turn's changed files in its last answer instead of the work row. */
    readonly changedFilesByMessage: ReadonlyMap<string, ThreadCheckpointSummary>;
    readonly changedFilesRunIds: ReadonlySet<RunId>;
    readonly expandedCheckpointRefs: ReadonlySet<string>;
    readonly onToggleCheckpoint: (entryId: string, checkpoint: ThreadCheckpointSummary) => void;
    readonly forkAction: ThreadForkAction | null;
    readonly retryAction: ThreadRetryAction | null;
    readonly onPressPreview: (source: FilePreviewSource) => void;
    readonly onPlaybackStart: () => void;
    readonly markdownLinkHandlers: MarkdownLinkHandlers;
    readonly renderMarkdownImage: MarkdownImageRenderer;
    readonly renderViewedImage: MarkdownImageRenderer;
    readonly renderReasoning: (text: string) => ReactNode;
    readonly reasoningGroups: ReadonlyMap<string, ReadonlyArray<ThreadFeedActivity>>;
    readonly iconSubtleColor: string | import("react-native").ColorValue;
    readonly replyActionSize: { readonly button: number; readonly icon: number };
    readonly responseMetrics: ReadonlyMap<RunId, ResponseMetrics>;
    readonly betterChat: boolean;
    readonly assistantBubbleColor: string;
    readonly screenColor: string;
    readonly userBubbleColor: string | import("react-native").ColorValue;
    readonly markdownStyles: MarkdownStyleSets;
    readonly reviewCommentColors: ReviewCommentColors;
    readonly reviewCommentBubbleWidth: number;
    readonly themeAppearance: "light" | "dark";
    readonly duoColumns: boolean;
    readonly userBubbleMaxWidth: number;
    readonly markdownContentWidth: number;
    readonly contentWidth: number;
    readonly threadTitle: string;
    readonly workflowOpening: WorkflowOpening | null;
    readonly userMessageGrouping: GroupedThreadFeedRow["userMessageGrouping"];
    readonly messageActions: TimelineMessageActions;
    readonly timestampFormat: TimestampFormat;
    readonly findQuery: string;
    readonly findText: (entry: ThreadFeedEntry) => string;
    readonly onFindMatchLayout: (entryId: string, start: number, offset: number) => void;
    readonly activeFindMatch: ThreadFindMatch | null;
    readonly replyTopics: ReadonlyMap<MessageId, ReadonlyArray<ReplyTopicSummary>>;
    readonly inlineReplyMessageIds: ReadonlySet<string>;
    readonly currentReply: OrchestrationV2MessageReply | undefined;
    readonly onOpenReplySource: ThreadFeedProps["onOpenReplySource"];
    readonly pullRequestLinks: ReturnType<typeof useTimelinePullRequestLinks>;
    readonly onOpenPullRequest: (url: string) => Promise<boolean>;
    readonly onQuoteSelection: (
      message: import("../../lib/threadActivity").ThreadFeedMessage,
      selection: Parameters<NonNullable<SelectableMarkdownTextProps["onSelectionAction"]>>[0],
      action: "quote" | "comment",
    ) => void;
  },
) {
  const entry = info.item;
  const { markdownStyles, iconSubtleColor, userBubbleColor } = props;
  const renderFindText = (target: ThreadFeedEntry) => {
    const start =
      props.activeFindMatch?.entryId === target.id ? props.activeFindMatch.start : undefined;
    return (
      <ThreadFindText
        key={`${target.id}:${start ?? "inactive"}`}
        text={props.findText(target)}
        query={props.findQuery}
        activeStart={start}
        onActiveLine={
          start === undefined
            ? undefined
            : (offset) => props.onFindMatchLayout(target.id, start, offset)
        }
      />
    );
  };
  const renderWorkLog = (
    activities: ReadonlyArray<ThreadFeedActivity>,
    continuesWorkLog?: boolean,
  ) => (
    <ThreadWorkLog
      key={`${entry.id}:${props.workRowSizing.textSizeKey}`}
      activities={activities}
      continuesWorkLog={continuesWorkLog}
      environmentId={props.environmentId}
      workspaceRoot={props.workspaceRoot}
      anchorKey={entry.id}
      copiedRowId={props.copiedRowId}
      expandedRows={props.expandedWorkRows}
      rowSizing={props.workRowSizing}
      scrollPositions={props.workGroupScrollPositions}
      iconSubtleColor={iconSubtleColor}
      edgeFadeColor={props.screenColor}
      themeAppearance={props.themeAppearance}
      onCopyRow={props.onCopyWorkRow}
      onToggleRow={props.onToggleWorkRow}
      renderImage={props.renderViewedImage}
      renderReasoning={props.renderReasoning}
      onPressPreview={props.onPressPreview}
      onOpenToolDiff={props.onOpenToolDiff}
    />
  );

  const renderTraceDetails = (traces: ReadonlyArray<ThreadFeedActivity>) => (
    <ThreadReasoningDetails
      traces={traces}
      expandedRows={props.expandedWorkRows}
      anchorKey={entry.id}
      iconColor={iconSubtleColor}
      onToggleRow={props.onToggleWorkRow}
      onCopy={props.onCopyWorkRow}
      renderMarkdown={props.renderReasoning}
    />
  );
  const renderInlineTraces = (traces: ReadonlyArray<ThreadFeedActivity>) => {
    const id = `reasoning:${entry.id}`;
    const expanded = props.expandedWorkRows[id] === true;
    return (
      <>
        <ThreadReasoningHeader
          traces={traces}
          active={false}
          expanded={expanded}
          iconColor={iconSubtleColor}
          onToggle={() => props.onToggleWorkRow(id, entry.id)}
        />
        {expanded ? renderTraceDetails(traces) : null}
      </>
    );
  };

  if (entry.type === "guest-pending") {
    return (
      <ThreadGuestPendingMessage
        threadRef={scopeThreadRef(props.environmentId, props.threadId)}
        guestName={entry.guestName}
        message={entry.message}
        bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
        renderAttachments={(attachments) => (
          <MessageAttachmentList
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        )}
      />
    );
  }

  if (entry.type === "run-fold") {
    const fold = (
      <RunFoldButton
        key={entry.id}
        entry={entry}
        environmentId={props.environmentId}
        threadId={props.threadId}
        onToggle={props.onToggleTurnFold}
        rowSizing={props.workRowSizing}
        iconColor={iconSubtleColor}
        centered={props.betterChat}
      />
    );
    const diffStat =
      entry.checkpointSummary &&
      props.onOpenTurnDiff &&
      !props.changedFilesRunIds.has(entry.checkpointSummary.runId) ? (
        <TurnDiffStat checkpoint={entry.checkpointSummary} onOpenTurnDiff={props.onOpenTurnDiff} />
      ) : null;
    // Better T3 centers the fold between two rules, as the desktop timeline does.
    return props.betterChat ? (
      <View className="mb-1 flex-row items-center gap-3 px-1">
        <View className="h-px min-w-2 flex-1 bg-separator" />
        {fold}
        {diffStat}
        <View className="h-px min-w-2 flex-1 bg-separator" />
      </View>
    ) : (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        {fold}
        {diffStat}
      </View>
    );
  }

  if (entry.type === "thinking") {
    return (
      <ChatStatusBubble compact>
        {props.betterChat ? (
          <View style={{ paddingHorizontal: 4, paddingVertical: 3 }}>
            <ThreadThinkingIndicator color={iconSubtleColor} />
          </View>
        ) : (
          <ThreadThinkingRow rowSizing={props.workRowSizing} iconSubtleColor={iconSubtleColor} />
        )}
      </ChatStatusBubble>
    );
  }

  if (entry.type === "html-render") {
    return (
      <ThreadHtmlRender
        environmentId={props.environmentId}
        threadId={props.threadId}
        render={entry.render}
        frameWidth={props.contentWidth}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "mcp-app") {
    return (
      <ThreadMcpApp
        key={entry.app.attachmentId}
        environmentId={props.environmentId}
        threadId={entry.sourceThreadId}
        conversationThreadId={props.threadId}
        itemId={entry.itemId}
        revision={entry.revision}
        app={entry.app}
        width={props.contentWidth}
      />
    );
  }

  if (entry.type === "work-toggle") {
    const inWorkingDialog = props.reasoningGroups.has(entry.groupId);
    const diffStat =
      entry.checkpointSummary &&
      props.onOpenTurnDiff &&
      !props.changedFilesRunIds.has(entry.checkpointSummary.runId) ? (
        <TurnDiffStat checkpoint={entry.checkpointSummary} onOpenTurnDiff={props.onOpenTurnDiff} />
      ) : null;
    if (entry.reasoning && !inWorkingDialog) {
      return (
        <View className="flex-row items-center gap-2">
          <ThreadReasoningHeader
            traces={entry.reasoning}
            active={
              entry.live && entry.reasoning.some((trace) => trace.lifecycleStatus === "inProgress")
            }
            expanded={entry.expanded}
            iconColor={iconSubtleColor}
            onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
          />
          {diffStat}
        </View>
      );
    }
    return (
      <ChatStatusBubble
        compact
        tone={entry.hasFailure ? "error" : entry.shimmer ? "info" : "success"}
      >
        <ThreadWorkGroupToggle
          environmentId={props.environmentId}
          rowSizing={props.workRowSizing}
          expanded={entry.expanded}
          hiddenCount={entry.hiddenCount}
          iconSubtleColor={iconSubtleColor}
          summary={
            inWorkingDialog
              ? currentInterfaceTranslator().message(
                  entry.live ? "chat.timeline.thinking" : "chat.timeline.thought",
                )
              : entry.summary
          }
          summaryKind={entry.summaryKind}
          themeAppearance={props.themeAppearance}
          toolSurface={entry.toolSurface}
          toolIcon={entry.toolIcon}
          summaryToolIcon={entry.summaryToolIcon}
          hasFailure={entry.hasFailure}
          shimmer={entry.shimmer && !props.betterChat}
          thought={inWorkingDialog ? undefined : entry.thought}
          trailing={diffStat}
          onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
        />
      </ChatStatusBubble>
    );
  }

  if (entry.type === "activity-group" && isContextHandoffActivityGroup(entry)) {
    return (
      <ThreadHandoffRow
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        surfaceColor={props.screenColor}
      />
    );
  }

  if (props.findQuery && entry.type === "activity-group") {
    return <View className="my-2 rounded-xl bg-subtle p-3">{renderFindText(entry)}</View>;
  }

  if (entry.type === "activity-group" && isSecretRequestActivityGroup(entry)) {
    return (
      <SecretRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isLinkRequestActivityGroup(entry)) {
    return (
      <LinkRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isContextCompactionActivityGroup(entry)) {
    const label = entry.activities[0]!.summary;
    const item = entry.activities[0]!.projectedItem.item;
    const active =
      props.unsettledTurnId !== null &&
      entry.runId === props.unsettledTurnId &&
      item.status === "running";
    const labels = props.compactionLabelsByEntryId.get(entry.id);
    const failure =
      item.type === "compaction" && item.status === "failed" ? item.summary?.trim() : undefined;
    return (
      <ThreadContextDivider
        label={
          failure
            ? `${label} · ${failure}`
            : active && labels
              ? labels.compacting
              : compactionLabel(label, labels?.title)
        }
        icon={
          item.status === "failed" ? "exclamationmark.circle" : "arrow.down.right.and.arrow.up.left"
        }
        iconColor={iconSubtleColor}
        active={active}
        failed={item.status === "failed"}
      />
    );
  }

  if (entry.type === "message") {
    const { message } = entry;
    const isInlineReply = props.inlineReplyMessageIds.has(entry.id);
    const replyTo = message.replyTo;
    const replyPreview = replyTo ? (
      <MessageReplyPreview
        reference={replyTo}
        onOpenSource={
          props.onOpenReplySource
            ? () => props.onOpenReplySource?.(replyTo, message.sourceThreadId)
            : undefined
        }
      />
    ) : null;
    const isUser = message.role === "user";
    const presentation = resolveUserMessagePresentation(message, {
      deepPlanContinuation: currentInterfaceTranslator().message("chat.deepPlan.continuing"),
    });
    const renderedText = presentation.text;
    const styles = isUser ? markdownStyles.user : markdownStyles.assistant;
    const timestampLabel = formatTimelineTimestamp(
      isUser ? message.createdAt : message.updatedAt,
      props.timestampFormat,
    );
    const attachments = message.attachments ?? [];
    const hasReviewCommentContext = presentation.text.includes("<review_comment");
    // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
    const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
    const assistantTurnStillInProgress =
      message.role === "assistant" &&
      props.unsettledTurnId !== null &&
      message.runId === props.unsettledTurnId;
    const showAssistantMeta =
      message.role === "assistant" &&
      (isInlineReply || props.terminalAssistantMessageIds.has(message.id)) &&
      !assistantTurnStillInProgress &&
      !message.streaming;
    const showResponseMetrics =
      !isUser &&
      !isInlineReply &&
      (props.terminalAssistantMessageIds.has(message.id) || message.streaming) &&
      message.runId !== null &&
      props.responseMetrics.has(message.runId);

    if (isUser && !isInlineReply && props.workflowOpening?.messageId === message.id) {
      return (
        <ThreadWorkflowOpening
          environmentId={props.environmentId}
          threadId={props.threadId}
          opening={props.workflowOpening}
        />
      );
    }
    if (!isInlineReply && isCompactionCommandFeedEntry(entry)) {
      // Stands in for the compaction item until the provider reports it.
      const active = props.unsettledTurnId !== null && message.runId === props.unsettledTurnId;
      const reason = idleCompactionOf(message);
      return (
        <ThreadContextDivider
          label={
            !active
              ? currentInterfaceTranslator().message(
                  "settings.betterT3.subgroup.context-compaction",
                )
              : reason === undefined
                ? currentInterfaceTranslator().message("mobile.ui.compactingContext")
                : IDLE_COMPACTING_LABELS[reason]
          }
          icon="arrow.down.right.and.arrow.up.left"
          iconColor={iconSubtleColor}
          active={active}
        />
      );
    }
    if (isUser && presentation.attribution === "automation") {
      const rowId = `automation:${message.id}`;
      return (
        <ThreadAutomationMessageRow
          environmentId={props.environmentId}
          text={presentation.text}
          context={message.context}
          scheduledTaskId={presentation.scheduledTaskId}
          timestampLabel={timestampLabel}
          expanded={props.expandedWorkRows[rowId] ?? false}
          onToggle={() => props.onToggleWorkRow(rowId, entry.id)}
          bubbleColor={userBubbleColor}
          bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
          contentMaxWidth={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
          iconSubtleColor={iconSubtleColor}
          markdownStyles={markdownStyles.user}
          reviewCommentColors={props.reviewCommentColors}
          skills={props.skills}
          linkHandlers={props.markdownLinkHandlers}
          renderImage={props.renderMarkdownImage}
        />
      );
    }
    if (isUser) {
      const enterAnimated = isFreshTimestamp(message.createdAt);
      const foldRowId = presentation.attribution === "agent" ? `agent:${message.id}` : null;
      const foldExpanded = foldRowId !== null && (props.expandedWorkRows[foldRowId] ?? false);
      const bubbleBodyVisible = foldRowId === null || foldExpanded;
      const intentBadge = props.userMessageGrouping.continuesSteer
        ? null
        : resolveUserMessageIntentBadge(message.inputIntent);
      const referenceIds = new Set(
        collectComposerContextReferences(message.text).map((reference) => reference.contextId),
      );
      const inlineAttachmentIds = new Set(
        message.context?.records.flatMap((record) =>
          "attachmentId" in record && referenceIds.has(record.contextId)
            ? [record.attachmentId]
            : [],
        ),
      );
      const standaloneMedia = foldRowId === null && presentation.attribution !== "guest";
      const mediaAttachments = standaloneMedia ? attachments.filter(isMediaAttachment) : [];
      const visibleAttachments = attachments.filter(
        (attachment) =>
          !(standaloneMedia && isMediaAttachment(attachment)) &&
          (isImageAttachment(attachment) || !inlineAttachmentIds.has(attachment.id)),
      );
      const pendingAttachments = entry.pendingMessage?.attachments ?? [];
      const pendingMedia = standaloneMedia ? pendingAttachments.filter(isMediaAttachment) : [];
      const pendingBubbleAttachments = standaloneMedia
        ? pendingAttachments.filter(
            (attachment) =>
              !isMediaAttachment(attachment) && !inlineAttachmentIds.has(attachment.id),
          )
        : pendingAttachments;
      const fileCards = standaloneMedia
        ? resolveUserMessageFileCards({
            text: presentation.text,
            attachments: attachments.length > 0 ? attachments : pendingAttachments,
            context: message.context,
          })
        : null;
      const hasBubble =
        fileCards === null &&
        (foldRowId !== null ||
          presentation.text.trim().length > 0 ||
          visibleAttachments.length + pendingBubbleAttachments.length > 0 ||
          replyPreview !== null);
      return (
        <ThreadMessageReplyGesture
          environmentId={props.environmentId}
          threadId={props.threadId}
          currentReply={props.currentReply}
          message={message}
          disabled={entry.pendingMessage !== undefined}
        >
          <Animated.View
            className={cn("items-end", props.userMessageGrouping.groupedWithNext ? "mb-1" : "mb-5")}
            {...(enterAnimated ? { entering: FadeInDown.duration(220) } : {})}
          >
            {!hasBubble ? replyPreview : null}
            {presentation.attribution === "t3code" ? (
              <Text className="mb-1 pr-1 font-t3-medium text-2xs text-foreground-muted opacity-60">
                {currentInterfaceTranslator().message("mobile.ui.sentByT3Code")}
              </Text>
            ) : null}
            {presentation.guestName !== undefined ? (
              <GuestMessageName name={presentation.guestName} />
            ) : null}
            {mediaAttachments.length + pendingMedia.length > 0 ? (
              <View
                className={hasBubble ? "mb-2" : undefined}
                style={{ width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
              >
                <UserMessageMedia
                  attachments={mediaAttachments}
                  pendingAttachments={pendingMedia}
                  environmentId={props.environmentId}
                  maxWidth={props.userBubbleMaxWidth}
                  onPressPreview={props.onPressPreview}
                  onPlaybackStart={props.onPlaybackStart}
                />
              </View>
            ) : null}
            {fileCards ? (
              <View
                className="items-end"
                style={{ maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
              >
                {fileCards.map((file) => {
                  const pendingFile = pendingAttachments.find(
                    (attachment) => attachment.id === file.id,
                  );
                  return (
                    <MessageAttachmentFile
                      key={file.id}
                      environmentId={props.environmentId}
                      attachment={
                        pendingFile?.uploadedAttachmentId
                          ? { ...file, id: pendingFile.uploadedAttachmentId }
                          : file
                      }
                      available={
                        pendingFile === undefined || pendingFile.uploadedAttachmentId !== undefined
                      }
                      onPressPreview={props.onPressPreview}
                      onPlaybackStart={props.onPlaybackStart}
                      standaloneFile
                    />
                  );
                })}
              </View>
            ) : null}
            {hasBubble ? (
              <View
                className="min-w-0 rounded-[20px]"
                style={{
                  backgroundColor: userBubbleColor,
                  ...(props.betterChat ? { borderRadius: 25, borderTopRightRadius: 12 } : {}),
                  maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth,
                  ...(!bubbleBodyVisible
                    ? null
                    : hasReviewCommentContext
                      ? { width: props.reviewCommentBubbleWidth }
                      : hasWideBlock || foldExpanded
                        ? { width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }
                        : null),
                }}
              >
                {props.betterChat ? (
                  <ChatBubbleSurface color={userBubbleColor} side="user" />
                ) : null}
                {presentation.attribution === "guest" ? <GuestBubbleTint /> : null}
                {foldRowId !== null ? (
                  <AgentMessageFoldHeader
                    environmentId={props.environmentId}
                    senderThreadId={message.senderThreadId}
                    summary={
                      replaceComposerContextReferences(presentation.text, (ref) => ref.label)
                        .split(/\r?\n/)
                        .find((line) => line.trim().length > 0)
                        ?.trim() ?? ""
                    }
                    expanded={foldExpanded}
                    onToggle={() => props.onToggleWorkRow(foldRowId, entry.id)}
                    iconSubtleColor={iconSubtleColor}
                  />
                ) : null}
                {bubbleBodyVisible ? (
                  <View className={cn("gap-2 px-3.5 pb-2.5", foldRowId === null && "pt-2.5")}>
                    {pendingBubbleAttachments.map((attachment) =>
                      attachment.type === "image" && attachment.uploadedAttachmentId ? (
                        <MessageAttachmentImage
                          key={attachment.id}
                          environmentId={props.environmentId}
                          attachmentId={attachment.uploadedAttachmentId}
                          name={attachment.name}
                          mimeType={attachment.mimeType}
                          className="h-[140px] w-[180px] rounded-[14px]"
                          onPressPreview={props.onPressPreview}
                        />
                      ) : attachment.type === "image" ? (
                        <Pressable
                          key={attachment.id}
                          accessibilityRole="imagebutton"
                          accessibilityLabel={`Open ${attachment.name}`}
                          onPress={() => {
                            const source = composerImageGallery([attachment])[0];
                            if (source)
                              props.onPressPreview({
                                ...source,
                                gallery: composerImageGallery(
                                  entry.pendingMessage?.attachments ?? [],
                                  props.environmentId,
                                ),
                              });
                          }}
                        >
                          <Image
                            source={{ uri: attachment.previewUri }}
                            style={{ width: 180, height: 140, borderRadius: 14 }}
                          />
                        </Pressable>
                      ) : (
                        <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                      ),
                    )}
                    {/* An empty container still takes a gap, which pads every attachment-free bubble. */}
                    {visibleAttachments.length > 0 ? (
                      <View
                        className={inlineAttachmentIds.size ? "flex-row flex-wrap gap-2" : "gap-2"}
                      >
                        {visibleAttachments.map((attachment) => {
                          return isImageAttachment(attachment) ? (
                            <MessageAttachmentImage
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachmentId={attachment.id}
                              name={attachment.name}
                              mimeType={attachment.mimeType}
                              className={
                                inlineAttachmentIds.size
                                  ? "h-24 w-24 rounded-[14px] bg-user-bubble-foreground/15"
                                  : "aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                              }
                              onPressPreview={props.onPressPreview}
                            />
                          ) : isFileAttachment(attachment) ? (
                            <MessageAttachmentFile
                              key={attachment.id}
                              environmentId={props.environmentId}
                              attachment={attachment}
                              onPressPreview={props.onPressPreview}
                              onPlaybackStart={props.onPlaybackStart}
                            />
                          ) : (
                            <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                          );
                        })}
                      </View>
                    ) : null}
                    {replyPreview}
                    {presentation.text.trim().length > 0 ? (
                      <MarkdownImageAvailableWidthContext
                        value={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
                      >
                        {!isInlineReply && props.messageActions.editing?.id === message.id ? (
                          <InlineMessageEditor
                            key={message.id}
                            initialText={extractVoiceFileContext(message.text).text}
                            available={props.messageActions.available}
                            onSave={props.messageActions.onSave}
                            onClose={props.messageActions.onCloseEditor}
                          />
                        ) : props.findQuery ? (
                          renderFindText(entry)
                        ) : (
                          <UserMessageContent
                            text={renderedText}
                            environmentId={props.environmentId}
                            context={message.context}
                            markdownStyles={styles}
                            reviewCommentColors={props.reviewCommentColors}
                            skills={props.skills}
                            linkHandlers={props.markdownLinkHandlers}
                            renderImage={props.renderMarkdownImage}
                          />
                        )}
                      </MarkdownImageAvailableWidthContext>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
            {bubbleBodyVisible ? (
              <View className="mt-1 flex-row items-center justify-end gap-1 pr-0.5">
                {foldRowId !== null && message.senderThreadId ? (
                  <OpenSenderThreadButton
                    environmentId={props.environmentId}
                    senderThreadId={message.senderThreadId}
                  />
                ) : null}
                {intentBadge ? (
                  <View
                    accessible
                    accessibilityLabel={intentBadge.accessibilityLabel}
                    className="flex-row items-center gap-1"
                  >
                    <SymbolView name="arrow.uturn.forward" size={12} tintColor={iconSubtleColor} />
                    <Text className="font-t3-medium text-xs text-foreground-secondary">
                      {intentBadge.label}
                    </Text>
                  </View>
                ) : null}
                {intentBadge ? (
                  <Text
                    accessible={false}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    className="font-t3-medium text-xs text-foreground-secondary"
                  >
                    ·
                  </Text>
                ) : null}
                <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
                  {entry.pendingMessage && !entry.acknowledged
                    ? currentInterfaceTranslator().message("mobile.thread.pending")
                    : timestampLabel}
                </Text>
                {props.onEditPendingMessage !== null &&
                entry.pendingMessage &&
                !entry.acknowledged &&
                !entry.pendingMessage.creation &&
                entry.pendingMessage.messageId !== props.dispatchingMessageId ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={currentInterfaceTranslator().message(
                      "mobile.ui.editPendingMessage",
                    )}
                    hitSlop={8}
                    className="size-7 items-center justify-center"
                    onPress={() => {
                      if (entry.pendingMessage && props.onEditPendingMessage) {
                        props.onEditPendingMessage(entry.pendingMessage);
                      }
                    }}
                  >
                    <SymbolView name="pencil" size={14} tintColor={iconSubtleColor} />
                  </Pressable>
                ) : null}
                {!entry.pendingMessage ? (
                  <TimelineMessageMenu message={message} actions={props.messageActions} />
                ) : null}
                {!entry.pendingMessage ? (
                  <ThreadMessageReplyAction
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    currentReply={props.currentReply}
                    message={message}
                    tintColor={iconSubtleColor}
                  />
                ) : null}
                {!entry.pendingMessage &&
                !isInlineReply &&
                props.retryAction?.messageId === message.id ? (
                  <RetryMessageButton action={props.retryAction} tintColor={iconSubtleColor} />
                ) : null}
                {!entry.pendingMessage &&
                !isInlineReply &&
                props.forkAction &&
                message.visibility !== "local" ? (
                  <ThreadForkButton
                    boundary={{ kind: "message", messageId: message.id }}
                    action={props.forkAction}
                    buttonSize={props.replyActionSize.button}
                    iconSize={props.replyActionSize.icon}
                  />
                ) : null}
                {presentation.text.trim().length > 0 ? (
                  <UserMessageCopyButton
                    text={presentation.text}
                    onCopy={
                      message.context && presentation.attribution !== "guest"
                        ? () =>
                            writeComposerContextClipboard(message.text, {
                              version: 1,
                              source: { environmentId: props.environmentId, messageId: message.id },
                              records: message.context!.records,
                            })
                        : undefined
                    }
                    tintColor={iconSubtleColor}
                  />
                ) : null}
              </View>
            ) : null}
            <TimelinePullRequestCards
              markdown={renderedText}
              environmentId={props.environmentId}
              actions={props.pullRequestLinks}
              onOpen={props.onOpenPullRequest}
            />
            {!isInlineReply &&
              props.replyTopics
                .get(message.id)
                ?.map((topic) => (
                  <MessageReplyTopicStatus
                    key={topic.threadId}
                    environmentId={props.environmentId}
                    topic={topic}
                  />
                ))}
          </Animated.View>
        </ThreadMessageReplyGesture>
      );
    }

    if (renderedText.trim().length === 0 && attachments.length === 0) {
      return null;
    }

    const changedFiles = props.changedFilesByMessage.get(entry.id);
    // Intermediate answers show only this menu, so it carries every action the message allows.
    const assistantMenu = (
      <TimelineMessageMenu
        message={message}
        actions={props.messageActions}
        reply={{
          environmentId: props.environmentId,
          threadId: props.threadId,
          currentReply: props.currentReply,
          message,
        }}
        copyText={renderedText}
        {...(!isInlineReply && props.forkAction
          ? {
              fork: {
                action: props.forkAction,
                boundary: { kind: "message" as const, messageId: message.id },
              },
            }
          : {})}
      />
    );
    return (
      <ThreadMessageReplyGesture
        environmentId={props.environmentId}
        threadId={props.threadId}
        currentReply={props.currentReply}
        message={message}
      >
        <Animated.View
          className={cn(
            showAssistantMeta && !(message.runId && props.failedRunIds.has(message.runId))
              ? "mb-5 px-1"
              : "mb-1 px-1",
            hasWideBlock && "w-full",
          )}
          style={
            props.betterChat
              ? {
                  borderRadius: 25,
                  borderTopLeftRadius: 12,
                  // Both axes are named: the row's own `px-1` outranks a bare `padding`.
                  paddingHorizontal: BETTER_CHAT_BUBBLE_HORIZONTAL_PADDING,
                  paddingVertical: 12,
                }
              : undefined
          }
        >
          {props.betterChat ? (
            // The surface alone paints the bubble so its entrance can fade separately from the text.
            <ChatPresentationMotion
              motionId={`surface:${entry.id}`}
              pointerEvents="none"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={StyleSheet.absoluteFill}
            >
              <ChatBubbleSurface color={props.assistantBubbleColor} />
            </ChatPresentationMotion>
          ) : null}
          {replyPreview}
          {message.reasoning?.length ? (
            <View className="mb-3">{renderInlineTraces(message.reasoning)}</View>
          ) : null}
          {renderedText.trim().length > 0 ? (
            <MarkdownImageAvailableWidthContext value={props.markdownContentWidth}>
              {!isInlineReply && props.messageActions.editing?.id === message.id ? (
                <InlineMessageEditor
                  key={message.id}
                  initialText={extractVoiceFileContext(message.text).text}
                  available={props.messageActions.available}
                  onSave={props.messageActions.onSave}
                  onClose={props.messageActions.onCloseEditor}
                />
              ) : props.findQuery ? (
                renderFindText(entry)
              ) : (
                <AssistantMarkdownContent
                  onSelectionAction={(selection, action) =>
                    props.onQuoteSelection(message, selection, action)
                  }
                  markdown={renderedText}
                  environmentId={props.environmentId}
                  markdownStyles={styles}
                  linkHandlers={props.markdownLinkHandlers}
                  onUseArtifactTemplate={props.onUseArtifactTemplate}
                  renderImage={props.renderMarkdownImage}
                  skills={props.skills}
                />
              )}
            </MarkdownImageAvailableWidthContext>
          ) : null}
          <MessageAttachmentList
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
          {changedFiles && props.onOpenTurnDiff ? (
            <ChangedFilesSummary
              checkpoint={changedFiles}
              expanded={props.expandedCheckpointRefs.has(changedFiles.checkpointRef)}
              onToggle={() => props.onToggleCheckpoint(entry.id, changedFiles)}
              onOpenReview={(path) => props.onOpenTurnDiff?.(changedFiles, path)}
            />
          ) : showAssistantMeta && message.checkpointSummary && props.onOpenTurnDiff ? (
            <TurnDiffStat
              checkpoint={message.checkpointSummary}
              onOpenTurnDiff={props.onOpenTurnDiff}
            />
          ) : null}
          {showAssistantMeta ||
          showResponseMetrics ||
          (props.messageActions.canEdit(message) && !message.streaming) ? (
            <View className="mt-1 flex-row flex-wrap items-center gap-1">
              {!showAssistantMeta ? assistantMenu : null}
              {showAssistantMeta ? (
                <>
                  {assistantMenu}
                  <ThreadMessageReplyAction
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    currentReply={props.currentReply}
                    message={message}
                    tintColor={iconSubtleColor}
                  />
                  <CopyTextButton
                    accessibilityLabel={currentInterfaceTranslator().message(
                      "mobile.thread.copyMessage",
                    )}
                    text={renderedText}
                    tintColor={iconSubtleColor}
                    buttonSize={props.replyActionSize.button}
                    iconSize={props.replyActionSize.icon}
                  />
                  {!isInlineReply &&
                    (props.forkAction ? (
                      <ThreadForkButton
                        boundary={{ kind: "message", messageId: message.id }}
                        action={props.forkAction}
                        buttonSize={props.replyActionSize.button}
                        iconSize={props.replyActionSize.icon}
                      />
                    ) : message.projectedItem ? (
                      <AssistantForkButton
                        environmentId={props.environmentId}
                        iconColor={iconSubtleColor}
                        buttonSize={props.replyActionSize.button}
                        iconSize={props.replyActionSize.icon}
                        projectedItem={message.projectedItem}
                        sourceTitle={props.threadTitle}
                      />
                    ) : null)}
                </>
              ) : null}
              <ResponseMetricsDetails
                snapshot={message.runId ? (props.responseMetrics.get(message.runId) ?? null) : null}
                message={message}
              />
              {showAssistantMeta ? (
                <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
                  {timestampLabel}
                </Text>
              ) : null}
            </View>
          ) : null}
          <TimelinePullRequestCards
            markdown={renderedText}
            environmentId={props.environmentId}
            actions={props.pullRequestLinks}
            onOpen={props.onOpenPullRequest}
          />
          {!isInlineReply &&
            props.replyTopics
              .get(message.id)
              ?.map((topic) => (
                <MessageReplyTopicStatus
                  key={topic.threadId}
                  environmentId={props.environmentId}
                  topic={topic}
                />
              ))}
        </Animated.View>
      </ThreadMessageReplyGesture>
    );
  }

  if (isReasoningActivityGroup(entry)) {
    return entry.activities[0]?.groupedToolDetail
      ? renderTraceDetails(entry.activities)
      : renderInlineTraces(entry.activities);
  }
  return renderWorkLog(entry.activities, entry.continuesWorkLog);
}

function isReasoningActivityGroup(entry: Extract<ThreadFeedEntry, { type: "activity-group" }>) {
  return entry.activities.every((activity) => activity.projectedItem.item.type === "reasoning");
}

function TurnDiffStat(props: {
  readonly checkpoint: ThreadCheckpointSummary;
  readonly onOpenTurnDiff: (checkpoint: ThreadCheckpointSummary) => void;
}) {
  const { files } = props.checkpoint;
  const additions = files.reduce((total, file) => total + file.additions, 0);
  const deletions = files.reduce((total, file) => total + file.deletions, 0);
  const fileCountLabel = `${files.length} file${files.length === 1 ? "" : "s"} changed`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Review ${fileCountLabel}, ${additions} additions, ${deletions} deletions`}
      onPress={() => props.onOpenTurnDiff(props.checkpoint)}
      className="min-h-11 shrink-0 flex-row items-center gap-2 px-2 active:bg-subtle"
    >
      <Text className="font-t3-medium text-xs tabular-nums text-adaptive-emerald-700-300">
        +{formatDiffCount(additions)}
      </Text>
      <Text className="font-t3-medium text-xs tabular-nums text-adaptive-rose-700-300">
        −{formatDiffCount(deletions)}
      </Text>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-foreground-muted" />
    </Pressable>
  );
}

type UserMessageContentProps = {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly context?: OrchestrationMessageContext;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
};

function UserMessageContent(props: UserMessageContentProps) {
  const translator = useMobileInterfaceTranslator();
  const [selected, setSelected] = useState<{ contextId: string; label: string } | null>(null);
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const { selectedThread } = useThreadSelection();
  const liveText = useLiveThreadLinkLabels(props.text, props.environmentId);
  const threadIcons = useThreadChipIcons(props.environmentId, liveText, props.context?.records);
  const text = replaceComposerContextReferences(liveText, (ref) => {
    const available = props.context?.records.some((record) => record.contextId === ref.contextId);
    return `[${ref.label}${available ? "" : " (unavailable)"}](t3-context://v1/${ref.kind}/${ref.contextId})`;
  });
  const onLinkPress = (href: string) => {
    const reference = parseComposerContextHref(href);
    if (!reference) return props.linkHandlers.onLinkPress?.(href);
    const record = props.context?.records.find(
      (record) => record.contextId === reference.contextId,
    );
    if (record?.kind === "mention" && "path" in record) {
      props.linkHandlers.onLinkPress?.(record.path);
      return;
    }
    if (record?.kind === "thread" && "threadId" in record) {
      openLinkedThread({
        environmentId: String(record.environmentId),
        threadId: String(record.threadId),
      });
      return;
    }
    const document = composerDocumentAttachmentRecord(record);
    if (document) {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
        attachmentId: document.attachmentId,
        name: document.name,
        mimeType: document.mimeType,
        sizeBytes: String(document.sizeBytes),
      });
      return;
    }
    setSelected({
      contextId: reference.contextId,
      label: record?.label ?? translator.message("mobile.ui.contextUnavailable"),
    });
  };
  return (
    <>
      <UserMessageMarkdownContent
        {...props}
        text={text}
        linkHandlers={{
          ...props.linkHandlers,
          onLinkPress,
          fileContextMenu: (href) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.fileContextMenu(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            return {
              title: record?.label ?? translator.message("mobile.ui.contextUnavailable"),
              actions: [
                { id: "open-context", title: translator.message("mobile.ui.openContext") },
                {
                  id: "copy-context",
                  title: translator.message("mobile.ui.copyContext"),
                  disabled: !record,
                },
              ],
            };
          },
          onFileContextMenuAction: (href, actionId) => {
            const reference = parseComposerContextHref(href);
            if (!reference) return props.linkHandlers.onFileContextMenuAction(href, actionId);
            if (actionId === "open-context") return onLinkPress(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            if (actionId === "copy-context" && record) {
              void writeComposerContextClipboard(
                formatComposerContextReference({
                  ...reference,
                  label: record.label,
                }),
                {
                  version: 1,
                  source: { environmentId: props.environmentId },
                  records: [record],
                },
              )
                .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
                .catch(() => {
                  Dialog.alert(
                    translator.message("mobile.ui.couldNotCopyContext"),
                    translator.message("mobile.ui.tryCopyingThisContextAgain"),
                  );
                });
            }
          },
          linkCustomization: (href) =>
            withChipIcon(
              enrichedContextLinkCustomization(href, props.context?.records ?? []) ??
                props.linkHandlers.linkCustomization?.(href),
              threadIcons.get(href),
            ),
        }}
      />
      {selected ? (
        <ComposerContextSheet
          label={selected.label}
          environmentId={props.environmentId}
          records={props.context?.records}
          record={props.context?.records.find((record) => record.contextId === selected.contextId)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function UserMessageMarkdownContent(props: UserMessageContentProps) {
  const text = props.text;
  const segments = parseReviewCommentMessageSegments(text);
  const hasReviewComment = segments.some((segment) => segment.kind === "review-comment");
  const contextClipboardFragment = props.context
    ? (encodeComposerContextFragment({
        version: 1,
        source: { environmentId: props.environmentId },
        records: props.context.records,
      }) ?? undefined)
    : undefined;
  if (!hasReviewComment) {
    return (
      <SelectableMarkdownText
        markdown={text}
        contextClipboardFragment={contextClipboardFragment}
        skills={props.skills}
        textStyle={props.markdownStyles.nativeTextStyle}
        preserveSoftBreaks
        {...props.linkHandlers}
        renderImage={props.renderImage}
      />
    );
  }

  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }

        const text = segment.text.trim();
        if (text.length === 0) {
          return null;
        }

        return (
          <SelectableMarkdownText
            key={segment.id}
            markdown={text}
            contextClipboardFragment={contextClipboardFragment}
            skills={props.skills}
            textStyle={props.markdownStyles.nativeTextStyle}
            preserveSoftBreaks
            {...props.linkHandlers}
            renderImage={props.renderImage}
          />
        );
      })}
    </View>
  );
}

function ThreadFeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-t3-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

// A hook's return value is frozen to the compiler, so ThreadFeed's later
// hooks can't drag this derivation into an uncached scope.
function useThreadFeedPresentation(
  props: ThreadFeedProps,
  expandedTurnIds: ReadonlySet<RunId>,
  expandedWorkGroups: Record<string, boolean>,
  reasoningDisplayMode: ReasoningDisplayMode,
) {
  const [feedCache] = useState(createThreadFeedCache);
  const [reasoningCache] = useState(createThreadReasoningCache);
  const feed = useMemo(
    () => presentThreadReasoning(props.feed, reasoningDisplayMode, reasoningCache),
    [props.feed, reasoningDisplayMode, reasoningCache],
  );
  const reasoningGroups = useMemo(
    () =>
      reasoningDisplayMode === "working"
        ? workingReasoningGroups(feed)
        : new Map<string, ReadonlyArray<ThreadFeedActivity>>(),
    [feed, reasoningDisplayMode],
  );
  const presented = appendPendingThreadMessages(
    deriveThreadFeedPresentation(
      feed,
      props.latestRun,
      expandedTurnIds,
      new Set(
        Object.entries(expandedWorkGroups)
          .filter(([groupId, expanded]) => expanded && !reasoningGroups.has(groupId))
          .map(([groupId]) => groupId),
      ),
      props.activeWorkStartedAt,
      props.runlessWorkActive ?? false,
      feedCache,
    ),
    props.feed,
    props.queuedMessages,
  );
  return { feed: presented, reasoningGroups };
}

export const ThreadFeed = memo(function ThreadFeed({
  ref,
  ...props
}: ThreadFeedProps & { readonly ref?: Ref<ThreadFeedHandle> }) {
  const translator = useMobileInterfaceTranslator();
  const { listRef, onEndFollowEnabledChange, onHeaderMaterialVisibilityChange } = props;
  const workflowOpening = useWorkflowOpening(props.detailRef);
  const guestShare = useThreadGuestShare(props.detailRef);
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  const openPullRequestInApp = useOpenPullRequest();
  const pullRequestLinks = useTimelinePullRequestLinks(props.environmentId, props.threadId);
  const openPullRequest = (url: string) => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const inApp =
      (AsyncResult.isSuccess(preferences)
        ? preferences.value.pullRequestLinksOpenInApp
        : undefined) ?? MOBILE_CLIENT_PREFERENCE_DEFAULTS.pullRequestLinksOpenInApp;
    return inApp ? openPullRequestInApp(url) : tryOpenExternalUrl(url, "pull-request");
  };
  const canRunTerminal = useAtomValue(terminalEnvironment.open.permissionAtom(props.environmentId));
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const gitWorkbenchEnabled = mobileGitWorkbenchCanActivate(
    useMobileGitWorkbenchAvailability({
      environmentId: props.environmentId,
      threadId: props.threadId,
    }),
  );
  const onOpenTurnDiff = useCallback(
    (checkpoint: ThreadCheckpointSummary, filePath?: string) => {
      if (!gitWorkbenchEnabled) return;
      setReviewSelectedSectionId(
        scopedThreadKey(props.environmentId, props.threadId),
        getReviewSectionIdForCheckpoint(checkpoint),
      );
      navigation.navigate("ThreadReview", {
        environmentId: props.environmentId,
        threadId: props.threadId,
        filePath,
        revision: checkpoint.checkpointTurnCount,
        toolItemId: undefined,
        toolSourceThreadId: undefined,
        toolRevision: undefined,
      });
    },
    [navigation, props.environmentId, props.threadId, gitWorkbenchEnabled],
  );
  const onOpenToolDiff = gitWorkbenchEnabled
    ? (target: TimelineToolDiffTarget & { readonly filePath: string }) =>
        navigation.navigate("ThreadReview", {
          environmentId: props.environmentId,
          threadId: props.threadId,
          filePath: target.filePath,
          toolSourceThreadId: target.threadId,
          toolItemId: target.itemId,
          toolRevision: target.revision,
        })
    : undefined;
  const { themeAppearance, chatPresentation } = useAppearancePreferences();
  const selectedProjection = useSelectedThreadProjection();
  const replyTopics = useTimelineReplyTopics(props.environmentId, props.threadId);
  const inlineReplyMessageIds = useMemo(
    () => new Set(props.inlineReplyFeed?.map((entry) => entry.id)),
    [props.inlineReplyFeed],
  );
  const timelineFeed = useMemo(
    () => mergeReplyFeed(props.feed, props.inlineReplyFeed),
    [props.feed, props.inlineReplyFeed],
  );
  const messageActions = useTimelineMessageActions({
    environmentId: props.environmentId,
    threadId: props.threadId,
    projection: selectedProjection?.projection ?? null,
    busy:
      threadFeedRunIsUnsettled(props.latestRun) ||
      props.runlessWorkActive === true ||
      props.queuedMessages.length > 0,
  });
  const threadControl = useAtomValue(
    timelineControlAtom(scopedThreadKey(props.environmentId, props.threadId)),
  );
  const [lastControl, setLastControl] = useState(threadControl);
  const [findOpen, setFindOpen] = useState(false);
  const [jumpListOpen, setJumpListOpen] = useState(false);
  if (lastControl !== threadControl) {
    setLastControl(threadControl);
    if (threadControl?.action === "find") setFindOpen(true);
    if (threadControl?.action === "jump-list") setJumpListOpen(true);
  }
  const isFocused = useIsFocused();
  useHardwareKeyboardCommand(
    "focusSearch",
    useCallback(() => {
      if (!isFocused) return false;
      setFindOpen(true);
      return true;
    }, [isFocused]),
  );
  const [findQuery, setFindQuery] = useState("");
  const [selectedFindMatch, setSelectedFindMatch] = useState<ThreadFindMatch | null>(null);
  const [findIndex] = useState(createThreadFindIndex);
  const findMatches = useMemo(
    () => findIndex(timelineFeed, findOpen ? findQuery : ""),
    [timelineFeed, findOpen, findQuery, findIndex],
  );
  const activeFindIndex = reconcileFindMatchIndex(findMatches, selectedFindMatch);
  const activeFindMatch = findMatches[activeFindIndex] ?? null;
  const findJumpKey =
    findOpen && activeFindMatch
      ? JSON.stringify([findQuery, activeFindMatch.entryId, activeFindMatch.start])
      : null;
  const [landedFindKey, setLandedFindKey] = useState<string | null>(null);
  const findLineOffsets = useRef(new Map<string, number>());
  const preciseFindKey = useRef<string | null>(null);
  const [localJumpId, setLocalJumpId] = useState<string | null>(null);
  const [commentCitation, setCommentCitation] = useState<AssistantCitation | null>(null);
  const insertQuote = (citation: AssistantCitation) => {
    const key = scopedThreadKey(props.environmentId, props.threadId);
    insertComposerDraftText(
      key,
      `${serializeAssistantCitation(citation)} `,
      captureComposerDraftInsertion(key),
    );
  };
  const onQuoteSelection: Parameters<typeof renderFeedEntry>[1]["onQuoteSelection"] = (
    message,
    selected,
    action,
  ) => {
    const citation = buildAssistantQuote({
      environmentId: props.environmentId,
      threadId: message.sourceThreadId,
      messageId: message.id,
      markdown: message.text,
      text: selected.text,
      start: selected.selection.start,
      selectionMarkdown: selected.markdown,
    });
    if (!citation) {
      Dialog.alert(translator.message("mobile.timeline.quoteUnavailable"));
      return;
    }
    if (action === "comment") setCommentCitation(citation);
    else insertQuote(citation);
  };
  const requestedFindHistory = useRef<string | null>(null);
  const historyGrowthKey = `${findQuery}:${timelineFeed[0]?.id}:${timelineFeed.length}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pages the server history while searching so matches include rows outside the mounted window
  useEffect(() => {
    if (
      !findOpen ||
      !findQuery ||
      !props.historyControls?.hasMoreHistory ||
      props.historyControls.loading ||
      props.historyControls.error ||
      requestedFindHistory.current === historyGrowthKey
    )
      return;
    requestedFindHistory.current = historyGrowthKey;
    props.historyControls.onLoadEarlier();
  }, [findOpen, findQuery, props.historyControls, historyGrowthKey]);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const timestampFormat =
    (AsyncResult.isSuccess(preferences) ? preferences.value.timestampFormat : undefined) ??
    MOBILE_CLIENT_PREFERENCE_DEFAULTS.timestampFormat;
  const reasoningDisplayMode = resolveMobileReasoningDisplayMode(
    AsyncResult.isSuccess(preferences) ? preferences.value.betterT3Device : undefined,
  );
  const reasoningDialogScope = JSON.stringify([
    props.environmentId,
    props.threadId,
    reasoningDisplayMode,
  ]);
  const [reasoningDialog, setReasoningDialog] = useState<{ scope: string; groupId: string } | null>(
    null,
  );
  if (reasoningDialog !== null && reasoningDialog.scope !== reasoningDialogScope)
    setReasoningDialog(null);
  const projectedRuns = selectedProjection?.projection.runs;
  const projectedProviderTurns = selectedProjection?.projection.providerTurns;
  const projectedTurnItems = selectedProjection?.projection.turnItems;
  const projectedThreadId = selectedProjection?.projection.thread.id;
  const responseMetrics = useMemo(
    () =>
      projectedThreadId === props.threadId &&
      (!AsyncResult.isSuccess(preferences) || preferences.value.responseMetricsEnabled !== false)
        ? selectV2ResponseMetrics({
            runs: projectedRuns ?? [],
            providerTurns: projectedProviderTurns ?? [],
            turnItems: projectedTurnItems ?? [],
          })
        : new Map<RunId, ResponseMetrics>(),
    [
      projectedRuns,
      projectedProviderTurns,
      projectedTurnItems,
      projectedThreadId,
      props.threadId,
      preferences,
    ],
  );
  const betterChat = chatPresentation.variant === "better-t3";
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  const disclosureAnchorKeyRef = useRef<string | null>(null);
  const userScrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headerMaterialVisibleRef = useRef(false);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { appearance } = useAppearancePreferences();
  const workRowSizing = deriveThreadWorkLogSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    props.layoutVariant === "split" ? 0 : windowWidth,
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(0);
  const [disclosureToggleSettling, setDisclosureToggleSettling] = useState(false);
  // LegendList's geometric follow threshold can reclaim users reading history when streamed rows grow.
  const [endFollowEnabled, setEndFollowEnabled] = useState(true);
  const endFollowEnabledRef = useRef(true);
  // Only user scrolls from drag through momentum break follow; ignore MVCP and programmatic adjustments.
  const userScrollSessionRef = useRef(false);
  const setEndFollow = (enabled: boolean) => {
    if (endFollowEnabledRef.current === enabled) {
      return;
    }
    endFollowEnabledRef.current = enabled;
    setEndFollowEnabled(enabled);
    onEndFollowEnabledChange?.(enabled);
  };
  const transitionEndFollow = (event: ThreadFeedLiveFollowEvent) => {
    setEndFollow(resolveThreadFeedLiveFollow(endFollowEnabledRef.current, event));
  };
  // Capture the reader's anchor before width reflow; LegendList thresholds see only new geometry.
  // iOS preserves it during re-measures. Android restores after because following disables MVCP.
  // undefined means no reflow; null means reflow with nothing to restore.
  const reflowAnchorRef = useRef<ThreadFeedReflowAnchor | null | undefined>(undefined);
  const reflowAnchorsSizeChanges = Platform.OS === "ios";
  const [reflowFollowsEnd, setReflowFollowsEnd] = useState(false);
  const reflowSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listHeaderSizeRef = useRef(0);
  const loadedListKeyRef = useRef<string | null>(null);
  const cancelReflow = () => {
    if (reflowAnchorRef.current === undefined) return;
    reflowAnchorRef.current = undefined;
    setReflowFollowsEnd(false);
  };
  const [interactionState, setInteractionState] = useState<{
    readonly copiedRowId: string | null;
    readonly expandedWorkGroups: Record<string, boolean>;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly expandedTurnIds: ReadonlySet<RunId>;
  }>({
    copiedRowId: null,
    expandedWorkGroups: {},
    expandedWorkRows: {},
    expandedTurnIds: new Set(),
  });
  const { copiedRowId, expandedWorkGroups, expandedWorkRows, expandedTurnIds } = interactionState;
  const markdownLinkRequest = useRef<AbortController | null>(null);
  const onInlinePlaybackStart = () => {
    markdownLinkRequest.current?.abort();
  };
  useFocusEffect(useCallback(() => () => markdownLinkRequest.current?.abort(), []));
  // A preview belongs to the thread and presentation it was opened from: a change closes it and
  // aborts a pending lookup.
  const markdownLinkScope = JSON.stringify([
    props.environmentId,
    props.threadId,
    props.contentPresentation.kind,
  ]);
  // oxlint-disable-next-line react/exhaustive-effect-dependencies, t3code/no-unreasoned-state-sync -- A scope change (thread or presentation) aborts the pending link lookup opened from the old scope.
  useLayoutEffect(() => () => markdownLinkRequest.current?.abort(), [markdownLinkScope]);
  const [preview, setPreview] = useState<{
    readonly scope: string;
    readonly file: FilePreviewSource | null;
    readonly video: VideoPreviewSource | null;
  } | null>(null);
  if (preview !== null && preview.scope !== markdownLinkScope) setPreview(null);
  const expandedFile = preview?.scope === markdownLinkScope ? preview.file : null;
  const expandedVideo = preview?.scope === markdownLinkScope ? preview.video : null;
  const openPreview = (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === scope ? current : null;
      return {
        scope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const closeFilePreview = () =>
    setPreview((current) => (current === null ? null : { ...current, file: null }));
  const closeVideoPreview = () =>
    setPreview((current) => (current === null ? null : { ...current, video: null }));
  const fileShareSourceIdentifier = useId();
  const shareFileChip = useFileChipShare(
    props.environmentId,
    props.threadId,
    fileShareSourceIdentifier,
  );
  const horizontalPadding = props.layoutVariant === "split" ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const userBubbleMaxWidth = contentWidth * 0.85;
  const markdownContentWidth = Math.max(
    0,
    contentWidth -
      (betterChat ? BETTER_CHAT_BUBBLE_HORIZONTAL_PADDING : ASSISTANT_ROW_HORIZONTAL_PADDING) * 2,
  );
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.85), contentWidth);
  const insets = useSafeAreaInsets();
  const topContentInset = props.contentTopInset ?? insets.top + IOS_NAV_BAR_HEIGHT;
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  const initialContentInset = deriveThreadFeedInitialContentInset({
    platform: Platform.OS,
    usesNativeAutomaticInsets,
    bottomContentInset,
  });
  // LegendList cannot see UIKit's adjustedContentInset; include header height in anchor offsets.
  const navigationHeaderHeight = useContext(HeaderHeightContext);
  const anchorTopInset = usesNativeAutomaticInsets
    ? (navigationHeaderHeight ?? insets.top + IOS_NAV_BAR_HEIGHT)
    : topContentInset;

  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } =
    useAndroidControlSizing();
  const replyActionSize = useMemo(
    () =>
      Platform.OS === "android"
        ? { button: androidButtonSize, icon: androidIconSize }
        : { button: 28, icon: 13 },
    [androidButtonSize, androidIconSize],
  );
  const screenColor = theme["--color-screen"];
  const userBubbleColor = theme["--color-user-bubble"];
  const openSkillInstructions = (path: string) => {
    void Haptics.selectionAsync();
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(path),
    });
  };
  const resolveLinkedThread = (href: string) => {
    const link = parseThreadLinkHref(href);
    if (!link) return null;
    const resolved = resolveThreadLink(
      (atom) => appAtomRegistry.get(atom),
      link,
      props.environmentId,
    );
    if (resolved !== null || link.environmentId !== null) return resolved;
    // A v1 link names no environment, so it falls back to this message's.
    return scopeThreadRef(props.environmentId, link.threadId);
  };
  const onMarkdownLinkPress = (href: string, imageEmbed = false) => {
    markdownLinkRequest.current?.abort();
    const request = new AbortController();
    markdownLinkRequest.current = request;
    const citation = parseAssistantCitationHref(href);
    if (citation) {
      requestThreadMessageJump(
        scopedThreadKey(citation.environmentId, citation.threadId),
        citation.messageId,
      );
      if (citation.environmentId !== props.environmentId || citation.threadId !== props.threadId)
        openLinkedThread({ environmentId: citation.environmentId, threadId: citation.threadId });
      return;
    }
    const skill = enrichedSkillReference(href, props.skills);
    if (skill) {
      const instructionsPath = enrichedSkillInstructionsPath(skill);
      if (instructionsPath) openSkillInstructions(instructionsPath);
      return;
    }
    if (parseThreadLinkHref(href)) {
      const target = resolveLinkedThread(href);
      if (target) {
        openLinkedThread({
          environmentId: String(target.environmentId),
          threadId: String(target.threadId),
        });
      }
      return;
    }
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed,
    });
    if (media && media.kind !== "file") {
      void Haptics.selectionAsync();
      const scope = markdownLinkScope;
      const openMediaPreview = () => {
        if (request.signal.aborted) return;
        openPreview(
          scope,
          media.kind === "video" ? { video: media.source } : { file: media.source },
        );
      };
      const resource = "resource" in media.source ? media.source.resource : null;
      const mediaPath = resource && "path" in resource ? resource.path : null;
      if (
        typeof mediaPath === "string" &&
        readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
      ) {
        void executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.fileMetadata({
            environmentId: props.environmentId,
            input: { path: mediaPath },
          }),
          { signal: request.signal, reportFailure: false, reportDefect: false },
        ).then((result) => {
          if (request.signal.aborted) return;
          if (result._tag === "Success" && result.value?.kind === "directory") {
            navigation.navigate("ThreadFile", {
              environmentId: String(props.environmentId),
              threadId: String(props.threadId),
              path: fileRoutePathSegments(mediaPath),
            });
          } else openMediaPreview();
        }, openMediaPreview);
      } else openMediaPreview();
      return;
    }

    const presentation = resolveMarkdownLinkPresentation(href);
    if (presentation.kind === "file") {
      const path = resolveFileLinkPath(props.workspaceRoot, presentation.path);
      if (path === null) return;
      const relativePath = resolveWorkspaceRelativeFilePath(props.workspaceRoot, path);
      const openAt = (target: string) => {
        if (request.signal.aborted) return;
        void Haptics.selectionAsync();
        navigation.navigate("ThreadFile", {
          environmentId: String(props.environmentId),
          threadId: String(props.threadId),
          path: fileRoutePathSegments(target),
          ...(presentation.line ? { line: String(presentation.line) } : {}),
        });
      };
      if (
        props.workspaceRoot &&
        relativePath &&
        !/[\\/]$/.test(presentation.path) &&
        needsWorkspaceBasenameLookup(relativePath) &&
        readEnvironmentScope(props.environmentId, AuthFilesystemReadScope)
      ) {
        const originalPath = resolveWorkspaceFilePath(props.workspaceRoot, relativePath);
        void executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.searchEntries({
            environmentId: props.environmentId,
            input: {
              cwd: props.workspaceRoot,
              query: relativePath,
              kind: "file",
              limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
            },
          }),
          { signal: request.signal, reportFailure: false, reportDefect: false },
        ).then(
          (result) => {
            const match =
              result._tag === "Success"
                ? pickWorkspaceBasenameMatch(relativePath, result.value.entries)
                : null;
            if (!match || match === relativePath) {
              openAt(relativePath);
              return;
            }
            if (request.signal.aborted) return;
            void executeAtomQuery(
              appAtomRegistry,
              projectEnvironment.fileMetadata({
                environmentId: props.environmentId,
                input: { path: originalPath },
              }),
              { signal: request.signal, reportFailure: false, reportDefect: false },
            ).then(
              (metadata) =>
                openAt(
                  metadata._tag === "Success" && metadata.value?.kind !== "directory"
                    ? match
                    : relativePath,
                ),
              () => openAt(relativePath),
            );
          },
          () => openAt(relativePath),
        );
      } else openAt(relativePath ?? path);
      return;
    }

    if (presentation.href) {
      if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
        openPreview(markdownLinkScope, {
          file: { kind: "pdf", uri: presentation.href, name: "Document.pdf" },
        });
        return;
      }
      void openPullRequest(presentation.href);
    }
  };
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: props.workspaceRoot ?? null,
  });
  const markdownLinkHandlers: MarkdownLinkHandlers = {
    onRunCommand:
      canRunTerminal && props.workspaceRoot
        ? (command) => {
            const terminalId = `timeline-${uuidv4()}`;
            const thread = appAtomRegistry.get(
              environmentThreadShells.threadShellAtom(
                scopeThreadRef(props.environmentId, props.threadId),
              ),
            );
            stagePendingTerminalLaunch({
              target: { environmentId: props.environmentId, threadId: props.threadId, terminalId },
              launch: {
                cwd: props.workspaceRoot!,
                worktreePath: thread?.worktreePath ?? null,
                initialInput: `${command}\r`,
              },
            });
            navigation.navigate("ThreadTerminal", {
              environmentId: props.environmentId,
              threadId: props.threadId,
              terminalId,
            });
          }
        : undefined,
    onAction: (prompt) => {
      const key = scopedThreadKey(props.environmentId, props.threadId);
      insertComposerDraftText(key, `\n\n${prompt}\n`, captureComposerDraftInsertion(key));
    },
    fileEmbedLabel: (href, standalone) =>
      markdownFileEmbedLabel(
        href,
        {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
        },
        standalone,
      ),
    onLinkPress: onMarkdownLinkPress,
    linkCustomization: (href) => {
      const citation = parseAssistantCitationHref(href);
      return citation
        ? { label: `❝ ${assistantCitationLabel(citation)}`, chip: { tintsIcon: true } }
        : enrichedThreadLinkCustomization(href);
    },
    onImagePress: (href) => onMarkdownLinkPress(href, true),
    resolveImageSource,
    fileContextMenu: (href) => {
      const prActions = pullRequestLinks.actions(href);
      if (prActions.length)
        return {
          title: href,
          actions: [
            { id: "open-pr", title: translator.message("mobile.ui.openLink") },
            ...prActions,
          ],
        };
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        return {
          title: enrichedSkillDisplayName(skill),
          actions: [
            {
              id: "open-skill",
              title: translator.message("mobile.ui.viewInstructions"),
              disabled: !enrichedSkillInstructionsPath(skill),
            },
            { id: "copy-skill", title: translator.message("mobile.ui.copySkill") },
          ],
        };
      }
      const thread = resolveLinkedThread(href);
      if (thread) {
        return {
          title:
            appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ??
            translator.message("mobile.thread.settings.thread"),
          actions: [
            { id: "open-thread", title: translator.message("mobile.ui.openThread") },
            { id: "copy-thread-link", title: translator.message("chat.composer.copyLink") },
          ],
        };
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot);
      return target ? fileChipMenu(target) : undefined;
    },
    onFileContextMenuAction: (href, actionId) => {
      if (actionId === "timeline-toggle-pr") {
        pullRequestLinks.perform(href, actionId);
        return;
      }
      if (actionId === "open-pr") {
        void openPullRequest(href);
        return;
      }
      const skill = enrichedSkillReference(href, props.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (actionId === "open-skill" && instructionsPath) openSkillInstructions(instructionsPath);
        else if (actionId === "copy-skill") copyTextWithHaptic(`$${skill.name}`);
        return;
      }
      if (resolveLinkedThread(href)) {
        if (actionId === "open-thread") onMarkdownLinkPress(href);
        else if (actionId === "copy-thread-link") copyTextWithHaptic(href);
        return;
      }
      const target = resolveFileChipTarget(href, props.workspaceRoot);
      if (!target) return;
      switch (actionId) {
        case "copy-full-path":
        case "copy-relative-path": {
          const clipboardPath = fileChipClipboardPath(target, actionId);
          if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
          return;
        }
        case "open-file":
          onMarkdownLinkPress(href);
          return;
        case "save":
          shareFileChip(target);
          return;
      }
    },
  };
  const renderMarkdownImage: MarkdownImageRenderer = (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId: props.environmentId,
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => onMarkdownLinkPress(image.href, true)}
          onPlaybackStart={onInlinePlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        media?.source.name ??
        (fileLink.kind === "file" ? fileLink.label : translator.message("browser.files.openFile"));
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={`Open ${name}`}
          onPress={() => onMarkdownLinkPress(image.href, true)}
          style={{
            color: markdownStyles.assistant.nativeTextStyle.linkColor,
            fontSize: markdownStyles.assistant.nativeTextStyle.fontSize,
            lineHeight: markdownStyles.assistant.nativeTextStyle.lineHeight,
          }}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, props.workspaceRoot ?? null);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) ||
            imageSource.uri.startsWith("data:image/svg+xml")
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={onPressPreview}
        />
      );
    }
    if (imageSource._tag === "Blocked") {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={{
          _tag: "media-file",
          threadId: props.threadId,
          path: imageSource.path,
        }}
        alt={image.alt}
        srcFragment={markdownImageSourceFragment(image.href)}
        actionsSource={media?.source.actionsSource}
        onPressPreview={onPressPreview}
      />
    );
  };
  const renderViewedImage: MarkdownImageRenderer = (image) => {
    const viewedImage = resolveViewedImageAsset(image.href, {
      threadId: props.threadId,
      workspaceRoot: props.workspaceRoot,
    });
    const media = viewedImage
      ? resolveMarkdownMediaPreview(image.href, {
          environmentId: props.environmentId,
          threadId: props.threadId,
          workspaceRoot: props.workspaceRoot,
          imageEmbed: true,
        })
      : null;
    const actionsSource = media?.source.actionsSource;
    return viewedImage ? (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={viewedImage.resource}
        alt={viewedImage.alt}
        srcFragment={viewedImage.srcFragment}
        actionsSource={
          actionsSource && "resource" in actionsSource
            ? { ...actionsSource, resource: viewedImage.resource }
            : undefined
        }
        onPressPreview={onPressPreview}
      />
    ) : null;
  };
  const markdownStyles = useMarkdownStyles();
  const renderReasoning = (text: string) => (
    <AssistantMarkdownContent
      markdown={text}
      environmentId={props.environmentId}
      markdownStyles={markdownStyles.assistant}
      linkHandlers={markdownLinkHandlers}
      renderImage={renderMarkdownImage}
      skills={props.skills}
    />
  );
  const reviewCommentColors = useReviewCommentColors();
  const unsettledTurnId = threadFeedRunIsUnsettled(props.latestRun) ? props.latestRun.runId : null;
  const compactionLabelsByEntryId = useMemo(
    () => threadFeedCompactionLabels(props.feed),
    [props.feed],
  );
  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) {
      return;
    }
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    reportHeaderMaterialVisibility(event.nativeEvent.contentOffset.y + anchorTopInset > 6);
    // Re-arm follow only at the actual end; the broader threshold can reclaim upward drags during streaming.
    const listState = listRef.current?.getState();
    if (listState) {
      transitionEndFollow({
        type: "scroll",
        isAtEnd: listState.isAtEnd,
        userScrollSessionActive: userScrollSessionRef.current,
      });
    }
  };
  const clearUserScrollSettle = () => {
    if (userScrollSettleTimerRef.current !== null) {
      clearTimeout(userScrollSettleTimerRef.current);
      userScrollSettleTimerRef.current = null;
    }
  };
  const finishUserScroll = (releaseIsAtEnd?: boolean) => {
    clearUserScrollSettle();
    const userScrollSessionActive = userScrollSessionRef.current;
    userScrollSessionRef.current = false;
    transitionEndFollow({
      type: "user-scroll-end",
      // Without momentum, retain release position; stream growth during detection must not disable follow.
      isAtEnd: releaseIsAtEnd ?? listRef.current?.getState().isAtEnd ?? false,
      userScrollSessionActive,
    });
  };
  // Zero release velocity may still produce momentum; wait for native detection before ending the session.
  const handleScrollEndDrag = () => {
    clearUserScrollSettle();
    const releaseIsAtEnd = listRef.current?.getState().isAtEnd ?? false;
    userScrollSettleTimerRef.current = setTimeout(() => finishUserScroll(releaseIsAtEnd), 160);
  };
  const handleMomentumScrollBegin = () => {
    if (userScrollSessionRef.current) {
      clearUserScrollSettle();
    }
  };
  const handleMomentumScrollEnd = () => {
    finishUserScroll();
  };

  const feedThreadKey = scopedThreadKey(props.environmentId, props.threadId);
  const workGroupScrollPositions = new Map<string, ThreadWorkGroupScrollPosition>();
  // ThreadDetailScreen remounts the feed per thread, so only a send resets following.
  useImperativeHandle(ref, () => ({
    resetEndFollow: () => {
      clearUserScrollSettle();
      userScrollSessionRef.current = false;
      cancelReflow();
      transitionEndFollow({ type: "reset" });
    },
  }));

  // Opening at a message: once the filled list has loaded, the render that sees
  // the jump unfolds a run hiding the message and stops following the end, so
  // the committed list holds the target row with end maintenance off.
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const jumpToEntryId =
    findJumpKey !== null && findJumpKey !== landedFindKey
      ? activeFindMatch?.entryId
      : (localJumpId ?? props.jumpToEntryId);
  const jumpReady = !!jumpToEntryId && loadedListKey === `${feedThreadKey}:filled`;
  const { feed: ownPresentedFeed, reasoningGroups } = useThreadFeedPresentation(
    props,
    expandedTurnIds,
    expandedWorkGroups,
    reasoningDisplayMode,
  );
  const searchActive = findOpen && findQuery.length > 0;
  const searchedFeed = searchActive
    ? appendPendingThreadMessages(timelineFeed, props.feed, props.queuedMessages)
    : mergeReplyFeed(ownPresentedFeed, props.inlineReplyFeed);
  const presentedFeed = appendGuestPendingMessages(searchedFeed, guestShare);
  const changedFilesByMessage = new Map<string, ThreadCheckpointSummary>();
  if (betterChat) {
    for (const entry of props.feed) {
      if (
        entry.type === "message" &&
        entry.message.role === "assistant" &&
        entry.message.checkpointSummary
      )
        changedFilesByMessage.set(entry.id, entry.message.checkpointSummary);
    }
  }
  const changedFilesRunIds = new Set<RunId>();
  for (const entry of presentedFeed) {
    const checkpoint = entry.type === "message" ? changedFilesByMessage.get(entry.id) : undefined;
    if (
      checkpoint &&
      entry.type === "message" &&
      (entry.message.text.trim().length > 0 || entry.message.attachments.length > 0)
    )
      changedFilesRunIds.add(checkpoint.runId);
  }
  const [expandedCheckpointRefs, setExpandedCheckpointRefs] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const environmentConnected =
    useRemoteEnvironmentRuntime(props.environmentId)?.connectionState === "connected";
  const { motion, disclose, discardPending } = useNativeChatPresentationMotion({
    threadKey: feedThreadKey,
    environmentId: props.environmentId,
    connected: environmentConnected,
    ready: props.contentPresentation.kind === "ready" && !searchActive,
    feed: betterChat
      ? appendPendingThreadMessages(props.feed, props.feed, props.queuedMessages)
      : props.feed,
    presentedFeed: searchedFeed,
    checkpointsByMessage: changedFilesByMessage,
  });
  const handleScrollBeginDrag = () => {
    discardPending();
    clearUserScrollSettle();
    userScrollSessionRef.current = true;
    cancelReflow();
    // Pause before the first scroll event. Otherwise a stream update can run
    // maintainScrollAtEnd between touch-down and the drag leaving its threshold.
    transitionEndFollow({ type: "user-scroll-begin" });
  };
  const forkAction = useThreadForkAction({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const retryAction = useThreadRetryAction({
    environmentId: props.environmentId,
    threadId: props.threadId,
    projection: selectedProjection?.projection ?? null,
  });
  const jumpRunId =
    jumpReady &&
    !presentedFeed.some((entry) => entry.type === "message" && entry.id === jumpToEntryId)
      ? messageFoldRunId(props.feed, jumpToEntryId)
      : null;
  if (jumpRunId && !expandedTurnIds.has(jumpRunId)) {
    setInteractionState((current) => ({
      ...current,
      expandedTurnIds: new Set(current.expandedTurnIds).add(jumpRunId),
    }));
  }
  const setupAnchorIndex = presentedFeed.findIndex(
    (entry) =>
      entry.type === "message" &&
      entry.message.role === "user" &&
      !inlineReplyMessageIds.has(entry.id),
  );
  const [groupFeed] = useState(createThreadFeedGrouping);
  const groupedFeed = groupFeed(presentedFeed, {
    workflowOpeningMessageId: workflowOpening?.messageId,
    setupAnchorIndex:
      props.worktreeSetup || props.setupWorkingStartedAt ? setupAnchorIndex : undefined,
  });
  // The empty↔filled key below remounts the list and resets its imperative
  // content-inset override. Seed each fresh instance as it attaches with the
  // current overlay height before the scroll integration's next reaction;
  // on Android the declarative contentInset floor covers this same window.
  const listMountKey = `${feedThreadKey}:${presentedFeed.some((entry) => entry.type !== "thinking") ? "filled" : "empty"}`;
  const { contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };
  const jumpIndex = jumpReady
    ? presentedFeed.findIndex((entry) => entry.id === jumpToEntryId)
    : null;
  const followsEnd = endFollowEnabled && !jumpReady;
  const landJump = useEffectEvent((index: number) => {
    if (index !== -1) {
      setEndFollow(false);
      const lineOffset =
        findJumpKey === null ? undefined : findLineOffsets.current.get(findJumpKey);
      void listRef.current?.scrollToIndex(
        lineOffset === undefined
          ? { index, viewPosition: 0.2, animated: false }
          : {
              index,
              viewPosition: 0,
              viewOffset: anchorTopInset + THREAD_FIND_MATCH_TOP_GAP - lineOffset,
              animated: false,
            },
      );
    }
    if (findJumpKey !== null) {
      setLandedFindKey(findJumpKey);
      setSelectedFindMatch(activeFindMatch);
    }
    if (localJumpId !== null) setLocalJumpId(null);
    else if (jumpToEntryId === props.jumpToEntryId) props.onJumpedToMessage?.();
  });
  // Z: a native list scroll after the commit that rendered its target row. The
  // row is often already measured, so no LegendList callback fires for that
  // commit, and setEndFollow notifies the parent, so it can't run during render.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the jump target after the commit that rendered its row
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Clears the one-shot jump after the native list scrolls to its committed row.
    if (jumpIndex !== null) landJump(jumpIndex);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Jumping to a different message whose row index is unchanged must still land the jump.
  }, [jumpToEntryId, jumpIndex, findJumpKey]);
  const onFindMatchLayout = (entryId: string, start: number, offset: number) => {
    const key = JSON.stringify([findQuery, entryId, start]);
    findLineOffsets.current.set(key, offset);
    if (key !== findJumpKey || preciseFindKey.current === key || loadedListKey !== listMountKey)
      return;
    const index = presentedFeed.findIndex((entry) => entry.id === entryId);
    if (index < 0) return;
    preciseFindKey.current = key;
    void listRef.current?.scrollToIndex({
      index,
      viewPosition: 0,
      viewOffset: anchorTopInset + THREAD_FIND_MATCH_TOP_GAP - offset,
      animated: false,
    });
  };

  const reflowLayout = () => ({
    rowsTop: FEED_PADDING_TOP + listHeaderSizeRef.current,
    headerInset: anchorTopInset,
  });
  const settleReflow = () => {
    reflowSettleTimerRef.current = null;
    const anchor = reflowAnchorRef.current;
    cancelReflow();
    const list = listRef.current;
    if (reflowAnchorsSizeChanges || !anchor || anchor === "end" || !list) return;
    if (userScrollSessionRef.current) return;
    if (loadedListKeyRef.current !== listMountKey) return;
    const target = resolveThreadFeedReflowScroll(anchor, list.getState(), reflowLayout());
    if (target) void list.scrollToIndex({ ...target, viewPosition: 0, animated: false });
  };
  const beginReflow = () => {
    // Until the list loads, its own initial end positioning owns the offset.
    if (loadedListKeyRef.current !== listMountKey) return;
    if (reflowAnchorRef.current === undefined) {
      const listState = listRef.current?.getState();
      const anchor =
        listState && !userScrollSessionRef.current
          ? resolveThreadFeedReflowAnchor(listState, reflowLayout(), endFollowEnabledRef.current)
          : null;
      reflowAnchorRef.current = anchor;
      if (anchor === "end" && !reflowAnchorsSizeChanges) {
        // The list may already have judged the first new sizes against its own threshold, so
        // pin the end once; the lifted threshold keeps it there as later rows re-measure.
        setReflowFollowsEnd(true);
        void listRef.current?.scrollToEnd({ animated: false });
      }
    }
    // Every re-measure restarts the countdown.
    if (reflowSettleTimerRef.current !== null) clearTimeout(reflowSettleTimerRef.current);
    reflowSettleTimerRef.current = setTimeout(
      settleReflow,
      reflowAnchorsSizeChanges ? FEED_REFLOW_HOLD_MS : FEED_REFLOW_SETTLE_MS,
    );
  };

  const holdReflowAnchor = () => {
    const anchor = reflowAnchorRef.current;
    if (anchor === "end") return Number.POSITIVE_INFINITY;
    const list = listRef.current;
    return anchor && list
      ? resolveThreadFeedReflowOffset(anchor, list.getState(), reflowLayout())
      : undefined;
  };

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    // A native resize re-wraps the rows before JS hears of it. This event reaches JS ahead
    // of the row measurements it caused, since layout events are sent parent first.
    if (Math.abs(measuredViewportWidth - nextWidth) > 1) beginReflow();
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(
    presentedFeed,
    props.anchorMessageId,
    (entry) => (entry.type === "message" ? entry.id : null),
    { anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
  );
  const failedRunIds = failedFeedRunIds(props.feed, props.latestRun);
  const terminalAssistantMessageIds = (() => {
    const terminalIdsByTurn = new Map<RunId, string>();
    for (const entry of props.feed) {
      if (entry.type === "message" && entry.message.role === "assistant" && entry.message.runId) {
        terminalIdsByTurn.set(entry.message.runId, entry.message.id);
      }
    }
    return new Set(terminalIdsByTurn.values());
  })();
  // An interrupted run unfolds; a run that is no longer latest folds back.
  const [previousLatestRun, setPreviousLatestRun] = useState(props.latestRun);
  if (previousLatestRun !== props.latestRun) {
    setPreviousLatestRun(props.latestRun);
    const latest = props.latestRun;
    const previous = previousLatestRun;
    if (latest && previous) {
      if (latest.runId !== previous.runId) {
        if (expandedTurnIds.has(previous.runId)) {
          setInteractionState((current) => {
            const next = new Set(current.expandedTurnIds);
            next.delete(previous.runId);
            return { ...current, expandedTurnIds: next };
          });
        }
      } else if (previous.status === "running" && latest.status === "interrupted") {
        setInteractionState((current) => ({
          ...current,
          expandedTurnIds: new Set(current.expandedTurnIds).add(latest.runId),
        }));
      }
    }
  }

  // Timers and frames the feed schedules die with it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the feed's scroll, reflow and copy timers and disclosure animation frames on unmount
  useEffect(
    () => () => {
      if (userScrollSettleTimerRef.current !== null) clearTimeout(userScrollSettleTimerRef.current);
      if (reflowSettleTimerRef.current !== null) clearTimeout(reflowSettleTimerRef.current);
      if (copyFeedbackTimeoutRef.current) clearTimeout(copyFeedbackTimeoutRef.current);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
    },
    [],
  );

  const settleDisclosureAfterLayout = () => {
    if (disclosureSettleFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleFrameRef.current);
    }
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(() => {
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        const listState = listRef.current?.getState();
        if (listState) {
          transitionEndFollow({
            type: "disclosure-settled",
            isAtEnd: listState.isAtEnd,
            userScrollSessionActive: userScrollSessionRef.current,
          });
        }
        disclosureAnchorKeyRef.current = null;
        setDisclosureToggleSettling(false);
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    });
  };

  // The quiet-frame countdown's first frame lands after the disclosure's commit.
  // Every measured item-size change restarts it, so end maintenance cannot
  // wake between the data mutation and LegendList's final layout correction.
  const suspendEndScrollMaintenanceForDisclosure = (anchorKey: string | null) => {
    cancelReflow();
    disclosureAnchorKeyRef.current = anchorKey;
    setDisclosureToggleSettling(true);
    settleDisclosureAfterLayout();
  };

  const handleItemSizeChanged = () => {
    if (disclosureAnchorKeyRef.current !== null) {
      settleDisclosureAfterLayout();
    }
  };

  const shouldRestoreVisibleContentPosition = (entry: ThreadFeedRow) => {
    const disclosureAnchorKey = disclosureAnchorKeyRef.current;
    return disclosureAnchorKey === null || entry.id === disclosureAnchorKey;
  };

  const maintainVisibleContentPosition = {
    data: true,
    size: true,
    shouldRestorePosition: shouldRestoreVisibleContentPosition,
  };

  const onCopyWorkRow = (rowId: string, value: string) => {
    copyTextWithHaptic(value, {
      target: "thread-work-row",
      feedback: "selection",
    });
    setInteractionState((current) => ({ ...current, copiedRowId: rowId }));
    if (copyFeedbackTimeoutRef.current) {
      clearTimeout(copyFeedbackTimeoutRef.current);
    }
    copyFeedbackTimeoutRef.current = setTimeout(() => {
      setInteractionState((current) =>
        current.copiedRowId === rowId ? { ...current, copiedRowId: null } : current,
      );
      copyFeedbackTimeoutRef.current = null;
    }, 1200);
  };

  const onToggleWorkGroup = (groupId: string, anchorKey?: string) => {
    if (reasoningGroups.has(groupId)) {
      setReasoningDialog({ scope: reasoningDialogScope, groupId });
      return;
    }
    suspendEndScrollMaintenanceForDisclosure(anchorKey ?? `work-toggle:${groupId}`);
    setInteractionState((current) => ({
      ...current,
      expandedWorkGroups: {
        ...current.expandedWorkGroups,
        [groupId]: !(current.expandedWorkGroups[groupId] ?? false),
      },
    }));
  };

  // Lone rows share their group's disclosure state so opened details survive a second call joining.
  const onToggleWorkRow = (rowId: string, anchorKey?: string, groupId?: string) => {
    suspendEndScrollMaintenanceForDisclosure(anchorKey ?? null);
    setInteractionState((current) => {
      const expanded = !(current.expandedWorkRows[rowId] ?? false);
      return {
        ...current,
        expandedWorkRows: { ...current.expandedWorkRows, [rowId]: expanded },
        ...(groupId === undefined
          ? {}
          : { expandedWorkGroups: { ...current.expandedWorkGroups, [groupId]: expanded } }),
      };
    });
  };

  const onToggleTurnFold = (runId: RunId) => {
    suspendEndScrollMaintenanceForDisclosure(`run-fold:${runId}`);
    setInteractionState((current) => {
      const next = new Set(current.expandedTurnIds);
      if (next.has(runId)) {
        next.delete(runId);
      } else {
        next.add(runId);
      }
      return { ...current, expandedTurnIds: next };
    });
  };

  const onToggleCheckpoint = (entryId: string, checkpoint: ThreadCheckpointSummary) => {
    const expanded = expandedCheckpointRefs.has(checkpoint.checkpointRef);
    if (!expanded) {
      for (const file of checkpoint.files.slice(COLLAPSED_CHANGED_FILE_COUNT)) {
        // oxlint-disable-next-line react/purity -- Runs when the user taps the toggle, not during render.
        disclose(changedFileMotionId(checkpoint, file.path), Date.now());
      }
    }
    suspendEndScrollMaintenanceForDisclosure(entryId);
    setExpandedCheckpointRefs((current) => {
      const next = new Set(current);
      if (next.has(checkpoint.checkpointRef)) next.delete(checkpoint.checkpointRef);
      else next.add(checkpoint.checkpointRef);
      return next;
    });
  };

  const onPressPreview = (source: FilePreviewSource) => {
    markdownLinkRequest.current?.abort();
    openPreview(markdownLinkScope, { file: source });
  };

  // Without this, every row above the viewport is assumed to be
  // estimatedItemSize tall, and scrolling up through unmeasured content
  // corrects each row's height as it mounts — the feed visibly jumps.
  const statusRowGap = (entry: ThreadFeedRow) =>
    betterChat && entry.type !== "message" ? BETTER_CHAT_STATUS_ROW_GAP : 0;
  const getFixedItemSize = (entry: ThreadFeedRow) => {
    const size = fixedItemContentSize(entry);
    return size === undefined ? undefined : size + statusRowGap(entry);
  };
  const fixedItemContentSize = (entry: ThreadFeedRow) => {
    if (searchActive && entry.type === "activity-group") return undefined;
    if (entry.type === "guest-pending") return undefined;
    if (entry.type === "html-render") {
      return htmlRenderRowHeight(htmlRenderFrameHeight(entry.render, contentWidth));
    }
    if (workRowSizing.fixedRowHeight === undefined || entry.checkpointSummary) {
      return undefined;
    }
    switch (entry.type) {
      case "run-fold":
        return resolveThreadFeedFixedItemSize(entry.type);
      case "work-toggle":
        return entry.thought || entry.reasoning
          ? undefined
          : WORK_GROUP_TOGGLE_HEIGHT + (betterChat ? CHAT_STATUS_COMPACT_VERTICAL_SPACE : 0);
      case "thinking":
        return WORK_GROUP_TOGGLE_HEIGHT + (betterChat ? CHAT_STATUS_COMPACT_VERTICAL_SPACE : 0);
      case "activity-group":
        if (entry.activities[0]?.projectedItem.item.type === "subagent") {
          return undefined;
        }
        if (isContextCompactionActivityGroup(entry) || isContextHandoffActivityGroup(entry)) {
          return undefined;
        }
        if (isReasoningActivityGroup(entry)) return undefined;
        return entry.activities.some(
          (activity) => activity.prominent || expandedWorkRows[activity.id],
        )
          ? undefined
          : collapsedWorkLogHeight(entry.activities, entry.continuesWorkLog);
      default:
        return undefined;
    }
  };
  // Row geometry inputs mostly arrive as props with no handler here. LegendList
  // reads getFixedItemSize only when it renders, so its size cache is cleared
  // after the commit that hands it rows at the new geometry; clearing earlier
  // re-caches old sizes.
  const { textSizeKey } = workRowSizing;
  const hasHtmlRenders = presentedFeed.some((entry) => entry.type === "html-render");
  const previousRowGeometry = useRef({ textSizeKey, contentWidth, searchActive });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears LegendList size caches and starts a reflow after the commit that brings new row geometry
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (
      previous.textSizeKey === textSizeKey &&
      previous.contentWidth === contentWidth &&
      previous.searchActive === searchActive
    )
      return;
    previousRowGeometry.current = { textSizeKey, contentWidth, searchActive };
    // Rows re-rendered at this width are measured in the next commit, after this effect.
    if (previous.contentWidth !== contentWidth) beginReflow();
    if (
      previous.textSizeKey !== textSizeKey ||
      previous.searchActive !== searchActive ||
      hasHtmlRenders
    ) {
      listRef.current?.clearCaches({ mode: "sizes" });
    }
  }, [textSizeKey, contentWidth, hasHtmlRenders, beginReflow, listRef, searchActive]);

  // LegendList does not invalidate visible rows when only the renderItem closure changes.
  // Include turn completion so unchanged message rows reveal their footer and spacing
  // even when the final message update arrives before the turn settles.
  const listAppearanceData = {
    reasoningGroups,
    reasoningDisplayMode,
    worktreeSetup: props.worktreeSetup,
    setupWorkingStartedAt: props.setupWorkingStartedAt,
    dispatchingMessageId: props.dispatchingMessageId,
    unsettledTurnId,
    copiedRowId,
    expandedWorkGroups,
    expandedWorkRows,
    workRowSizing,
    iconSubtleColor,
    markdownStyles,
    reviewCommentColors,
    themeAppearance,
    userBubbleColor,
    betterChat,
    responseMetrics,
    viewportWidth,
    contentWidth,
    skills: props.skills,
    workflowOpening,
    changedFilesByMessage,
    expandedCheckpointRefs,
    forkAction,
    retryAction,
    messageActions,
    timestampFormat,
    findQuery: findOpen ? findQuery : "",
    findText: findIndex.text,
    onFindMatchLayout,
    activeFindMatch,
    replyTopics,
    inlineReplyMessageIds,
    currentReply: props.currentReply,
    onOpenReplySource: props.onOpenReplySource,
    pullRequestLinks,
    onQuoteSelection,
  };
  const renderItem = (info: { item: GroupedThreadFeedRow; index: number }) => (
    <Animated.View
      key={info.item.id}
      entering={disclosureToggleSettling ? THREAD_FEED_DISCLOSURE_ENTER_TRANSITION : undefined}
      style={statusRowGap(info.item) > 0 ? { paddingBottom: statusRowGap(info.item) } : undefined}
    >
      <MessageImageGalleryScope
        entry={info.item}
        environmentId={props.environmentId}
        threadId={
          info.item.type === "message" && inlineReplyMessageIds.has(info.item.id)
            ? info.item.message.sourceThreadId
            : props.threadId
        }
        workspaceRoot={props.workspaceRoot}
      >
        <ThreadMediaVisibility motionId={betterChat ? info.item.id : undefined}>
          {info.item.type === "message" &&
          !inlineReplyMessageIds.has(info.item.id) &&
          !isCompactionCommandFeedEntry(info.item) &&
          info.item.message.projectedItem?.item.type === "user_message" &&
          info.item.message.projectedItem.item.modelSwitch ? (
            <ThreadModelSwitchDivider
              environmentId={props.environmentId}
              modelSwitch={info.item.message.projectedItem.item.modelSwitch}
              iconColor={iconSubtleColor}
            />
          ) : null}
          {renderFeedEntry(info, {
            messageActions,
            timestampFormat,
            findQuery: findOpen ? findQuery : "",
            findText: findIndex.text,
            onFindMatchLayout,
            activeFindMatch,
            replyTopics,
            inlineReplyMessageIds,
            currentReply: props.currentReply,
            onOpenReplySource: props.onOpenReplySource,
            pullRequestLinks,
            onOpenPullRequest: openPullRequest,
            onQuoteSelection,
            userMessageGrouping: info.item.userMessageGrouping,
            environmentId: props.environmentId,
            dispatchingMessageId: props.dispatchingMessageId,
            onEditPendingMessage: props.onEditPendingMessage,
            onUseArtifactTemplate: props.onUseArtifactTemplate,
            threadId: props.threadId,
            copiedRowId,
            expandedWorkRows,
            workRowSizing,
            workGroupScrollPositions,
            terminalAssistantMessageIds,
            unsettledTurnId,
            compactionLabelsByEntryId,
            failedRunIds,
            onCopyWorkRow,
            onToggleWorkGroup,
            onToggleWorkRow,
            onToggleTurnFold,
            onOpenTurnDiff: gitWorkbenchEnabled ? onOpenTurnDiff : null,
            onOpenToolDiff,
            changedFilesByMessage,
            changedFilesRunIds,
            expandedCheckpointRefs,
            onToggleCheckpoint,
            forkAction,
            retryAction,
            onPressPreview,
            onPlaybackStart: onInlinePlaybackStart,
            markdownLinkHandlers,
            renderMarkdownImage,
            renderViewedImage,
            renderReasoning,
            reasoningGroups,
            iconSubtleColor,
            replyActionSize,
            screenColor,
            userBubbleColor,
            betterChat,
            responseMetrics,
            assistantBubbleColor: theme["--color-card"],
            markdownStyles,
            reviewCommentColors,
            reviewCommentBubbleWidth,
            themeAppearance,
            duoColumns,
            userBubbleMaxWidth,
            markdownContentWidth,
            contentWidth,
            threadTitle: props.threadTitle,
            skills: props.skills,
            workspaceRoot: props.workspaceRoot,
            workflowOpening,
          })}
          {props.worktreeSetup && info.index === setupAnchorIndex ? (
            <WorktreeSetupCard key={props.threadId} {...props.worktreeSetup} />
          ) : props.setupWorkingStartedAt && info.index === setupAnchorIndex ? (
            <WorktreeWorkingHeader startedAt={props.setupWorkingStartedAt} />
          ) : null}
        </ThreadMediaVisibility>
      </MessageImageGalleryScope>
    </Animated.View>
  );

  if (props.contentPresentation.kind === "unavailable" && props.queuedMessages.length === 0) {
    return (
      <ThreadFeedPlaceholder
        title={props.contentPresentation.title}
        detail={props.contentPresentation.detail}
        topInset={topContentInset}
        bottomInset={bottomContentInset}
        horizontalPadding={horizontalPadding}
      />
    );
  }

  return (
    <ChatPresentationMotionContext value={motion}>
      <PresentationSource identifier={fileShareSourceIdentifier} style={{ flex: 1 }}>
        <View className="flex-1" onLayout={handleViewportLayout}>
          {findOpen ? (
            <View
              style={{ position: "absolute", zIndex: 10, left: 0, right: 0, top: anchorTopInset }}
            >
              <ThreadFindBar
                query={findQuery}
                count={findMatches.length}
                index={activeFindIndex}
                loading={props.historyControls?.loading === true}
                error={props.historyControls?.error}
                onChange={(query) => {
                  findLineOffsets.current.clear();
                  preciseFindKey.current = null;
                  setFindQuery(query);
                  setSelectedFindMatch(null);
                  setLandedFindKey(null);
                }}
                onNavigate={(direction) => {
                  preciseFindKey.current = null;
                  setSelectedFindMatch(
                    findMatches[
                      nextFindMatchIndex(activeFindIndex, direction, findMatches.length)
                    ] ?? null,
                  );
                  setLandedFindKey(null);
                }}
                onClose={() => setFindOpen(false)}
              />
            </View>
          ) : null}
          <View className="flex-1">
            {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- ThreadFeedScrollView is passed through the iOS-only spread below; the prop rejects undefined. */}
            <KeyboardAwareLegendList
              ref={attachList}
              // LegendList cannot see adjustedContentInset; remount so initial positioning waits for UIKit attachment.
              key={listMountKey}
              style={{ flex: 1 }}
              // RN 0.81+ drops inset-area touches (facebook/react-native#54123), making blank post-send space unscrollable.
              applyWorkaroundForContentInsetHitTestBug
              {...(Platform.OS === "ios" ? { ScrollViewComponent: ThreadFeedScrollView } : {})}
              // Horizontal Duo reservations are already included in the row padding.
              contentInsetAdjustmentBehavior={
                usesNativeAutomaticInsets
                  ? duoColumns && props.layoutVariant === "split"
                    ? "scrollableAxes"
                    : "automatic"
                  : "never"
              }
              automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
              {...(usesNativeAutomaticInsets
                ? {
                    // Manual contentInset zeroes UIKit's automatic header inset and scroll-edge region; derive it from the transparent header.
                    scrollIndicatorInsets: { top: 0, left: 0, right: 0, bottom: 0 },
                  }
                : { scrollIndicatorInsets: { top: topContentInset, bottom: 0 } })}
              {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
              // Patched LegendList math must allow -headerInset so short-content end scrolls rest below the header.
              contentInsetStartAdjustment={usesNativeAutomaticInsets ? anchorTopInset : 0}
              contentInsetEndAdjustment={props.contentInsetEndAdjustment}
              keyboardOffset={props.keyboardOffset}
              // UIKit adds the safe-area bottom to raw contentInset; ThreadDetailScreen under-reports it.
              // Include that extra inset in LegendList's scroll math so end scrolls reach the resting offset.
              contentInsetEndStaticAdjustment={usesNativeAutomaticInsets ? insets.bottom : 0}
              // Seed composer height until keyboard integration reports it, or Android's initial end scroll runs too early.
              {...(initialContentInset ? { contentInset: initialContentInset } : {})}
              adjustedInsetCompensation={usesNativeAutomaticInsets ? insets.bottom : 0}
              freeze={props.freeze}
              // Follow the measured end immediately; animating estimates races row measurement on acknowledgement.
              maintainScrollAtEnd={
                disclosureToggleSettling || !followsEnd
                  ? false
                  : {
                      animated: false,
                      on: {
                        dataChange: true,
                        itemLayout: true,
                        layout: true,
                      },
                    }
              }
              // A reflow grows every visible row at once, well past the near-end threshold
              // that otherwise lets a status-bar tap leave the end.
              maintainScrollAtEndThreshold={reflowFollowsEnd ? Number.POSITIVE_INFINITY : undefined}
              sizeChangeAnchor={reflowAnchorsSizeChanges ? holdReflowAnchor : undefined}
              maintainVisibleContentPosition={
                followsEnd && !disclosureToggleSettling ? false : maintainVisibleContentPosition
              }
              data={groupedFeed}
              extraData={listAppearanceData}
              renderItem={renderItem}
              viewabilityConfig={THREAD_MEDIA_VIEWABILITY_CONFIG}
              keyExtractor={(entry) => entry.id}
              getItemType={(entry) => {
                if (entry.type !== "message") return entry.type;
                if (!inlineReplyMessageIds.has(entry.id) && isCompactionCommandFeedEntry(entry)) {
                  return "message:compaction";
                }
                const { attribution } = resolveUserMessagePresentation(entry.message);
                return attribution === "automation" || attribution === "agent"
                  ? `message:${attribution}`
                  : `message:${entry.message.role}`;
              }}
              getFixedItemSize={getFixedItemSize}
              // Native layout transitions retain stale row positions during sync, even at duration zero.
              onItemSizeChanged={handleItemSizeChanged}
              drawDistance={500}
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none"
              keyboardLiftBehavior="whenAtEnd"
              // Seed viewport size to skip programmatic attach-time positioning, which races UIKit's adjustedContentInset.
              {...(viewportHeight > 0 && viewportWidth > 0
                ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
                : {})}
              // Enable overflow: RN scrollTo clamps against raw insets and ignores the automatic header inset.
              scrollToOverflowEnabled
              estimatedItemSize={180}
              alignItemsAtEnd
              initialScrollAtEnd
              onLoad={() => {
                loadedListKeyRef.current = listMountKey;
                setLoadedListKey(listMountKey);
              }}
              // Row positions start below the header; the reflow anchor converts between them.
              onMetricsChange={(metrics) => {
                listHeaderSizeRef.current = metrics.headerSize;
              }}
              onScroll={handleScroll}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScrollEndDrag={handleScrollEndDrag}
              onMomentumScrollBegin={handleMomentumScrollBegin}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              scrollEventThrottle={16}
              ListHeaderComponent={
                <>
                  {usesNativeAutomaticInsets ? null : <View style={{ height: topContentInset }} />}
                  {setupAnchorIndex < 0 && props.worktreeSetup ? (
                    <WorktreeSetupCard key={props.threadId} {...props.worktreeSetup} />
                  ) : null}
                  {props.historyControls ? (
                    <ThreadFeedLoadEarlierControl {...props.historyControls} />
                  ) : null}
                  <ForkSourceHeader
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    iconColor={iconSubtleColor}
                  />
                </>
              }
              ListFooterComponent={
                props.pendingHandoff ? (
                  <ThreadHandoffDivider
                    environmentId={props.environmentId}
                    endpoints={props.pendingHandoff}
                    iconColor={iconSubtleColor}
                    surfaceColor={screenColor}
                    label={translator.message("mobile.ui.contextHandoffPending")}
                  />
                ) : null
              }
              contentContainerStyle={{
                paddingTop: FEED_PADDING_TOP,
                rowGap: Platform.OS === "android" ? 10 : 0,
                paddingLeft: contentHorizontalPadding + contentLeftInset,
                paddingRight: contentHorizontalPadding + contentRightInset,
              }}
            />
          </View>
          {presentedFeed.length === 0 &&
          !props.worktreeSetup &&
          props.activeWorkStartedAt === null &&
          props.contentPresentation.kind === "ready" ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { left: contentLeftInset, right: contentRightInset },
              ]}
            >
              <ThreadFeedPlaceholder
                title={translator.message("mobile.thread.noConversation")}
                detail={translator.message("mobile.thread.noConversationDescription")}
                topInset={topContentInset}
                bottomInset={bottomContentInset}
                horizontalPadding={horizontalPadding}
              />
            </View>
          ) : null}
          <VideoPreviewModal source={expandedVideo} onRequestClose={closeVideoPreview} />
          {jumpListOpen ? (
            <TimelineJumpList
              feed={timelineFeed}
              timestampFormat={timestampFormat}
              history={props.historyControls}
              onClose={() => setJumpListOpen(false)}
              onJump={(id) => {
                setLocalJumpId(id);
                setJumpListOpen(false);
              }}
            />
          ) : null}
          {commentCitation ? (
            <AssistantQuoteComment
              key={commentCitation.messageId + ":" + commentCitation.start}
              citation={commentCitation}
              onClose={() => setCommentCitation(null)}
              onInsert={(comment) => {
                insertQuote(withAssistantCitationComment(commentCitation, comment));
                setCommentCitation(null);
              }}
            />
          ) : null}
          <FilePreviewModal source={expandedFile} onRequestClose={closeFilePreview} />
          <ThreadReasoningDialog
            activities={
              reasoningDialog?.scope === reasoningDialogScope
                ? workingReasoningForGroup(reasoningGroups, reasoningDialog.groupId)
                : undefined
            }
            edgeFadeColor={screenColor}
            liveRunId={unsettledTurnId}
            renderReasoning={renderReasoning}
            onClose={() => setReasoningDialog(null)}
          />
        </View>
      </PresentationSource>
    </ChatPresentationMotionContext>
  );
});

function ThreadFeedLoadEarlierControl(props: ThreadFeedHistoryControls) {
  const translator = useMobileInterfaceTranslator();
  const theme = useUniwindTheme();
  const mutedColor = theme["--color-icon-subtle"];
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {props.hasMoreHistory ? (
        <View className="self-center">
          <Button
            label={
              props.loading
                ? translator.message("mobile.subagent.loadingEarlier")
                : translator.message("mobile.subagent.loadEarlier")
            }
            tone="secondary"
            accessibilityLabel={translator.message("mobile.subagent.loadEarlier")}
            disabled={props.loading}
            onPress={props.onLoadEarlier}
            icon="chevron.up"
            loading={props.loading}
          />
        </View>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: mutedColor }}>
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}

function MessageImageGalleryScope(props: {
  entry: ThreadFeedRow;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  workspaceRoot: string | null | undefined;
  children: ReactNode;
}) {
  const { entry, environmentId, threadId, workspaceRoot } = props;
  const images =
    entry.type === "message"
      ? [
          ...messageImageGallery(entry.message, { environmentId, threadId, workspaceRoot }),
          ...composerImageGallery(entry.pendingMessage?.attachments ?? [], environmentId),
        ]
      : [];
  return <FilePreviewGallery value={images}>{props.children}</FilePreviewGallery>;
}
