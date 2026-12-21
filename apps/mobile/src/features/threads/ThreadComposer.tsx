import { deriveLatestContextWindowSnapshot } from "@t3tools/client-runtime/context-window";
import { ThreadContextMeter } from "./ThreadContextMeter";
import {
  assemblyAiCaptureConfigured,
  createAssemblyAiCapture,
} from "../voice-input/assemblyAiCapture";
import { assemblyAiStreamingEnvironmentAtom } from "../voice-input/voiceDestination";
import { threadAutoReasoningEffort } from "./thread-settings-summary";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { activeMobileHarnessSession } from "../../state/active-harness-session";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { DeepPlanChecklist, type DeepPlanControl } from "./DeepPlanChecklist";
import { orchestrationEnvironment } from "../../state/orchestration";
import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { ThreadReplyTopicStatus } from "./ThreadReplyTopicStatus";
import {
  formatDeepPlanForDisplay,
  getProviderInteractionMode,
  isDeepPlanLegacyRun,
  resolveDeepPlanningAvailability,
  resolveComposerMode,
  selectDurableDeepPlan,
} from "@t3tools/client-runtime/deep-planning";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../../persistence/mobile-preferences";
import { useThreadMessageReplies } from "../../state/use-thread-message-replies";
import { ComposerModeControl } from "./ComposerModeControl";
import { RUNTIME_MODE_CHOICES } from "./thread-settings-options";
import { DeepPlanSources } from "./DeepPlanSources";
import { MessageReplyPreview } from "./MessageReplyPreview";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadFamilies } from "../../state/threads";
import { ComposerDraftLibrary } from "./ComposerDraftLibrary";
import { composerModeAvailability } from "./composer-mode-availability";
import { ThreadDetailSheet } from "./ThreadDetailSheet";
import { DeepPlanReviewCard } from "./DeepPlanReviewCard";
import { ComposerPlanBanner } from "./ComposerPlanBanner";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { deriveRoutedModel } from "@t3tools/client-runtime/state/thread-execution";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { isSkillReloadCommand } from "@t3tools/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  type ComposerMode,
  type MessageReplyReference,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ServerConfig as T3ServerConfig,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@t3tools/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Keyboard, Platform, ScrollView, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  getComposerDraftSnapshot,
  sameComposerDraftState,
  updateComposerDraftSettings,
  setComposerDraftText,
  composerContextImportsAtom,
  countComposerDraftAttachmentsAfterSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
} from "../../state/use-composer-drafts";
import { keptQueuedEditAttachments, type QueuedRunEdit } from "../../state/queued-run-edit";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";
import {
  useProject,
  useProjects,
  useThreadShells,
  useVisibleThreadShells,
} from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AndroidComposerActions } from "./AndroidComposerActions";
import { useStableCallback } from "../../lib/useStableCallback";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  COMPOSER_TRANSITION_DURATION_MS,
  ComposerSurface,
  useComposerChrome,
  useCompactComposerEditor,
} from "../../components/ComposerSurface";
import { fileRoutePathSegments } from "../files/filePath";
import {
  ComposerActionButton,
  useComposerButtonSizing,
  ComposerInlineControl,
  ComposerToolbarRow,
} from "../../components/ComposerToolbar";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { Menu } from "../../components/ui/Menu";
import {
  composerRunsDraftLocally,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@t3tools/client-runtime/composerThreadItems";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
  useDictationAccessibilityFocus,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import { perfProbe } from "../development/perf-probe-hooks";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];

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
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  readonly onFreshSession?: () => void;
  readonly offersSideChat?: boolean;
  readonly serverConfig: T3ServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  /** Sending declines a pending approval and redirects the agent, so `/side` is plain text. */
  readonly redirectsApproval: boolean;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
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
  readonly onHeightChange?: (height: number) => void;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

function SendActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly presentation: ComposerSendPresentation;
  readonly disabled: boolean;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const { presentation } = props;
  const gt = useGT();
  const m = useMessages();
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
      accessibilityLabel={gt`Choose how to send this message`}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: m(FOLLOW_UP_ACTION_LABEL[action]),
        subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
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

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const translator = useMobileInterfaceTranslator();
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const projects = useProjects();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const [isFocused, setIsFocused] = useState(false);
  const pendingPastedTextAttachmentCountRef = useRef(0);
  const pendingNativeImagePasteCountRef = useRef(0);
  const [pendingNativeImageCount, setPendingNativeImageCount] = useState(0);
  const [pendingPastedTextAttachmentCount, setPendingPastedTextAttachmentCount] = useState(0);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: (page) => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      // The draft composer edits the new-task flow, which owns its own settings route.
      navigation.dispatch(
        props.isDraft
          ? StackActions.push("NewTaskThreadSettings", { runtimeOnly: page === "runtime" })
          : StackActions.push("ThreadSettingsSheet", {
              runtimeOnly: page === "runtime",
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
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const draft = useComposerDraft(composerDraftKey);
  const { text: draftMessage, attachments: draftAttachments, context: draftContext } = draft;
  const selectedProjection = useSelectedThreadProjection();
  const projection =
    selectedProjection?.projection.thread.id === props.selectedThread.id
      ? selectedProjection.projection
      : null;
  const threadShells = useThreadShells();
  const contextSnapshot = projection ? deriveLatestContextWindowSnapshot(projection) : null;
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
  const contextMeterEnabled =
    AsyncResult.isSuccess(preferencesResult) &&
    (preferencesResult.value.contextWindowMeterEnabled ??
      preferencesResult.value.betterT3Device?.initialization === "existing-install-migration");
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
  const queuedEdit = props.queuedEdit ?? null;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    draftMessage.trim().length > 0 ||
    draftAttachments.length > 0 ||
    queuedEditAttachments.length > 0;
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

  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const uploadStates = useAtomValue(composerAttachmentUploadsAtom);
  const stripAttachments = composerStripAttachments(
    draftAttachments,
    (attachment) => uploadStates[composerAttachmentUploadKey(props.environmentId, attachment.id)],
  );
  const attachmentsUploading =
    props.connectionState === "connected" &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const currentModelSelection = props.selectedThread.modelSelection;
  const routedModel = projection ? deriveRoutedModel(projection) : null;
  const routedModelName =
    routedModel !== null &&
    routedModel.instanceId === currentModelSelection.instanceId &&
    routedModel.model === currentModelSelection.model
      ? routedModel.routedModel
      : undefined;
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
      props.serverConfig.providers.find(
        (p) => p.instanceId === props.selectedThread.modelSelection.instanceId,
      ) ?? null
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
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    queuedEdit === null &&
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
    );
  const draftRunsLocally = composerRunsDraftLocally({
    text: draftMessage,
    holdsOnlyText: draftAttachments.length === 0,
    // A redirect's text answers its approval, so `/side` there is that text.
    sideChat: !props.redirectsApproval,
    usageLimits: usageLimitsOffered,
    codexFeedback: selectedProviderStatus?.driver === "codex",
    freshSession: props.onFreshSession !== undefined && draftContext === undefined,
  });
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: props.activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally &&
        (props.connectionState !== "connected" || props.queueCount > 0 || attachmentsUploading),
    },
    messages,
  );
  const sendLabel = sendPresentation.label;
  const openUsageLimits = () => {
    const report = collectProviderUsageLimits(
      currentModelSelection.instanceId,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      // oxlint-disable-next-line react/purity -- Explicit usage-limits action, not render.
      Date.now(),
      currentModelSelection.model,
    );
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  };

  const unavailableModes = composerModeAvailability(
    {
      provider: selectedProviderStatus,
      capabilities: props.serverConfig?.environment.capabilities,
      connected: props.connectionState === "connected",
      planningEnabled:
        AsyncResult.isSuccess(preferencesResult) &&
        preferencesResult.value.planModeEnabled === true,
      multipleModels: draft.additionalModelSelections?.some(
        (selection) =>
          selection.instanceId !== currentModelSelection.instanceId ||
          selection.model !== currentModelSelection.model,
      ),
    },
    translator,
  );
  const mentionableEnvironments = useMentionableEnvironments();
  // Mentions name any model for the agent, so they aren't limited to models this thread can switch to.
  const mentionModelOptions = buildModelOptions(
    props.serverConfig,
    currentModelSelection,
    undefined,
    props.selectedThread.projectId,
  );
  const composerMenu = useComposerCommandMenu({
    projects,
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
    hasCompactableConversation: props.hasCompactableConversation,
    onChangeDraftMessage: props.onChangeDraftMessage,
    offersUsageLimits: usageLimitsOffered,
    onUsageLimits:
      usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined,
    onOpenModelPicker: settingsSheetPresentation.open,
    onSelectDeepPlan:
      draft.messageReply || unavailableModes["deep-plan"]
        ? undefined
        : () => setComposerMode("deep-plan"),
    modelOptions: mentionModelOptions,
    modelProviders: props.serverConfig?.providers,
    ...(props.onFreshSession === undefined ? {} : { onFreshSession: props.onFreshSession }),
    offersSideChat: props.offersSideChat === true,
    showSkillsInSlashMenu:
      (AsyncResult.isSuccess(preferencesResult)
        ? preferencesResult.value.showSkillsInSlashMenu
        : undefined) ?? MOBILE_CLIENT_PREFERENCE_DEFAULTS.showSkillsInSlashMenu,
  });
  const assemblyAiEnvironmentId = useAtomValue(
    assemblyAiStreamingEnvironmentAtom(props.environmentId),
  );
  const assemblyAiConfig = useAtomValue(serverEnvironment.configValueAtom(assemblyAiEnvironmentId));
  const assemblyAiPermitted = useAtomValue(
    serverEnvironment.startSpeechStreamingSession.permissionAtom(assemblyAiEnvironmentId),
  );
  const voiceInput = useVoiceInputController({
    ownerKey: composerDraftKey,
    captureFactory:
      assemblyAiEnvironmentId !== null &&
      assemblyAiPermitted &&
      assemblyAiCaptureConfigured(assemblyAiConfig ?? null)
        ? createAssemblyAiCapture({
            environmentId: assemblyAiEnvironmentId,
            chatEnvironmentId: props.environmentId,
            projectId: props.selectedThread.projectId,
            threadId: props.isDraft ? undefined : props.selectedThread.id,
            processingSupported:
              props.serverConfig?.environment.capabilities.supportsSpeechDictationProcessing ===
              true,
            outputLanguage:
              AsyncResult.isSuccess(preferencesResult) &&
              preferencesResult.value.voiceInputOutputLanguage === "english"
                ? "english"
                : "native",
          })
        : undefined,
    label: props.selectedThread.title || gt`Untitled thread`,
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: composerMenu.selection,
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    captureOriginalDraftCommit: () => {
      const references = getComposerDraftSnapshot(composerDraftKey).voiceFileReferences ?? [];
      return (text) => setComposerDraftText(composerDraftKey, text, references);
    },
    onChangeSelection: composerMenu.onSelectionChange,
  });
  const nonVoiceLocked =
    props.interactionLocked === true ||
    queuedEdit?.saving === true ||
    improvingPrompt ||
    replies.sending ||
    activeHarness !== null;
  const isSubmissionLocked = nonVoiceLocked || voiceInput.blocksSubmission;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const android = Platform.OS === "android";
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const showTools = toolsFor === composerDraftKey && !isVoiceInputPresented;
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const openVoiceSettings = () => {
    Keyboard.dismiss();
    // Drill in, so Back returns to this chat instead of the Settings list.
    navigation.dispatch(StackActions.push("SettingsVoice"));
  };
  const isExpanded = android || isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const chrome = useComposerChrome();
  const usesLargeControls = android || chrome.usesLargeControls;
  const { height: controlHeight, width: buttonWidth } = useComposerButtonSizing(
    usesLargeControls ? "large" : "regular",
  );
  const surfacePaddingVertical = keyboardVisible ? 2 : android ? 4 : chrome.paddingVertical;
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  // Animate only while typing; a thread switch or restored draft lands in place.
  const compactEditor = useCompactComposerEditor(
    bodyText,
    draftMessage,
    Platform.OS === "ios" && isFocused,
    android,
    keyboardVisible,
  );
  // Reserve the model, runtime, drawer and primary action before placing optional controls.
  const editorSpace = compactEditor.isExpanded ? 0 : Math.min(140, compactRowWidth * 0.3);
  const optionalSpace =
    compactRowWidth - editorSpace - 2 * buttonWidth - 2 * controlHeight - (android ? 8 : 0);
  const showAttachmentButton = optionalSpace >= controlHeight;
  const showMic = optionalSpace >= 2 * controlHeight;
  const compactAttachmentLimit = compactRowWidth >= 500 ? 3 : 1;
  const inlineAttachments =
    !isExpanded &&
    !compactEditor.isExpanded &&
    optionalSpace >= 2 * controlHeight + (compactAttachmentLimit + 1) * 36;
  const compactModel = !compactEditor.isExpanded || optionalSpace < 2 * controlHeight + 112;
  const liveTranscript = isVoiceInputPresented ? voiceInput.partialTranscript?.trim() : undefined;
  const {
    startRef: dictationStartRef,
    finishRef: dictationFinishRef,
    focusStart,
    focusFinish,
  } = useDictationAccessibilityFocus();
  const hasEditingAttachments =
    queuedEditAttachments.length > 0 || stripAttachments.length > 0 || pendingNativeImageCount > 0;
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: props.environmentId,
      attachments: draftAttachments,
      connected: props.connectionState === "connected",
      serverConfig: props.serverConfig,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    props.sendBlockedReason ??
    (pendingPastedTextAttachmentCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  const sendAllowed =
    (props.canOperateThread || props.connectionState !== "connected") &&
    !contextImports[composerDraftKey] &&
    !nonVoiceLocked &&
    sendBlockedReason === null &&
    !modelUnavailable;
  const canSend = sendAllowed && hasContent && !voiceInput.blocksSubmission;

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
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction, dictated = false) => {
    if (!sendAllowed || voiceInput.isActive()) return;
    // Sending now would leave a still-converting pasted image out of the turn, so wait for it.
    if (nativeImageSubmit.deferSend(followUp)) return;
    if (pendingPastedTextAttachmentCountRef.current > 0) return;
    const text = dictated ? getComposerDraftSnapshot(composerDraftKey).text : draftMessage;
    if (usageLimitsOffered && isUsageLimitsCommand(text) && draftAttachments.length === 0) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return;
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) return;
    inFlightThreadIdsRef.current.add(threadKey);
    // A completed dictation is already in the store. The native editor can still show the old text.
    if (!dictated) await inputRef.current?.flushPendingInput();
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        pendingPastedTextAttachmentCountRef.current === 0 &&
        pendingNativeImagePasteCountRef.current === 0 &&
        sameComposerDraftState(draft, draftAtSend)
      );
    };
    const sent = await settlePromise(() =>
      draftAtSend.messageReply
        ? replies.sendReply(draftAtSend)
        : onSendMessage(followUp, stillSendable),
    );
    inFlightThreadIdsRef.current.delete(threadKey);
    if (AsyncResult.isFailure(sent)) {
      console.error("[composer] send failed", squashAtomCommandFailure(sent));
      return;
    }
    if (sent.value === null) return;
    if (isSkillReloadCommand(draftAtSend.text) && props.projectCwd) {
      void refreshProviders({
        environmentId: props.environmentId,
        input: {
          instanceId: currentModelSelection.instanceId,
          cwd: props.projectCwd,
          fresh: true,
        },
      });
    }
    // Arm after send so preference reads and native Activity startup do not delay tap-frame feedback.
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: props.environmentId,
      threadTitle: props.selectedThread.title,
      projectTitle: props.environmentLabel ?? "T3 Code",
    });
  };

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked || sendBlockedReason !== null,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => void handleSend(followUp),
  });

  const sendDictatedDraft = useStableCallback(
    (key: string, generation: number, followUp?: ActiveTurnComposerAction) => {
      if (
        key !== composerDraftKey ||
        readResetGeneration() !== generation ||
        !sourceFocused.current ||
        !navigation.isFocused() ||
        props.hidden ||
        !getComposerDraftSnapshot(key).text.trim()
      )
        return;
      void handleSend(followUp, true);
    },
  );
  const canSendDictation = sendAllowed && pendingNativeImageCount === 0;
  const finishAndSend = (followUp?: ActiveTurnComposerAction) => {
    if (!canSendDictation || voiceInput.state.phase !== "recording") return;
    const generation = readResetGeneration();
    void voiceInput.stop(() => sendDictatedDraft(composerDraftKey, generation, followUp));
  };

  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(props.serverConfig, props.projectCwd),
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
      {queuedEdit !== null && queuedEditAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEditAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </Animated.View>
      ) : null}
      {stripAttachments.length > 0 || pendingNativeImageCount > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={COMPOSER_ATTACHMENT_ENTERING}
          exiting={FadeOut.duration(120)}
        >
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={stripAttachments}
            pendingImageCount={pendingNativeImageCount}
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
    // Only the expanded label can truncate; shrinking the icon-only control clips the icon.
    <View className={compactModel ? "shrink-0" : "min-w-0 shrink"}>
      <ComposerModelControl
        size={usesLargeControls ? "large" : "regular"}
        modelOption={currentModelOption}
        selection={currentModelSelection}
        provider={selectedProviderStatus?.driver}
        reportedSelection={props.reportedModelSelection}
        routedModel={routedModelName}
        autoReasoningEffort={threadAutoReasoningEffort(
          currentModelSelection,
          projection?.runs.at(-1),
        )}
        prompt={draftMessage}
        surfaceColor={composerPanel}
        iconOnly={compactModel}
        onPress={openSettings}
      />
    </View>
  );

  const compactBeforeSend =
    props.compactBeforeSend && !showResumeAction && queuedEdit === null
      ? props.compactBeforeSend
      : null;
  const compactTokens = compactBeforeSend ? formatTokens(compactBeforeSend.tokens) : null;
  const compactControl =
    compactBeforeSend && compactTokens !== null ? (
      <ComposerInlineControl
        size={usesLargeControls ? "large" : "regular"}
        icon="arrow.down.right.and.arrow.up.left"
        label={compactTokens}
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens of history`
            : gt`Next send compacts ${{ tokens: compactTokens }} tokens of history first`
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt`Compacts first` : gt`Keeps the full history`
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;

  const showDraftActions =
    !draft.messageReply &&
    !queuedEdit &&
    props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined;
  const attachmentButton = (
    <ComposerAttachmentButton
      size={usesLargeControls ? "large" : "regular"}
      disabled={isSubmissionLocked}
      supportsFiles={props.serverConfig !== null}
      onPickMedia={props.onPickDraftMedia}
      onPickFiles={props.onPickDraftFiles}
    />
  );
  const toggleTools = (
    <ComposerActionButton
      accessibilityLabel={translator.message(
        showTools ? "mobile.composer.backToWriting" : "chat.composer.moreControls",
      )}
      expanded={showTools}
      icon={showTools ? "xmark" : "slider.horizontal.3"}
      onPress={() => setToolsFor(showTools ? null : composerDraftKey)}
      size={usesLargeControls ? "large" : "regular"}
      variant="quiet"
    />
  );
  const runtime = RUNTIME_MODE_CHOICES.find(
    (choice) => choice.mode === props.selectedThread.runtimeMode,
  );
  const runtimeTitle = gt({ context: "agent permission mode setting" })`Runtime`;
  const modeControl = (
    <ComposerInlineControl
      size={usesLargeControls ? "large" : "regular"}
      icon={props.selectedThread.runtimeMode === "full-access" ? "exclamationmark.shield" : "lock"}
      iconOnly={compactModel || optionalSpace < 2 * controlHeight + 290}
      showChevron={false}
      tone={props.selectedThread.runtimeMode === "full-access" ? "warning" : undefined}
      label={runtime ? messages(runtime.label) : runtimeTitle}
      accessibilityLabel={
        runtime ? [runtimeTitle, messages(runtime.label)].join(", ") : runtimeTitle
      }
      disabled={isSubmissionLocked || !props.canOperateThread}
      onPress={() => settingsSheetPresentation.open("runtime")}
      maxWidth={156}
    />
  );
  const tools = (
    <>
      {compactControl}
      {contextMeterEnabled && contextSnapshot && !props.isDraft ? (
        <ThreadContextMeter snapshot={contextSnapshot} showRing />
      ) : null}
      {fetchToggleOffered ? (
        <ComposerInlineControl
          size={usesLargeControls ? "large" : "regular"}
          accessibilityLabel={translator.message(
            fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
          )}
          label={translator.message(
            fetchEnabled ? "mobile.thread.fetchOn" : "mobile.thread.fetchOff",
          )}
          icon="magnifyingglass"
          iconOnly
          selected={fetchEnabled}
          showChevron={false}
          disabled={isSubmissionLocked || !AsyncResult.isSuccess(preferencesResult)}
          onPress={() => savePreferences({ experimentalFetch: !fetchEnabled })}
        />
      ) : null}
      {!draft.messageReply &&
      (props.serverConfig?.environment.capabilities.agentWorkflowVersion !== undefined ||
        composerMode !== "default") ? (
        <ComposerModeControl
          mode={composerMode}
          disabled={isSubmissionLocked}
          iconOnly={false}
          size={usesLargeControls ? "large" : "regular"}
          onChange={setComposerMode}
          unavailable={unavailableModes}
        />
      ) : null}
    </>
  );
  const restoreAction = voiceInput.canRestoreOriginal ? (
    <ComposerActionButton
      size={usesLargeControls ? "large" : "regular"}
      accessibilityLabel={translator.message("chat.composer.voiceRestoreOriginal")}
      icon="arrow.uturn.backward"
      variant="secondary"
      disabled={isSubmissionLocked}
      onPress={voiceInput.restoreOriginal}
    />
  ) : null;
  const mic =
    android && !voiceInput.isAvailable ? (
      <ComposerActionButton
        size="large"
        accessibilityLabel={gt`Set up dictation`}
        icon="mic"
        variant="secondary"
        disabled={isSubmissionLocked || voiceInput.busyElsewhere}
        onPress={openVoiceSettings}
      />
    ) : (
      <ComposerDictationStartAction
        ref={dictationStartRef}
        size={usesLargeControls ? "large" : "regular"}
        state={voiceInput.state}
        isAvailable={voiceInput.isAvailable}
        disabled={isSubmissionLocked}
        onStart={voiceInput.start}
        onCancel={voiceInput.cancel}
      />
    );
  const primaryActions = (
    <>
      {showMic ? mic : null}
      {showStopAction ? (
        <ComposerActionButton
          size={usesLargeControls ? "large" : "regular"}
          accessibilityLabel={gt`Stop agent`}
          icon="stop.fill"
          variant="danger"
          disabled={!props.canOperateThread}
          onPress={props.onStopThread}
        />
      ) : showResumeAction ? (
        <ComposerActionButton
          size={usesLargeControls ? "large" : "regular"}
          accessibilityLabel={gt`Resume thread`}
          icon="play"
          disabled={!props.canOperateThread || resumingQueue}
          onPress={() => void handleResumeQueue()}
        />
      ) : (
        <SendActionButton
          size={usesLargeControls ? "large" : "regular"}
          accessibilityLabel={sendBlockedReason ?? sendLabel}
          presentation={sendPresentation}
          disabled={!canSend}
          onSend={handleSend}
        />
      )}
    </>
  );

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: keyboardVisible ? 4 : 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
        backgroundColor:
          Platform.OS === "android" ? themeColorWithAlpha(composerPanel, 1) : undefined,
      }}
    >
      {/* Use a plain View: Reanimated Animated.View drops experimental_backgroundImage on Android. */}
      <View
        className={
          Platform.OS === "android"
            ? "hidden"
            : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
        }
        pointerEvents="none"
      />
      <Animated.View
        className="relative w-full self-center"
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
        {!props.isDraft ? (
          <ThreadReplyTopicStatus
            environmentId={props.environmentId}
            threadId={props.selectedThread.id}
          />
        ) : null}
        {draftLibraryOpen && !queuedEdit && !draft.messageReply ? (
          <ComposerDraftLibrary
            draftKey={composerDraftKey}
            environmentId={props.environmentId}
            disabled={isSubmissionLocked}
            messages={projection?.messages ?? []}
            onClose={() => setDraftLibraryOpen(false)}
          />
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
        {/* Keep the mode shortcut registered even when the drawer is closed. */}
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          fadingEdgeLength={16}
          className="grow-0 shrink-0"
          style={showTools ? undefined : { display: "none" }}
          accessibilityElementsHidden={!showTools}
          importantForAccessibility={showTools ? "auto" : "no-hide-descendants"}
        >
          <View className="flex-row items-center gap-1">
            {!showAttachmentButton ? attachmentButton : null}
            {!showMic ? mic : null}
            {restoreAction}
            {tools}
            <Button
              tone="text"
              label={gt`Voice`}
              disabled={isSubmissionLocked}
              onPress={openVoiceSettings}
            />
            {showDraftActions && canImprovePrompt && draftMessage.trim() ? (
              <Button
                tone="text"
                label={translator.message("mobile.thread.improvePrompt")}
                disabled={isSubmissionLocked}
                onPress={() => void improveDraft()}
              />
            ) : null}
            {showDraftActions ? (
              <Button
                tone="text"
                label={gt`Drafts`}
                disabled={isSubmissionLocked}
                onPress={() => setDraftLibraryOpen(true)}
              />
            ) : null}
          </View>
        </ScrollView>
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
            label={gt`Model unavailable. Open model settings.`}
            tone="text"
            onPress={openSettings}
          />
        ) : null}

        <ComposerSurface
          animateLayout={false}
          style={{
            borderRadius: usesLargeControls ? 31 : 27,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          <ComposerDictationError
            error={voiceInput.state.phase === "error" ? voiceInput.state.error : null}
            onDismiss={voiceInput.cancel}
          />
          {liveTranscript ? (
            <Text
              className="text-sm text-foreground-muted"
              style={{ marginHorizontal: 22, marginTop: 8, marginBottom: 4 }}
              numberOfLines={1}
              ellipsizeMode="head"
            >
              {liveTranscript}
            </Text>
          ) : null}
          {!inlineAttachments && !isVoiceInputPresented ? editingAttachments : null}
          {!isVoiceInputPresented && attachmentBlockReason !== null ? (
            <View className="flex-row items-center gap-1.5 px-4 py-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={13}
                tintColorClassName="accent-warning-foreground"
                type="monochrome"
              />
              <Text
                accessibilityRole="alert"
                className="min-w-0 flex-1 text-xs text-warning-foreground"
              >
                {attachmentBlockReason}
              </Text>
            </View>
          ) : null}
          <View
            style={isVoiceInputPresented ? { height: controlHeight } : undefined}
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
              setCompactRowWidth(event.nativeEvent.layout.width);
            }}
          >
            <ComposerDictationDraftContent
              className={android ? "flex-col" : "flex-row items-end"}
              compact
              hidden={isVoiceInputPresented}
            >
              {android ? null : (
                <>
                  {toggleTools}
                  {showAttachmentButton ? attachmentButton : null}
                  <Animated.View
                    className="min-w-0 flex-1"
                    onLayout={compactEditor.onEditorLayout}
                    style={[
                      compactEditor.containerStyle,
                      compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                    ]}
                  ></Animated.View>
                </>
              )}
              {/* Keep the native editor mounted when switching between writing and tools. */}
              <Animated.View
                style={
                  android
                    ? isVoiceInputPresented
                      ? { display: "none" }
                      : {
                          height: compactEditor.editorHeight,
                          marginHorizontal: 16,
                        }
                    : compactEditor.editorStyle
                }
              >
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
                    perfProbe?.key();
                    if (!isSubmissionLocked) props.onChangeDraftMessage(text);
                  }}
                  onSelectionChange={composerMenu.onSelectionChange}
                  onPasteImages={(uris) => {
                    if (isSubmissionLocked) return;
                    pendingNativeImagePasteCountRef.current += 1;
                    setPendingNativeImageCount((count) => count + uris.length);
                    void nativeImageSubmit.pasteImages(uris).finally(() => {
                      pendingNativeImagePasteCountRef.current -= 1;
                      setPendingNativeImageCount((count) => count - uris.length);
                    });
                  }}
                  onPasteImagesPending={(delta) =>
                    setPendingNativeImageCount((count) => count + delta)
                  }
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
                          gt`Pasted text is too large for this message`,
                          gt`Remove some text or an attachment, then paste again.`,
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
                    void handleSend(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    )
                  }
                  submitTitle={sendPresentation.label}
                  alternateSubmitTitle={
                    sendPresentation.alternate === null
                      ? sendPresentation.label
                      : messages(FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate])
                  }
                  {...compactEditor.editorProps}
                  textStyle={{
                    ...bodyText,
                    color: foregroundColor,
                  }}
                />
              </Animated.View>
              {inlineAttachments && stripAttachments.length > 0 ? (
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
              ) : null}
              {android ? (
                <AndroidComposerActions
                  leading={
                    <>
                      {toggleTools}
                      {showAttachmentButton ? attachmentButton : null}
                    </>
                  }
                  primary={primaryActions}
                  model={modelControl}
                  runtime={modeControl}
                />
              ) : (
                <View
                  className="min-w-0 shrink flex-row items-center"
                  style={
                    compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                  }
                >
                  <Animated.View
                    key={compactEditor.isExpanded ? "expanded" : "compact"}
                    className="min-w-0 shrink flex-row items-center"
                    entering={compactEditor.toolbarControlsEntering}
                  >
                    {modelControl}
                    {modeControl}
                  </Animated.View>
                  {primaryActions}
                </View>
              )}
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!isVoiceInputPresented}
            collapsable={false}
            importantForAccessibility={isVoiceInputPresented ? "auto" : "no-hide-descendants"}
            pointerEvents={isVoiceInputPresented ? "auto" : "none"}
            style={{ position: "absolute", bottom: surfacePaddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar
              height={controlHeight}
              showsDictation={isVoiceInputPresented}
              onShown={focusFinish}
              onHidden={focusStart}
              visible={isVoiceInputPresented}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={android ? 6 : 0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={usesLargeControls ? "large" : "regular"}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    ref={dictationFinishRef}
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    onStart={voiceInput.start}
                    secondary={android}
                    onConfirm={() => void voiceInput.stop()}
                    onCancel={voiceInput.cancel}
                  />
                  {android && voiceInput.state.phase === "recording" ? (
                    <SendActionButton
                      size="large"
                      accessibilityLabel={sendBlockedReason ?? gt`Finish dictation and send`}
                      presentation={sendPresentation}
                      disabled={!canSendDictation}
                      onSend={finishAndSend}
                    />
                  ) : showStopAction ? (
                    <ComposerActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={gt`Stop agent`}
                      icon="stop.fill"
                      variant="danger"
                      disabled={!props.canOperateThread}
                      onPress={props.onStopThread}
                    />
                  ) : showResumeAction && voicePresentation.showsSend ? (
                    <ComposerActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={gt`Resume thread`}
                      icon="play"
                      disabled={!props.canOperateThread || resumingQueue}
                      onPress={() => void handleResumeQueue()}
                    />
                  ) : voicePresentation.showsSend ? (
                    <SendActionButton
                      size={usesLargeControls ? "large" : "regular"}
                      accessibilityLabel={sendBlockedReason ?? sendLabel}
                      presentation={sendPresentation}
                      disabled={!canSend}
                      onSend={handleSend}
                    />
                  ) : null}
                </View>
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {props.connectionState === "connected" && operateDenied ? (
          <Text className="pt-2 text-xs text-foreground-muted">
            <T>This connection cannot control this task. You can still edit your draft.</T>
          </Text>
        ) : null}
      </Animated.View>

      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};
