import { ProjectIndexChatStatus } from "../project-indexing/ProjectIndexChatStatus";
import { threadAutoReasoningEffort } from "./thread-settings-summary";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { activeMobileHarnessSession } from "../../state/active-harness-session";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useEnvironmentQuery } from "../../state/query";
import { resolveMobileResourceProtectionStatus } from "./resource-protection-status";
import {
  deriveLatestContextWindowSnapshot,
  shouldOfferResumeCompaction,
  shouldCompactBeforeSend,
} from "@t3tools/client-runtime/context-window";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { DeepPlanChecklist, type DeepPlanControl } from "./DeepPlanChecklist";
import { orchestrationEnvironment } from "../../state/orchestration";
import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { ThreadContextMeter } from "./ThreadContextMeter";
import { ThreadReplyTopicStatus } from "./ThreadReplyTopicStatus";
import {
  formatDeepPlanForDisplay,
  getProviderInteractionMode,
  isDeepPlanLegacyRun,
  resolveDeepPlanningAvailability,
  resolveComposerMode,
  selectDurableDeepPlan,
} from "@t3tools/client-runtime/deep-planning";
import {
  resolveBetterT3FeatureFlag,
  resolveIdleCompaction,
  type ComposerMode,
} from "@t3tools/contracts";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { useThreadMessageReplies } from "../../state/use-thread-message-replies";
import { updateComposerDraftSettings } from "../../state/use-composer-drafts";
import { ComposerModeControl } from "./ComposerModeControl";
import { DeepPlanSources } from "./DeepPlanSources";
import { MessageReplyPreview } from "./MessageReplyPreview";
import { useNativeAssemblyAiDictation } from "./use-native-assembly-ai-dictation";
import { NativeVoiceDictationControl } from "./NativeVoiceDictationControl";
import { useSidebarWorkspaceTabs } from "../workspace/useSystemWorkspaceTabBar";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import {
  useAppearancePreferences,
  useAndroidFloatingTabs,
} from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";
import {
  CommandId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ChatAttachment,
  type EnvironmentId,
  type MessageId,
  type MessageReplyReference,
  type ModelSelection,
  type ProviderInteractionMode,
  type ServerConfig as T3ServerConfig,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@t3tools/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  I18nManager,
  Keyboard,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import Animated, {
  FadeIn,
  FadeOut,
  type LayoutAnimationFunction,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  composerDraftsAtom,
  setComposerDraftText,
  composerContextImportsAtom,
  countComposerDraftAttachmentsAfterSelection,
  useComposerDraft,
  sameComposerDraftState,
} from "../../state/use-composer-drafts";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadFamilies } from "../../state/threads";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";
import { useProject, useVisibleThreadShells, useThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

import { AppText as Text } from "../../components/ui/AppText";
import { AndroidComposerActions } from "./AndroidComposerActions";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/VideoPreviewModal";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { fileRoutePathSegments } from "../files/filePath";
import {
  ComposerActionButton,
  ComposerInlineControl,
  ComposerToolbarRow,
  useComposerButtonSizing,
} from "../../components/ComposerToolbar";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
} from "../../lib/composerImages";
import { buildModelOptions, isModelSelectionUnavailable } from "../../lib/modelOptions";
import { useScaledTextRole, type ScaledTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { Menu } from "../../components/ui/Menu";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { compactEditorInsets } from "./compactEditorInsets";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@t3tools/client-runtime/composerThreadItems";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";
import { currentInterfaceTranslator } from "../../localization/currentInterfaceTranslator";
import { ComposerDraftLibrary } from "./ComposerDraftLibrary";
import { composerModeAvailability } from "./composer-mode-availability";
import { parseMobileSideChatCommand, useComposerSideChat } from "./use-composer-side-chat";
import { useNowMinuteMs } from "../../lib/clock";
import { ThreadDetailSheet } from "./ThreadDetailSheet";
import { DeepPlanReviewCard } from "./DeepPlanReviewCard";
import { ComposerPlanBanner } from "./ComposerPlanBanner";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";

export const COMPOSER_COLLAPSED_CHROME = 60;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];
const COLLAPSED_EDITOR_DEFAULT_INSET = 6;
// Composer gutters (2 x 12) plus the expanded editor's side offsets (2 x 14) and text padding.
const COMPOSER_EDITOR_SIDE_CHROME = 68;
// iOS puts line-height slack above glyphs. DM Sans's lowercase midline is
// descender (0.31em) + half x-height (0.504em) above the line bottom.
const LOWERCASE_MIDLINE_EM = 0.562;

function lowercaseMidline(text: ScaledTextRole): number {
  return text.lineHeight - LOWERCASE_MIDLINE_EM * text.fontSize;
}

function collapsedEditorInset(text: ScaledTextRole): number {
  const shift = lowercaseMidline(text) - lowercaseMidline(MOBILE_TYPOGRAPHY.body);
  return Math.max(0, Math.round(COLLAPSED_EDITOR_DEFAULT_INSET - shift));
}

// Until the native editor reports its size, a saved draft would open one line tall and clipped.
function estimatedDraftContentHeight(text: ScaledTextRole, value: string, editorWidth: number) {
  if (value.length === 0) return 0;
  const charactersPerLine = Math.max(8, Math.floor(editorWidth / (text.fontSize * 0.5)));
  const lines = value
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / charactersPerLine)), 0);
  return Math.min(4, lines) * text.lineHeight;
}

function useCompactComposerEditor(
  text: ScaledTextRole,
  value: string,
  estimatedEditorWidth: number,
  toolbarHeight: number,
) {
  const [contentSize, setContentSize] = useState(() => ({
    width: 0,
    height: estimatedDraftContentHeight(text, value, estimatedEditorWidth),
  }));
  const [compactWidth, setCompactWidth] = useState(0);
  const contentHeight = contentSize.height;
  const rowWidth = useSharedValue(0);
  const editorX = useSharedValue(0);
  const editorWidth = useSharedValue(0);
  const inset =
    Platform.OS === "android" ? COLLAPSED_EDITOR_DEFAULT_INSET : collapsedEditorInset(text);
  const minimum = Math.max(
    Platform.OS === "android" ? 48 : INLINE_EDITOR_HEIGHT,
    Math.ceil(text.lineHeight) + 2 * inset,
  );
  const height = Math.max(
    minimum,
    Math.min(text.lineHeight * 4 + 2 * inset, contentHeight + 2 * inset),
  );
  // A line that fits the expanded editor may still overflow its compact slot.
  // Compare its measured width too so widening cannot trigger a collapse loop.
  const isExpanded =
    Platform.OS === "android" ||
    (value.length > 0 &&
      (contentHeight > text.lineHeight * 1.5 ||
        (compactWidth > 0 && contentSize.width > compactWidth)));
  const compactRowHeight = Math.max(44, minimum);
  const toolbarInset = toolbarHeight + 8;
  const isRTL = I18nManager.isRTL;
  const editorStyle = useAnimatedStyle(() => ({
    position: "absolute",
    overflow: "hidden",
    height,
    ...(isExpanded
      ? { left: 14, right: 14 }
      : compactEditorInsets({
          slotX: editorX.value,
          slotWidth: editorWidth.value,
          rowWidth: rowWidth.value,
          isRTL,
        })),
    // The full-width editor must move above the controls in the same frame it widens.
    bottom: isExpanded ? toolbarInset : (compactRowHeight - minimum) / 2,
  }));
  return {
    isExpanded,
    containerStyle: { height: isExpanded ? height + toolbarInset : compactRowHeight },
    editorStyle,
    onRowLayout: (event: { nativeEvent: { layout: { width: number } } }) => {
      rowWidth.set(event.nativeEvent.layout.width);
    },
    onEditorLayout: (event: { nativeEvent: { layout: { x: number; width: number } } }) => {
      // The expanded toolbar gives this slot to the model control. Keep the
      // compact geometry for the return transition, rather than recording zero.
      if (!isExpanded) {
        editorX.set(event.nativeEvent.layout.x);
        editorWidth.set(event.nativeEvent.layout.width);
        setCompactWidth(Math.max(0, event.nativeEvent.layout.width - 8));
      }
    },
    editorProps: {
      singleLineCentered: !isExpanded || (Platform.OS === "android" && height === minimum),
      scrollEnabled: Platform.OS === "android" || contentHeight >= text.lineHeight * 4,
      contentInsetVertical: inset,
      onContentSizeChange: (size: { width: number; height: number }) => {
        setContentSize(size);
      },
      style: { flex: 1 },
    },
  };
}

export interface ThreadComposerProps {
  readonly isDraft?: boolean;
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly bottomInset?: number;
  readonly connectionState: RemoteClientConnectionState;
  readonly environmentLabel: string | null;
  readonly selectedThread: EnvironmentThreadShell;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly hasCompactableConversation: boolean;
  readonly serverConfig: T3ServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly existingAttachments: ReadonlyArray<ChatAttachment>;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: () => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<void>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<void>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  readonly onOpenReplySource?: (reference: MessageReplyReference) => void;
  readonly onReplySentInTimeline?: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => Promise<MessageId | null>;
  readonly onShowUsageLimits: (report: UsageLimitsReport | null) => void;
  readonly canSwitchProvider: boolean;
  readonly onUpdateInteractionMode?: (interactionMode: ProviderInteractionMode) => void;
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

// Android KeyboardStickyView tracks the IME; concurrent timed layout morphs cause jitter.
const COMPOSER_TRANSITION_DURATION_MS = 220;
// Side panes animate dock width; nested horizontal transitions would make the surface trail the toolbar.
const composerHeightTransition: LayoutAnimationFunction = (values) => {
  "worklet";
  const timing = {
    duration: COMPOSER_TRANSITION_DURATION_MS,
    reduceMotion: ReduceMotion.System,
  };
  return {
    initialValues: {
      originX: values.targetOriginX,
      originY: values.currentOriginY,
      width: values.targetWidth,
      height: values.currentHeight,
    },
    animations: {
      originX: values.targetOriginX,
      originY: withTiming(values.targetOriginY, timing),
      width: values.targetWidth,
      height: withTiming(values.targetHeight, timing),
    },
  };
};
const COMPOSER_LAYOUT_TRANSITION = Platform.OS === "android" ? undefined : composerHeightTransition;
// Share of the one-row composer the draft keeps; a long model name truncates first.
const INLINE_EDITOR_MIN_WIDTH = "40%";
const INLINE_EDITOR_HEIGHT = 36;

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

const FOLLOW_UP_ACTION_LABEL = {
  get queue() {
    return currentInterfaceTranslator().message("mobile.ui.queueLabel");
  },
  get steer() {
    return currentInterfaceTranslator().message("mobile.ui.steerNow");
  },
  get restart() {
    return currentInterfaceTranslator().message("mobile.ui.restartTurn");
  },
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  get queue() {
    return currentInterfaceTranslator().message("mobile.ui.runAfterTheCurrentTurn");
  },
  get steer() {
    return currentInterfaceTranslator().message("mobile.ui.interruptWhatTheAgentIsDoing");
  },
  get restart() {
    return currentInterfaceTranslator().message("mobile.ui.startTheTurnOverWithThisMessage");
  },
} as const;

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const translator = useMobileInterfaceTranslator();
  const { presentation } = props;
  const button = (
    <ComposerActionButton
      accessibilityLabel={props.accessibilityLabel}
      size={props.size}
      icon={presentation.icon}
      variant="primary"
      disabled={props.disabled}
      onPress={() => props.onSend()}
    />
  );
  if (!presentation.offersFollowUpChoice || presentation.action === null || props.disabled) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <Menu
      accessibilityLabel={translator.message("mobile.ui.chooseHowToSendThisMessage")}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: FOLLOW_UP_ACTION_LABEL[action],
        subtitle: FOLLOW_UP_ACTION_SUBTITLE[action],
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        props.onSend(nativeEvent.event as ActiveTurnComposerAction)
      }
    >
      {button}
    </Menu>
  );
}

function ComposerSurface(props: {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly animateLayout?: boolean;
}) {
  const colors = useUniwindTheme();
  const targetBorderRadius =
    typeof props.style.borderRadius === "number" ? props.style.borderRadius : 0;
  const shouldAnimate = props.animateLayout !== false && Platform.OS !== "android";
  const animatedBorderRadius = useDerivedValue(() =>
    shouldAnimate
      ? withTiming(targetBorderRadius, {
          duration: COMPOSER_TRANSITION_DURATION_MS,
          reduceMotion: ReduceMotion.System,
        })
      : targetBorderRadius,
  );
  const borderCurve = props.style.borderCurve;
  const animatedShapeStyle = useAnimatedStyle(() => ({
    borderRadius: animatedBorderRadius.value,
    ...(borderCurve ? { borderCurve } : {}),
  }));
  const layoutTransition = shouldAnimate ? COMPOSER_LAYOUT_TRANSITION : undefined;

  // Animate every native frame or glass and content jump to final height inside the clip.
  return (
    <Animated.View
      className={
        Platform.OS === "android" ? undefined : "shadow-[0_6px_28px] shadow-adaptive-black-a15-a35"
      }
      layout={layoutTransition}
      style={[
        animatedShapeStyle,
        Platform.OS === "android"
          ? {
              backgroundColor: themeColorWithAlpha(colors["--color-composer-surface"], 1),
              elevation: 4,
            }
          : { overflow: "hidden" },
      ]}
    >
      <AnimatedGlassSurface
        chrome="none"
        fallbackColor={colors["--color-composer-surface"]}
        fallbackClassName="border border-composer-border"
        glassEffectStyle="regular"
        pointerEvents="none"
        tintColor="transparent"
        layout={layoutTransition}
        style={[{ position: "absolute", inset: 0 }, animatedShapeStyle]}
      >
        {null}
      </AnimatedGlassSurface>
      <Animated.View
        collapsable={false}
        layout={layoutTransition}
        style={[props.style, animatedShapeStyle]}
      >
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

/** Space below the composer pill, inside the bottom inset it is given. */
export const THREAD_COMPOSER_BOTTOM_GUTTER = 6;

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const { themeVariables: materialTheme, interfaceLanguage } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const resourceProtection = useEnvironmentQuery(
    !props.isDraft &&
      (props.serverConfig?.environment.capabilities.resourceProtectionVersion ?? 0) >= 1
      ? serverEnvironment.resourceProtection({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const resourceStatus = resolveMobileResourceProtectionStatus(
    resourceProtection.data,
    props.selectedThread.id,
    interfaceLanguage.language,
  );
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useScaledTextRole("body");
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const [isFocused, setIsFocused] = useState(false);
  const pendingPastedTextAttachmentCountRef = useRef(0);
  const pendingNativeImagePasteCountRef = useRef(0);
  const [pendingPastedTextAttachmentCount, setPendingPastedTextAttachmentCount] = useState(0);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: () => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      // The draft composer edits the new-task flow, which owns its own settings route.
      navigation.dispatch(
        props.isDraft
          ? StackActions.push("NewTaskThreadSettings")
          : StackActions.push("ThreadSettingsSheet", {
              environmentId: props.environmentId,
              threadId: props.selectedThread.id,
              draftKey: composerDraftKey,
            } satisfies ExistingThreadSettingsRouteParams),
      );
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const draft = useComposerDraft(composerDraftKey);
  const { text: draftMessage, attachments: draftAttachments } = draft;
  const selectedProjection = useSelectedThreadProjection();
  const projection =
    selectedProjection?.projection.thread.id === props.selectedThread.id
      ? selectedProjection.projection
      : null;
  const contextSnapshot = projection ? deriveLatestContextWindowSnapshot(projection) : null;
  const threadShells = useThreadShells();
  const projectedThread = projection?.thread;
  const deepPlanOwnerId = (projectedThread ?? props.selectedThread).deepPlanExecution?.runThreadId;
  const supportsThreadFamilies = props.serverConfig?.shellThreadFamilies === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the plan owner's shell available when its implementation opens in another thread.
  useEffect(() => {
    if (!supportsThreadFamilies || !deepPlanOwnerId || deepPlanOwnerId === props.selectedThread.id)
      return;
    return threadFamilies.mount(appAtomRegistry, props.environmentId, deepPlanOwnerId);
  }, [supportsThreadFamilies, deepPlanOwnerId, props.environmentId, props.selectedThread.id]);
  const deepPlan = useMemo(
    () =>
      selectDurableDeepPlan(
        projectedThread
          ? { ...projectedThread, environmentId: props.environmentId }
          : props.selectedThread,
        threadShells,
      ),
    [projectedThread, props.selectedThread, props.environmentId, threadShells],
  );
  const currentDeepPlan = deepPlan && !isDeepPlanLegacyRun(deepPlan) ? deepPlan : null;
  const deepPlanThreadShells = useMemo(
    () => threadShells.filter((shell) => shell.environmentId === props.environmentId),
    [threadShells, props.environmentId],
  );
  const dispatchDeepPlanCommand = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const canDispatchDeepPlan = useAtomValue(
    orchestrationEnvironment.v2.dispatchCommand.permissionAtom(props.environmentId),
  );
  const openLinkedThread = useOpenLinkedThread();
  const [reviewRunId, setReviewRunId] = useState<string | null>(null);
  const closeDeepPlanReview = useCallback(() => setReviewRunId(null), [setReviewRunId]);
  const translator = useMobileInterfaceTranslator();
  const activeHarness = activeMobileHarnessSession(
    props.isDraft ? null : props.selectedThread.id,
    projection?.thread,
    props.selectedThread,
  );
  const refreshHarness = useAtomCommand(agentSettingsEnvironment.harnessChatSync.status, {
    reportFailure: false,
  });
  const canRefreshHarness = useAtomValue(
    agentSettingsEnvironment.harnessChatSync.status.permissionAtom(props.environmentId),
  );
  const [refreshingHarness, setRefreshingHarness] = useState(false);
  const refreshHarnessStatus = async () => {
    if (refreshingHarness || !canRefreshHarness) return;
    setRefreshingHarness(true);
    const result = await refreshHarness({
      environmentId: props.environmentId,
      input: { threadId: props.selectedThread.id },
    });
    setRefreshingHarness(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        translator.message("chat.harness.statusRefreshFailed"),
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const sourceFocused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      sourceFocused.current = true;
      return () => {
        sourceFocused.current = false;
      };
    }, []),
  );
  const replies = useThreadMessageReplies({
    thread: props.isDraft ? null : { ...props.selectedThread, environmentId: props.environmentId },
    connected: props.connectionState === "connected",
    serverConfig: props.serverConfig,
    deviceSettings: AsyncResult.isSuccess(preferencesResult)
      ? preferencesResult.value.betterT3Device
      : undefined,
    presentation: AsyncResult.isSuccess(preferencesResult)
      ? preferencesResult.value.replyPresentation
      : undefined,
    captureSourceNavigation: () => {
      const sourceState = navigation.getState();
      return () =>
        sourceFocused.current && navigation.isFocused() && navigation.getState() === sourceState;
    },
    onOpenReplyThread: (threadId) =>
      openLinkedThread({ environmentId: props.environmentId, threadId }),
    onSentInTimeline: props.onReplySentInTimeline,
  });
  const composerMode = resolveComposerMode(
    draft.composerMode,
    draft.interactionMode ?? props.selectedThread.interactionMode,
  );
  const setComposerMode = (mode: ComposerMode) =>
    updateComposerDraftSettings(composerDraftKey, {
      composerMode: mode,
      interactionMode: getProviderInteractionMode(mode),
    });
  const savePreferences = useAtomSet(updateMobilePreferencesAtom);
  const fetchToggleOffered =
    props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined &&
    composerMode !== "chat" &&
    !draft.messageReply;
  const fetchEnabled =
    AsyncResult.isSuccess(preferencesResult) && preferencesResult.value.experimentalFetch === true;
  const assemblyAiKey = props.serverConfig?.settings.speechTranscription.assemblyAi.apiKey;
  const voiceConfigured =
    props.serverConfig !== null &&
    resolveBetterT3FeatureFlag(
      props.serverConfig.settings.betterT3Environment,
      "voice.assemblyAi",
    ) &&
    (assemblyAiKey?.valueRedacted === true || (assemblyAiKey?.value.trim().length ?? 0) > 0);
  const voiceDictation = useNativeAssemblyAiDictation({
    configured: voiceConfigured,
    environmentId: props.environmentId,
    projectId: props.selectedThread.projectId,
    threadId: props.isDraft ? undefined : props.selectedThread.id,
    processingSupported:
      props.serverConfig?.environment.capabilities.supportsSpeechDictationProcessing === true,
    lifecycleKey: composerDraftKey,
    draftText: draftMessage,
    readDraftText: () => getComposerDraftSnapshot(composerDraftKey).text,
    draftReferences: draft.voiceFileReferences,
    outputLanguage:
      AsyncResult.isSuccess(preferencesResult) &&
      preferencesResult.value.voiceInputOutputLanguage === "english"
        ? "english"
        : "native",
    onChangeDraftText: (text, references) =>
      setComposerDraftText(composerDraftKey, text, references),
    onNotice: (title, error) => Dialog.alert(title, error.message),
  });
  const queuedEdit = props.queuedEdit ?? null;
  const draftLibraryOffered = !queuedEdit && !draft.messageReply;
  const [draftLibraryOpen, setDraftLibraryOpen] = useState(false);
  const improvePrompt = useAtomCommand(serverEnvironment.improvePrompt, { reportFailure: false });
  const canImprovePrompt = useAtomValue(
    serverEnvironment.improvePrompt.permissionAtom(props.environmentId),
  );
  const [improvingPrompt, setImprovingPrompt] = useState(false);
  const promptImprovementPending = useRef(false);
  const improveDraft = async () => {
    if (!canImprovePrompt || promptImprovementPending.current) return;
    const snapshot = getComposerDraftSnapshot(composerDraftKey);
    if (!snapshot.text.trim()) return;
    promptImprovementPending.current = true;
    setImprovingPrompt(true);
    const result = await settlePromise(async () => {
      const improved = await translateVoiceDictationResult(
        { text: snapshot.text.trim(), references: snapshot.voiceFileReferences ?? [] },
        async (text) => {
          const result = await improvePrompt({
            environmentId: props.environmentId,
            input: { projectId: props.selectedThread.projectId, text },
          });
          if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
          return result.value.text;
        },
      );
      if (getComposerDraftSnapshot(composerDraftKey).text === snapshot.text)
        setComposerDraftText(composerDraftKey, improved.text, improved.references);
    });
    promptImprovementPending.current = false;
    setImprovingPrompt(false);
    if (AsyncResult.isFailure(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        translator.message("mobile.ui.couldNotImprovePrompt"),
        error instanceof Error ? error.message : String(error),
      );
    }
  };
  const hasContent =
    draftMessage.trim().length > 0 ||
    draftAttachments.length > 0 ||
    (queuedEdit?.existingAttachments.length ?? 0) > 0;
  const stripAttachments = composerStripAttachments(draftAttachments);
  const showStopAction = !hasContent && props.canStopThread && queuedEdit === null;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !showStopAction && queuedEdit === null && onResumeQueue !== null;
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const attachmentsUploading =
    props.connectionState === "connected" &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const sendPresentation = resolveComposerSendPresentation({
    editingQueuedMessage: queuedEdit !== null,
    running: props.activeThreadBusy,
    canSteer: props.canSteerActiveTurn,
    followUpBehavior: props.followUpBehavior,
    deliveryDeferred:
      props.connectionState !== "connected" || props.queueCount > 0 || attachmentsUploading,
  });
  const sendLabel = sendPresentation.label;
  const currentModelSelection = draft.modelSelection ?? props.selectedThread.modelSelection;
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      props.serverConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus = (() => {
    if (!props.serverConfig) return null;
    return (
      props.serverConfig.providers.find((p) => p.instanceId === currentModelSelection.instanceId) ??
      null
    );
  })();
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      draftKey: composerDraftKey,
    });
  };
  const { onSendMessage, onChangeDraftMessage, onShowUsageLimits } = props;
  const usageLimitsOffered =
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
    );
  const openUsageLimits = () => {
    const report = collectProviderUsageLimits(
      currentModelSelection.instanceId,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      // oxlint-disable-next-line react/purity -- The usage action computes reset times when the user opens it.
      Date.now(),
    );
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        translator.message("mobile.ui.usageLimitsUnavailable"),
        translator.message("mobile.ui.thisProviderDoesNotCurrentlyReportLimits"),
      );
    }
    return report !== null;
  };

  const mentionableEnvironments = useMentionableEnvironments();
  const unavailableModes = composerModeAvailability(
    {
      provider: selectedProviderStatus,
      capabilities: props.serverConfig?.environment.capabilities,
      connected: props.connectionState === "connected",
      planningEnabled: props.onUpdateInteractionMode !== undefined,
      multipleModels: draft.additionalModelSelections?.some(
        (selection) =>
          selection.instanceId !== currentModelSelection.instanceId ||
          selection.model !== currentModelSelection.model,
      ),
    },
    translator,
  );
  const sideChatsAvailable =
    !props.isDraft &&
    !queuedEdit &&
    !draft.messageReply &&
    props.canOperateThread &&
    props.connectionState === "connected" &&
    props.serverConfig?.environment.capabilities.sideChats === true &&
    props.selectedThread.lineage.sideChat !== true &&
    props.selectedThread.lineage.relationshipToParent !== "subagent";
  const openSideChat = useComposerSideChat({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    available: sideChatsAvailable,
  });
  const startSideChat = async (prompt?: string) => {
    try {
      return await openSideChat(prompt);
    } catch (error) {
      Dialog.alert(
        translator.message("mobile.composer.sideFailed"),
        error instanceof Error ? error.message : String(error),
      );
      return false;
    }
  };
  const composerMenu = useComposerCommandMenu({
    draftMessage: draftMessage,
    ownerKey: composerDraftKey,
    environmentId: props.environmentId,
    threadShells: useVisibleThreadShells(),
    environments: offersLinkedEnvironments(props.serverConfig)
      ? mentionableEnvironments
      : NO_MACHINES,
    linkedEnvironments: useLinkedEnvironments(props.environmentId),
    currentThreadId: props.selectedThread.id,
    projectCwd: props.projectCwd,
    pullRequestProjectId: props.serverConfig ? (project?.id ?? null) : null,
    pullRequestRepository: project?.repositoryIdentity?.displayName ?? null,
    threadPullRequests: props.selectedThread.pullRequests,
    selectedProviderStatus,
    hasThread: !props.isDraft,
    sideChatAvailable: sideChatsAvailable,
    hasCompactableConversation: props.hasCompactableConversation,
    onChangeDraftMessage: props.onChangeDraftMessage,
    onUpdateComposerMode:
      draft.messageReply || unavailableModes["deep-plan"] ? undefined : setComposerMode,
    onUpdateInteractionMode: unavailableModes.plan ? undefined : props.onUpdateInteractionMode,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits:
      usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined,
  });
  const voiceInput = useVoiceInputController({
    ownerKey: composerDraftKey,
    label: props.selectedThread.title || translator.message("mobile.ui.untitledThread"),
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    subscribeToDraftChanges: (onChange) => appAtomRegistry.subscribe(composerDraftsAtom, onChange),
    selection: composerMenu.selection,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: composerMenu.onSelectionChange,
  });
  const voiceSubmissionActive = voiceInput.blocksSubmission || voiceDictation.active;
  const isNonVoiceSubmissionLocked =
    improvingPrompt ||
    props.interactionLocked === true ||
    queuedEdit?.saving === true ||
    replies.sending;
  const isSubmissionLocked = isNonVoiceSubmissionLocked || voiceSubmissionActive;
  const isVoiceSubmissionActive = () => voiceInput.isActive() || voiceDictation.isActive();
  const canFinishDictation =
    voiceInput.state.phase === "recording" || voiceDictation.state === "recording";
  const compactThread = useAtomCommand(serverEnvironment.compactThread, { reportFailure: false });
  const canCompactThread = useAtomValue(
    serverEnvironment.compactThread.permissionAtom(props.environmentId),
  );
  const [compacting, setCompacting] = useState(false);
  const compactionInFlight = useRef(false);
  const compactOffered =
    !props.isDraft &&
    currentModelSelection.instanceId === props.selectedThread.modelSelection.instanceId &&
    selectedProviderStatus?.slashCommands.some((command) => command.name === "compact");
  const compactDisabledReason =
    !compactOffered ||
    !canCompactThread ||
    props.connectionState !== "connected" ||
    props.activeThreadBusy ||
    !props.hasCompactableConversation ||
    isNonVoiceSubmissionLocked ||
    compacting ||
    queuedEdit ||
    activeHarness
      ? translator.message("mobile.composer.compactUnavailable")
      : null;
  const performCompact = async () => {
    if (compactDisabledReason || isVoiceSubmissionActive() || compactionInFlight.current)
      return false;
    compactionInFlight.current = true;
    setCompacting(true);
    return await (async () => {
      const result = await compactThread({
        environmentId: props.environmentId,
        input: { threadId: props.selectedThread.id },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      return true;
    })()
      .catch((error) => {
        Dialog.alert(
          translator.message("mobile.composer.compactFailed"),
          error instanceof Error ? error.message : String(error),
        );
        return false;
      })
      .finally(() => {
        compactionInFlight.current = false;
        setCompacting(false);
      });
  };
  const now = useNowMinuteMs();
  const [keepHistoryFor, setKeepHistoryFor] = useState<string | null>(null);
  const historyScope = JSON.stringify([composerDraftKey, contextSnapshot?.updatedAt]);
  const keepFullHistory = keepHistoryFor === historyScope;
  const offerCompaction =
    compactDisabledReason === null &&
    !draft.messageReply &&
    props.queueCount === 0 &&
    composerMode !== "deep-plan" &&
    contextSnapshot != null &&
    props.serverConfig != null &&
    resolveIdleCompaction(props.serverConfig.settings, currentModelSelection.instanceId) !==
      "off" &&
    shouldOfferResumeCompaction({
      provider: selectedProviderStatus?.driver,
      usedTokens: contextSnapshot.usedTokens,
      updatedAt: contextSnapshot.updatedAt,
      promptCacheTtlMs: projection?.providerTurns.findLast((turn) => turn.tokenUsage)?.tokenUsage
        ?.promptCacheTtlMs,
      now: new Date(now).toISOString(),
    });
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
  );
  const isVoiceInputPresented = voicePresentation.statusLabel !== null;
  const isExpanded =
    draft.messageReply !== undefined ||
    voiceDictation.active ||
    isFocused ||
    settingsSheetPresentation.keepsComposerExpanded;
  const { layout, setComposerEditing } = useAdaptiveWorkspaceLayout();
  const floatingSidebarComposer = useAndroidFloatingTabs() && layout.usesSplitView;
  const usesLargeControls =
    useSidebarWorkspaceTabs() === "picker" || (Platform.OS === "ios" && Platform.isPad);
  const controlSize = Platform.OS === "android" || usesLargeControls ? "large" : "regular";
  const { height: toolbarHeight } = useComposerButtonSizing(controlSize);
  const surfacePaddingVertical = usesLargeControls
    ? 9
    : floatingSidebarComposer
      ? 6
      : Platform.OS === "android"
        ? 4
        : 2;
  const sidePadding = Platform.OS === "android" ? 4 : 0;
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  const compactAttachmentLimit = compactRowWidth >= 500 ? 3 : 1;
  const { width: windowWidth } = useWindowDimensions();
  const meterEnabled =
    !AsyncResult.isSuccess(preferencesResult) ||
    preferencesResult.value.contextWindowMeterEnabled !== false;
  const showResumeChoice = offerCompaction && !voiceSubmissionActive;
  const showContextControl = contextSnapshot !== null && (meterEnabled || showResumeChoice);
  const compactEditor = useCompactComposerEditor(
    bodyText,
    draftMessage,
    Math.min(windowWidth, props.contentMaxWidth ?? windowWidth) -
      COMPOSER_EDITOR_SIDE_CHROME -
      sidePadding * 2,
    toolbarHeight,
  );
  const showsCompactDictation = isVoiceInputPresented;
  const isToolbarVisible = isVoiceInputPresented;
  const hasEditingAttachments =
    (queuedEdit !== null && queuedEdit.existingAttachments.length > 0) ||
    stripAttachments.length > 0;
  const attachmentBlockReason = composerAttachmentUploadBlockReason({
    environmentId: props.environmentId,
    attachments: draftAttachments,
    connected: props.connectionState === "connected",
    serverConfig: props.serverConfig,
    states: uploadStates,
  });
  const contextImports = useAtomValue(composerContextImportsAtom);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? translator.message("mobile.settings.agents.saving") : null) ??
    props.sendBlockedReason ??
    (activeHarness && !draft.messageReply
      ? translator.message("chat.harness.sendingPaused")
      : null) ??
    (pendingPastedTextAttachmentCount > 0
      ? translator.message("mobile.ui.attachingPastedText")
      : null) ??
    attachmentBlockReason ??
    (composerMode === "deep-plan" &&
    !draft.messageReply &&
    !parseMobileSideChatCommand(draftMessage)
      ? resolveDeepPlanningAvailability({
          capabilities: props.serverConfig?.environment.capabilities,
          provider: selectedProviderStatus,
        }).reason
      : null);
  const sendAllowed =
    (props.canOperateThread || props.connectionState !== "connected") &&
    !contextImports[composerDraftKey] &&
    !isNonVoiceSubmissionLocked &&
    sendBlockedReason === null &&
    !modelUnavailable;
  const canSend = sendAllowed && (voiceSubmissionActive ? canFinishDictation : hasContent);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the workspace layout's composer-editing flag when the composer unmounts
  useEffect(() => () => setComposerEditing(false), [setComposerEditing]);
  // A pending sheet presentation or focus restore has no composer left to act on.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes the pending settings sheet presentation and focus restore on unmount
  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(source, composerImageGallery(draftAttachments)),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) inputRef.current?.focus();
      }, 100);
    }
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
    setComposerEditing(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
    setComposerEditing(false);
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction) => {
    if (
      isNonVoiceSubmissionLocked ||
      isVoiceSubmissionActive() ||
      sendBlockedReason !== null ||
      pendingPastedTextAttachmentCountRef.current > 0 ||
      pendingNativeImagePasteCountRef.current > 0
    )
      return;
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    if (
      !draftAtSend.messageReply &&
      usageLimitsOffered &&
      isUsageLimitsCommand(draftAtSend.text) &&
      draftAtSend.attachments.length === 0
    ) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        pendingPastedTextAttachmentCountRef.current === 0 &&
        pendingNativeImagePasteCountRef.current === 0 &&
        sameComposerDraftState(draft, draftAtSend)
      );
    };
    const sideCommand =
      !draftAtSend.messageReply && !queuedEdit
        ? parseMobileSideChatCommand(draftAtSend.text)
        : null;
    if (sideCommand) {
      await (async () => {
        if (!sideChatsAvailable)
          Dialog.alert(translator.message("mobile.composer.sideUnavailable"));
        else if (
          draftAtSend.attachments.length ||
          draftAtSend.context ||
          draftAtSend.voiceFileReferences?.length
        )
          Dialog.alert(translator.message("mobile.composer.sideTextOnly"));
        else if (await startSideChat(sideCommand.prompt)) {
          if (stillSendable()) onChangeDraftMessage("");
        }
      })().finally(() => {
        inFlightThreadIdsRef.current.delete(threadKey);
      });
      return;
    }
    const compactBeforeSend = shouldCompactBeforeSend({
      offered: offerCompaction,
      keepFullHistory,
      text: draftAtSend.text,
    });
    if (compactBeforeSend && (!(await performCompact()) || !stillSendable())) {
      inFlightThreadIdsRef.current.delete(threadKey);
      return;
    }
    const sent = await settlePromise(() =>
      draftAtSend.messageReply
        ? replies.sendReply(draftAtSend)
        : onSendMessage(compactBeforeSend ? "queue" : followUp, stillSendable),
    );
    inFlightThreadIdsRef.current.delete(threadKey);
    if (AsyncResult.isFailure(sent)) {
      console.error("[composer] send failed", squashAtomCommandFailure(sent));
      return;
    }
    if (sent.value === null) return;
    // Arm after send so preference reads and native Activity startup do not delay tap-frame feedback.
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: props.environmentId,
      threadTitle: props.selectedThread.title,
      projectTitle: props.environmentLabel ?? "T3 Code",
    });
  };

  const sendDictatedDraft = useRef<
    ((draftKey: string, followUp?: ActiveTurnComposerAction) => Promise<void>) | null
  >(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A recording can finish after the composer changes or unmounts.
  useLayoutEffect(() => {
    sendDictatedDraft.current = async (draftKey, followUp) => {
      if (draftKey !== composerDraftKey || !sourceFocused.current || !sendAllowed) return;
      const current = getComposerDraftSnapshot(composerDraftKey);
      if (
        current.text.trim() ||
        current.attachments.length ||
        queuedEdit?.existingAttachments.length
      )
        await handleSend(followUp);
    };
    return () => {
      sendDictatedDraft.current = null;
    };
  });
  const requestSend = (followUp?: ActiveTurnComposerAction) => {
    if (!isVoiceSubmissionActive()) {
      void handleSend(followUp);
      return;
    }
    if (!sendAllowed || !canFinishDictation) return;
    const onComplete = () => void sendDictatedDraft.current?.(composerDraftKey, followUp);
    if (voiceDictation.state === "recording") void voiceDictation.stop(onComplete);
    else void voiceInput.stop(onComplete);
  };

  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    props.serverConfig,
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const proposedPlan = projection?.plans.findLast(
    (plan) =>
      plan.kind === "proposed_plan" && (plan.status === "active" || plan.status === "draft"),
  );
  const awaitingDeepPlanApproval = currentDeepPlan?.phase === "awaitingApproval";
  const readyPlanMarkdown = useMemo(
    () =>
      awaitingDeepPlanApproval
        ? formatDeepPlanForDisplay(currentDeepPlan, translator)
        : composerMode === "plan" && proposedPlan?.kind === "proposed_plan"
          ? proposedPlan.markdown
          : null,
    [awaitingDeepPlanApproval, currentDeepPlan, translator, composerMode, proposedPlan],
  );
  const canControlDeepPlan =
    currentDeepPlan &&
    (currentDeepPlan.threadId === props.selectedThread.id ||
      currentDeepPlan.approval?.lanes[0]?.threadId === props.selectedThread.id);
  const controlDeepPlan = async (action: DeepPlanControl) => {
    if (!currentDeepPlan || !canDispatchDeepPlan || props.connectionState !== "connected") return;
    const metadata = makeQueuedMessageMetadata();
    const result = await dispatchDeepPlanCommand({
      environmentId: props.environmentId,
      input: {
        type: "thread.deep-plan.update",
        commandId: CommandId.make(metadata.commandId),
        threadId: currentDeepPlan.threadId,
        runId: currentDeepPlan.id,
        expectedRevision: currentDeepPlan.revision,
        operationId: metadata.commandId,
        createdAt: metadata.createdAt,
        mutation: { type: action },
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  };
  const openSettings = () => {
    settingsSheetPresentation.open();
  };

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    settingsSheetPresentation.onDismissed();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the native stack's finishTransitioning event to restore the keyboard after a sheet dismisses
  useEffect(
    () =>
      // The native-stack patch exposes UIKit dismissal completion; restore the keyboard then.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  // Removable attachments: inside the card, or above the focused one-row composer.
  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && queuedEdit.existingAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEdit.existingAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </Animated.View>
      ) : null}
      {stripAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={stripAttachments}
            onRemove={isSubmissionLocked ? () => undefined : props.onRemoveDraftImage}
            onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
            onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
            onPressDocument={
              isSubmissionLocked
                ? undefined
                : (attachment) =>
                    openDraftDocument({
                      attachmentId: attachment.id,
                      name: attachment.name,
                      mimeType: attachment.mimeType,
                      sizeBytes: attachment.sizeBytes,
                    })
            }
          />
        </Animated.View>
      ) : null}
    </>
  ) : null;

  const modelControl = (
    <View className="min-w-0 shrink flex-row items-center">
      {props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined ? (
        <ComposerActionButton
          accessibilityLabel={translator.message("mobile.thread.improvePrompt")}
          size={controlSize}
          variant="quiet"
          icon="sparkles"
          disabled={!canImprovePrompt || isSubmissionLocked || !draftMessage.trim()}
          onPress={() => void improveDraft()}
        />
      ) : null}
      {fetchToggleOffered ? (
        <ComposerInlineControl
          size={controlSize}
          accessibilityLabel={translator.message(
            fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
          )}
          disabled={isSubmissionLocked || !AsyncResult.isSuccess(preferencesResult)}
          icon="magnifyingglass"
          iconOnly={Platform.OS === "android" || !compactEditor.isExpanded}
          label={translator.message(
            fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
          )}
          selected={fetchEnabled}
          showChevron={false}
          onPress={() => savePreferences({ experimentalFetch: !fetchEnabled })}
        />
      ) : null}
      {!draft.messageReply ? (
        <ComposerModeControl
          mode={composerMode}
          disabled={isSubmissionLocked}
          iconOnly={!compactEditor.isExpanded}
          size={controlSize}
          onChange={setComposerMode}
          unavailable={unavailableModes}
        />
      ) : null}
      <ComposerModelControl
        size={controlSize}
        modelOption={currentModelOption}
        selection={currentModelSelection}
        provider={selectedProviderStatus?.driver}
        reportedSelection={props.reportedModelSelection}
        autoReasoningEffort={threadAutoReasoningEffort(
          currentModelSelection,
          projection?.runs.at(-1),
        )}
        prompt={draftMessage}
        surfaceColor={composerPanel}
        iconOnly={!compactEditor.isExpanded}
        onPress={openSettings}
      />
    </View>
  );

  const contextControl =
    showContextControl && contextSnapshot ? (
      <ThreadContextMeter
        snapshot={contextSnapshot}
        showRing={meterEnabled}
        resumeCompaction={
          showResumeChoice
            ? {
                keepFullHistory,
                onKeepFullHistoryChange: (keep) => setKeepHistoryFor(keep ? historyScope : null),
              }
            : undefined
        }
        onCompact={compactOffered ? () => void performCompact() : undefined}
        compactDisabledReason={
          voiceSubmissionActive
            ? translator.message("mobile.composer.compactUnavailable")
            : compactDisabledReason
        }
      />
    ) : null;

  const attachmentButton = (
    <ComposerAttachmentButton
      size={controlSize}
      disabled={isSubmissionLocked}
      supportsFiles={props.serverConfig !== null}
      onPickMedia={props.onPickDraftMedia}
      onPickFiles={props.onPickDraftFiles}
      onOpenDrafts={
        draftLibraryOffered
          ? () => {
              Keyboard.dismiss();
              setDraftLibraryOpen(true);
            }
          : undefined
      }
    />
  );
  const attachmentThumbnails =
    !isExpanded && stripAttachments.length > 0 ? (
      <View className="h-[44px] shrink-0 flex-row items-center gap-1 pl-1">
        {stripAttachments.slice(0, compactAttachmentLimit).map((attachment) => (
          <ComposerAttachmentThumbnail
            environmentId={props.environmentId}
            key={attachment.id}
            attachment={attachment}
            size={30}
            borderRadius={8}
            compact
            onPressPreview={isSubmissionLocked ? undefined : onPressPreview}
            onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
          />
        ))}
        {stripAttachments.length > compactAttachmentLimit ? (
          <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
            <Text className="text-foreground-muted text-2xs font-t3-bold">
              +{stripAttachments.length - compactAttachmentLimit}
            </Text>
          </View>
        ) : null}
      </View>
    ) : null;
  const primaryActions = (
    <>
      {voiceConfigured ? (
        <NativeVoiceDictationControl
          size={controlSize}
          state={voiceDictation.state}
          audioWaveform={voiceDictation.audioWaveform}
          disabled={voiceInput.isBusy || replies.sending || !voiceDictation.permitted}
          onStart={voiceDictation.start}
          onStop={voiceDictation.stop}
          onCancel={voiceDictation.cancel}
          canRestoreOriginal={Platform.OS !== "android" && voiceDictation.canRestoreOriginal}
          onRestoreOriginal={voiceDictation.restoreOriginal}
        />
      ) : (
        <ComposerDictationStartAction
          size={controlSize}
          state={voiceInput.state}
          isAvailable={voiceInput.isAvailable}
          disabled={isSubmissionLocked}
          onStart={voiceInput.start}
          onCancel={voiceInput.cancel}
        />
      )}
      {showStopAction && !voiceSubmissionActive ? (
        <ComposerActionButton
          size={controlSize}
          accessibilityLabel={translator.message("mobile.ui.stopAgent")}
          icon="stop.fill"
          variant="danger"
          disabled={!props.canOperateThread}
          onPress={props.onStopThread}
        />
      ) : showResumeAction && !voiceSubmissionActive ? (
        <ComposerActionButton
          size={controlSize}
          accessibilityLabel={translator.message("mobile.ui.resumeThread")}
          icon="play"
          disabled={!props.canOperateThread || resumingQueue}
          onPress={() => void handleResumeQueue()}
        />
      ) : (
        <SendActionButton
          size={controlSize}
          accessibilityLabel={sendBlockedReason ?? sendLabel}
          presentation={sendPresentation}
          disabled={!canSend}
          onSend={requestSend}
        />
      )}
    </>
  );

  return (
    <Animated.View
      pointerEvents="box-none"
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
      }}
    >
      {Platform.OS !== "android" ? (
        <View
          className="absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
          pointerEvents="none"
        />
      ) : null}
      <View
        pointerEvents="box-none"
        className="relative w-full self-center android:rounded-2xl android:bg-thread-canvas"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {props.draftControls}
        {activeHarness ? (
          <View className="mb-2 gap-1 px-2">
            <Text className="text-sm text-foreground-muted">
              {translator.message("chat.harness.activeElsewhere", {
                provider: activeHarness.providerLabel,
              })}
            </Text>
            <Button
              label={translator.message(
                refreshingHarness ? "chat.harness.checking" : "chat.harness.checkAgain",
              )}
              tone="text"
              disabled={
                refreshingHarness || !canRefreshHarness || props.connectionState !== "connected"
              }
              onPress={() => void refreshHarnessStatus()}
            />
          </View>
        ) : null}
        {resourceStatus ? (
          <Text
            accessibilityRole="text"
            accessibilityLiveRegion="polite"
            className="mb-2 px-2 text-sm text-foreground-muted"
          >
            {resourceStatus.label}
          </Text>
        ) : null}
        {!props.isDraft &&
        props.serverConfig &&
        (props.serverConfig.environment.capabilities.projectIndexingVersion ?? 0) >= 1 ? (
          <ProjectIndexChatStatus
            environmentId={props.environmentId}
            projectId={props.selectedThread.projectId}
            threadId={props.selectedThread.id}
            config={props.serverConfig}
            projectLabel={project?.title ?? props.selectedThread.title}
            onOpenIndex={() =>
              navigation.dispatch(
                StackActions.push("KnowledgeGraph", {
                  environmentId: String(props.environmentId),
                  projectId: String(props.selectedThread.projectId),
                  threadId: String(props.selectedThread.id),
                }),
              )
            }
            onOpenSettings={() =>
              navigation.dispatch(
                StackActions.push("SettingsProjectIndexing", {
                  environmentId: String(props.environmentId),
                  projectId: String(props.selectedThread.projectId),
                }),
              )
            }
          />
        ) : null}
        {!props.isDraft ? (
          <ThreadReplyTopicStatus
            environmentId={props.environmentId}
            threadId={props.selectedThread.id}
          />
        ) : null}
        {draftLibraryOpen && draftLibraryOffered ? (
          <ComposerDraftLibrary
            draftKey={composerDraftKey}
            environmentId={props.environmentId}
            disabled={isSubmissionLocked}
            messages={projection?.messages ?? []}
            onClose={() => setDraftLibraryOpen(false)}
          />
        ) : null}
        {Platform.OS !== "android" && contextControl ? (
          <View className="items-end px-3">{contextControl}</View>
        ) : null}
        {deepPlan ? (
          <DeepPlanChecklist
            run={deepPlan}
            environmentId={props.environmentId}
            threadId={props.selectedThread.id}
            threadShells={deepPlanThreadShells}
            controlsDisabled={!canDispatchDeepPlan || props.connectionState !== "connected"}
            deepPlanSupported={
              resolveDeepPlanningAvailability({
                capabilities: props.serverConfig?.environment.capabilities,
                provider: selectedProviderStatus,
                connected: props.connectionState === "connected",
              }).supported
            }
            onControl={canControlDeepPlan ? controlDeepPlan : undefined}
            onOpenThread={(threadId) =>
              openLinkedThread({ environmentId: props.environmentId, threadId })
            }
          />
        ) : null}
        {readyPlanMarkdown && !props.activeThreadBusy ? (
          <ComposerPlanBanner
            markdown={readyPlanMarkdown}
            title={
              awaitingDeepPlanApproval
                ? (currentDeepPlan?.plan?.goal ?? null)
                : proposedPlanTitle(readyPlanMarkdown)
            }
            deepPlan={awaitingDeepPlanApproval}
            modelSelection={currentModelSelection}
            descriptors={resolveProviderOptionDescriptors({
              capabilities: currentModelOption?.capabilities,
              selections: currentModelSelection.options,
            })}
            autoReasoningEffort={threadAutoReasoningEffort(
              currentModelSelection,
              projection?.runs.at(-1),
            )}
          />
        ) : null}
        {currentDeepPlan?.plan ? (
          <View className="px-3 pb-2">
            <Button
              label={translator.message("mobile.composer.reviewDeepPlan")}
              tone="deep-plan"
              onPress={() => setReviewRunId(currentDeepPlan.id)}
            />
          </View>
        ) : null}
        {currentDeepPlan?.plan && reviewRunId === currentDeepPlan.id ? (
          <ThreadDetailSheet
            title={translator.message("chat.deepPlan.label")}
            onClose={closeDeepPlanReview}
          >
            <DeepPlanReviewCard
              run={currentDeepPlan}
              environmentId={props.environmentId}
              workspaceRoot={props.projectCwd}
              onActionComplete={closeDeepPlanReview}
            />
          </ThreadDetailSheet>
        ) : null}
        {draft.messageReply ? (
          <MessageReplyPreview
            reference={draft.messageReply.replyTo}
            onOpenSource={
              props.onOpenReplySource
                ? () => props.onOpenReplySource?.(draft.messageReply!.replyTo)
                : undefined
            }
            onCancel={replies.cancelReply}
          />
        ) : null}
        {composerMode === "deep-plan" &&
        !draft.messageReply &&
        (!currentDeepPlan ||
          currentDeepPlan.phase === "completed" ||
          currentDeepPlan.phase === "cancelled") ? (
          <DeepPlanSources
            environmentId={props.environmentId}
            projectId={props.selectedThread.projectId}
            threadId={props.selectedThread.id}
            selected={draft.deepPlanSourceRefs ?? []}
            includeProjectChats={draft.deepPlanIncludeProjectChats === true}
            disabled={isSubmissionLocked}
            onChange={(deepPlanSourceRefs, include) =>
              updateComposerDraftSettings(composerDraftKey, {
                deepPlanSourceRefs,
                deepPlanIncludeProjectChats: include ? true : undefined,
              })
            }
          />
        ) : null}
        {!isSubmissionLocked &&
        composerMenu.trigger &&
        (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request") ? (
          <ComposerPopoverAnchor>
            <ComposerCommandPopover
              items={composerMenu.items}
              triggerKind={composerMenu.trigger.kind}
              isLoading={composerMenu.isLoading}
              error={composerMenu.error}
              onSelect={composerMenu.onSelect}
            />
          </ComposerPopoverAnchor>
        ) : null}

        {selectedProviderStatus?.compatibilityAdvisory?.message &&
        (selectedProviderStatus.compatibilityAdvisory.status === "unsupported" ||
          selectedProviderStatus.compatibilityAdvisory.status === "broken") ? (
          <Text
            accessibilityRole={
              selectedProviderStatus.compatibilityAdvisory.status === "broken" ? "alert" : undefined
            }
            accessibilityLiveRegion={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "assertive"
                : "polite"
            }
            className={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "bg-danger px-3 py-2 text-xs text-danger-foreground"
                : "px-3 py-2 text-xs text-foreground"
            }
          >
            {selectedProviderStatus.compatibilityAdvisory.message}
          </Text>
        ) : null}
        {modelUnavailable ? (
          <Button
            label={translator.message("mobile.ui.modelUnavailableOpenModelSettings")}
            tone="text"
            onPress={openSettings}
          />
        ) : null}
      </View>
      <View
        pointerEvents="box-none"
        className="w-full self-center"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
            paddingHorizontal: sidePadding,
          }}
        >
          {isExpanded ? editingAttachments : null}
          <View
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
              setCompactRowWidth(event.nativeEvent.layout.width);
            }}
          >
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={showsCompactDictation}
            >
              {Platform.OS !== "android" ? attachmentButton : null}
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded || stripAttachments.length > 0
                        ? 0
                        : INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View
                style={[
                  compactEditor.editorStyle,
                  showsCompactDictation ? { display: "none" } : undefined,
                ]}
              >
                <View className="min-w-0 flex-1">
                  <ComposerEditor
                    hidden={props.hidden}
                    draftKey={composerDraftKey}
                    environmentId={props.environmentId}
                    onOpenMention={(path) => {
                      Keyboard.dismiss();
                      if (props.isDraft) {
                        navigation.navigate("NewTaskFile", {
                          environmentId: String(props.environmentId),
                          cwd: props.projectCwd ?? undefined,
                          path: fileRoutePathSegments(path),
                        });
                      } else {
                        navigation.navigate("ThreadFile", {
                          environmentId: String(props.environmentId),
                          threadId: String(props.selectedThread.id),
                          path: fileRoutePathSegments(path),
                        });
                      }
                    }}
                    onOpenAttachment={openDraftDocument}
                    chipsInert={!isExpanded}
                    onInertChipPress={() => inputRef.current?.focus()}
                    ref={inputRef}
                    multiline
                    value={draftMessage}
                    // The save uses a draft snapshot; further typing would be discarded on success.
                    readOnly={isSubmissionLocked}
                    skills={composerMenu.skills}
                    selection={composerMenu.selection}
                    onChangeText={(text) => {
                      if (!isSubmissionLocked) props.onChangeDraftMessage(text);
                    }}
                    onSelectionChange={composerMenu.onSelectionChange}
                    onPasteImages={(uris) => {
                      if (isSubmissionLocked) return;
                      pendingNativeImagePasteCountRef.current += 1;
                      void props.onNativePasteImages(uris).finally(() => {
                        pendingNativeImagePasteCountRef.current -= 1;
                      });
                    }}
                    onPasteText={(paste) => {
                      if (isSubmissionLocked) return;
                      const insertPaste = () => {
                        const insertion = replaceTextSelection({
                          value: paste.value,
                          selection: paste.selection,
                          text: paste.text,
                        });
                        const selection = { start: insertion.cursor, end: insertion.cursor };
                        props.onChangeDraftMessage(insertion.value);
                        composerMenu.onSelectionChange(selection);
                      };
                      const capabilities = props.serverConfig?.environment.capabilities;
                      const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
                      const maxBytes =
                        advertisedMax === undefined
                          ? null
                          : clampFileAttachmentUploadBytes(advertisedMax);
                      const wouldExceedInputLimit =
                        paste.value.length -
                          Math.max(0, paste.selection.end - paste.selection.start) +
                          paste.text.length >
                        PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
                      const canAttach =
                        maxBytes !== null &&
                        countComposerDraftAttachmentsAfterSelection(composerDraftKey, {
                          text: paste.value,
                          ...paste.selection,
                        }) < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
                        new TextEncoder().encode(paste.text).byteLength <= maxBytes;
                      if (
                        pastedTextDisposition({
                          text: paste.text,
                          wouldExceedInputLimit,
                          canAttach: true,
                        }) === "attachment"
                      ) {
                        if (canAttach) {
                          pendingPastedTextAttachmentCountRef.current += 1;
                          setPendingPastedTextAttachmentCount(
                            pendingPastedTextAttachmentCountRef.current,
                          );
                          const finishAttachment = () => {
                            pendingPastedTextAttachmentCountRef.current = Math.max(
                              0,
                              pendingPastedTextAttachmentCountRef.current - 1,
                            );
                            setPendingPastedTextAttachmentCount(
                              pendingPastedTextAttachmentCountRef.current,
                            );
                          };
                          void props
                            .onNativePasteText(paste)
                            .then(finishAttachment, finishAttachment);
                        } else if (!wouldExceedInputLimit) {
                          insertPaste();
                        } else {
                          Dialog.alert(
                            translator.message("mobile.ui.pastedTextIsTooLargeForThis"),
                            translator.message("mobile.ui.removeSomeTextOrAnAttachmentThen"),
                          );
                        }
                        return;
                      }
                      insertPaste();
                    }}
                    placeholder={props.placeholder}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onSubmit={(alternate) =>
                      requestSend(
                        alternate && sendPresentation.alternate !== null
                          ? sendPresentation.alternate
                          : undefined,
                      )
                    }
                    submitTitle={sendPresentation.label}
                    alternateSubmitTitle={
                      sendPresentation.alternate === null
                        ? sendPresentation.label
                        : FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate]
                    }
                    {...compactEditor.editorProps}
                    textStyle={{
                      ...bodyText,
                      color: foregroundColor,
                    }}
                  />
                </View>
              </Animated.View>
              {Platform.OS === "android" ? (
                <AndroidComposerActions
                  key={composerDraftKey}
                  dictating={voiceSubmissionActive}
                  attachments={
                    <>
                      {attachmentButton}
                      {attachmentThumbnails}
                    </>
                  }
                  primary={primaryActions}
                  tools={
                    <>
                      {modelControl}
                      {contextControl}
                      {voiceConfigured && voiceDictation.canRestoreOriginal ? (
                        <ComposerInlineControl
                          label={translator.message("chat.composer.voiceRestoreOriginal")}
                          icon="arrow.uturn.backward"
                          disabled={
                            voiceInput.isBusy || replies.sending || !voiceDictation.permitted
                          }
                          showChevron={false}
                          onPress={voiceDictation.restoreOriginal}
                        />
                      ) : null}
                    </>
                  }
                />
              ) : (
                <>
                  {attachmentThumbnails}
                  <View
                    className="min-w-0 shrink flex-row items-center"
                    style={
                      compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                    }
                  >
                    {compactEditor.isExpanded ? (
                      <ScrollView
                        horizontal
                        className="min-w-0 flex-1"
                        // Android fades the edge that has more controls to scroll to.
                        fadingEdgeLength={24}
                        keyboardShouldPersistTaps="always"
                        showsHorizontalScrollIndicator={false}
                      >
                        {modelControl}
                      </ScrollView>
                    ) : (
                      modelControl
                    )}
                    {primaryActions}
                  </View>
                </>
              )}
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!isToolbarVisible}
            collapsable={false}
            importantForAccessibility={isToolbarVisible ? "auto" : "no-hide-descendants"}
            pointerEvents={isToolbarVisible ? "auto" : "none"}
            style={{
              position: "absolute",
              bottom: surfacePaddingVertical,
              left: sidePadding,
              right: sidePadding,
            }}
          >
            <ComposerDictationToolbar
              height={toolbarHeight}
              showsDictation={isVoiceInputPresented}
              visible={isToolbarVisible}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={controlSize}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                  onDismissError={voiceInput.cancel}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    size={controlSize}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    onStart={voiceInput.start}
                    onConfirm={() => void voiceInput.stop()}
                    onCancel={voiceInput.cancel}
                  />
                  {showStopAction && !voiceSubmissionActive ? (
                    <ComposerActionButton
                      size={controlSize}
                      accessibilityLabel={translator.message("mobile.ui.stopAgent")}
                      icon="stop.fill"
                      variant="danger"
                      disabled={!props.canOperateThread}
                      onPress={props.onStopThread}
                    />
                  ) : showResumeAction && !voiceSubmissionActive ? (
                    <ComposerActionButton
                      size={controlSize}
                      accessibilityLabel={translator.message("mobile.ui.resumeThread")}
                      icon="play"
                      disabled={!props.canOperateThread || resumingQueue}
                      onPress={() => void handleResumeQueue()}
                    />
                  ) : (
                    <SendActionButton
                      size={controlSize}
                      accessibilityLabel={sendBlockedReason ?? sendLabel}
                      presentation={sendPresentation}
                      disabled={!canSend}
                      onSend={requestSend}
                    />
                  )}
                </View>
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {props.connectionState === "connected" && !props.canOperateThread ? (
          <Text className="pt-2 text-xs text-foreground-muted android:rounded-xl android:bg-thread-canvas android:px-2">
            {translator.message("mobile.ui.thisConnectionCannotControlThisTaskYou")}
          </Text>
        ) : null}
      </View>

      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};
