import {
  prepareComposerSend,
  preparedComposerTurnRequest,
  shouldImproveComposerPrompt,
  composerFetchMode,
  type ComposerSendPreparationInput,
} from "./composerSendPreparation";
import { useAtomCommand } from "../../state/use-atom-command";
import { readThreadShell } from "../../state/entities";
import {
  appendVoiceFileContext,
  reconcileVoiceFileReferences,
} from "@t3tools/shared/voiceFileContext";
import { resolvePlanImplementationDispatch } from "@t3tools/client-runtime/plan-implementation";
import {
  buildDeepPlanStartCommand,
  isDeepPlanLegacyRun,
  parseDeepPlanComposerCommand,
  resolveDeepPlanningAvailability,
} from "@t3tools/client-runtime/deep-planning";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { orchestrationEnvironment } from "../../state/orchestration";
import { randomUUID } from "../../lib/utils";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import {
  mergeDirectPreviewAnnotation,
  resolveBackgroundDraftWorkspaceOptions,
  shouldDockDraftHeroForSubmission,
  restorePlanFollowUpComposer,
  buildExpiredTerminalContextToastCopy,
  deriveComposerSendState,
  boundAttachmentIds,
  formatOutgoingPrompt,
  optimisticMessageAttachments,
  planComposerTurn,
  sendTitleFallbackLabels,
  snapshotComposerSend,
  withMessageContext,
} from "../ChatView.logic";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  DEFAULT_MODEL,
  type EnvironmentId,
  type ModelSelection,
  type PreviewAnnotationPayload,
  type ThreadId,
  ProviderInteractionMode,
  RuntimeMode,
} from "@t3tools/contracts";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { wasBootstrapThreadDeleted } from "@t3tools/client-runtime/errors";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  parseCodexFeedbackCommand,
  submitCodexFeedback,
  type CodexFeedbackSubmission,
} from "@t3tools/client-runtime/state/threads";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { createModelSelection } from "@t3tools/shared/model";
import { type SetStateAction, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  parseSideChatCommand,
  parseStandaloneComposerSlashCommand,
} from "../../composer-logic";
import { resolvePlanFollowUpSubmission } from "../../proposedPlan";
import { type ChatMessage } from "../../types";
import { recordPromptSent } from "../GitHubStarPrompt";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { newMessageId, newThreadId } from "~/lib/utils";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useOpenComposerChat } from "../../hooks/useOpenComposerChat";
import {
  composerDictationKey,
  keepDetachedComposerDictationSend,
  useComposerDictationStore,
} from "../../lib/composerDictation";
import { derivePhase } from "../../session-logic";
import { getComposerSubmissionValidationMessage } from "./composerSubmission";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  beginBackgroundDraftSubmissionByRef,
  clearBackgroundDraftSubmissionByRef,
  finalizePromotedDraftThreadByRef,
  markPromotedDraftThreadByRef,
  restoreFailedDraftThread,
  composerDraftHasUserContent,
  type ComposerImageAttachment,
  type DraftThreadEnvMode,
  useComposerDraftStore,
  DraftId,
} from "../../composerDraftStore";
import { filterTerminalContextsWithText } from "../../lib/terminalContext";
import { ensureInlineContextReferences } from "../../lib/composerContextReferences";
import {
  buildMessageContext,
  previewAnnotationContextReference,
} from "../../lib/composerContextRecords";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { runMobileComposerTransition } from "./draftHeroTransition";
import {
  getClientSettings,
  useClientSettingsHydrated,
  useEnvironmentSettings,
} from "../../hooks/useSettings";
import { environmentPresentations } from "../../state/presentation";
import {
  approvalRedirectNotice,
  loadBalancingSendWarning,
  multipleModelSendBlock,
  referencedThreadContexts,
} from "./composerSend.logic";
import { usePlanFollowUpSend } from "./useProposedPlanSend";
import { useMultipleModelSend } from "./useMultipleModelSend";
import {
  type ComposerDispatchMode,
  resolveComposerDispatchMode,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  releaseDraftAttachments,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { fileAttachmentCapabilityBlockReason } from "./composerAttachmentFiles";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { readEnvironmentScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  threadContextsOutsideEnvironment,
} from "@t3tools/shared/composerContextReferences";
import {
  type ComposerSendView,
  draftSendState,
  type MultipleModelTarget,
  resolveMultipleModelTargets,
  prepareTurnAttachments,
  restoreComposerDraft,
} from "./chatViewSend";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { UnifiedSettings } from "@t3tools/contracts";
import type { Dispatch } from "react";
import type { ComposerThreadTarget } from "../../composerDraftStore";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { DraftSessionState } from "../../composerDraftStore";
import type { ChatComposerHandle } from "./ChatComposer";
import type { useLogicalProjectEnvironments } from "../../hooks/useLogicalProjectEnvironments";
import type { LatestProposedPlanState } from "../../session-logic";
import type { useDraftEnvironmentRouting } from "./useDraftEnvironmentRouting";
import type { usePendingThreadRequests } from "./usePendingThreadRequests";
import type { useQueuedRunEdit } from "./useQueuedRunEdit";

const ENVIRONMENT_UNAVAILABLE_SEND_TOAST_TRAIL_SIZE = 3;
const NO_PENDING_APPROVALS: { readonly current: PendingThreadRequests["pendingApprovals"] } = {
  current: [],
};
const noop = () => {};

const selectPlanModeEnabled = (settings: UnifiedSettings) => settings.planModeEnabled;

function readEnvironmentPresentation(environmentId: EnvironmentId) {
  return appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId);
}

function draftHasNonPromptContent(target: ComposerThreadTarget) {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  return draft ? composerDraftHasUserContent({ ...draft, prompt: "" }) : false;
}

type PendingThreadRequests = ReturnType<typeof usePendingThreadRequests>;
type DraftEnvironmentRouting = ReturnType<typeof useDraftEnvironmentRouting>;

interface ComposerSendInput extends ComposerSendView {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeThreadKey: string;
  readonly draftId: DraftId | null;
  readonly draftThread: DraftSessionState | null;
  readonly activeThreadKey: string | null;
  readonly activeThreadBranch: string | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectDefaultModelSelection: ModelSelection | null;
  readonly activeProposedPlan: LatestProposedPlanState | null;
  readonly activeMessageCount: number;
  readonly isServerThread: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isGitRepo: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly sendEnvMode: DraftThreadEnvMode;
  readonly startFromOrigin: boolean;
  readonly localCheckoutBranchMismatch: {
    readonly threadBranch: string;
    readonly currentBranch: string;
  } | null;
  readonly logicalProjectEnvironments: ReturnType<typeof useLogicalProjectEnvironments>;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly composerDraftTarget: ComposerThreadTarget;
  /** Blocks every send from this chat, such as while its history syncs. */
  readonly sendBlockedReason: string | null;
  readonly canSteer: boolean;
  readonly feedbackUploadsInFlightRef: { readonly current: Set<string> };
  readonly queuedRunEdit: ReturnType<typeof useQueuedRunEdit>;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly isSendBusy: boolean;
  readonly sendQueuesBehindSetup: boolean;
  readonly panelAnimationsActive: boolean;
  readonly panelAnimationDurationMs: number;
  readonly keepFullHistory: boolean;
  readonly resumeCompactionTokens: number | null;
  readonly showPlanFollowUpPrompt: boolean;
  readonly usageLimitsOffered: boolean;
  /** Shows or hides the usage limits panel; resolves false when it could not. */
  readonly toggleUsageLimits: () => Promise<boolean>;
  readonly needsLoadBalancing: boolean;
  readonly loadBalancing: DraftEnvironmentRouting["loadBalancing"];
  readonly readPendingEnvironmentChange: DraftEnvironmentRouting["readPendingEnvironmentChange"];
  readonly pendingApprovals: PendingThreadRequests["pendingApprovals"];
  readonly respondingRequestIds: PendingThreadRequests["respondingRequestIds"];
  readonly onAdvanceActivePendingUserInput: PendingThreadRequests["onAdvanceActivePendingUserInput"];
  readonly onRespondToApproval: PendingThreadRequests["onRespondToApproval"];
  readonly captureDraftHeroComposerRect: () => void;
  /** Takes ownership of, and later releases, an optimistic message's blob previews. */
  readonly optimisticBlobPreviews: {
    readonly track: (message: ChatMessage) => void;
    readonly release: (message: ChatMessage) => void;
  };
  readonly setFeedbackSubmissionsByThreadKey: Dispatch<
    SetStateAction<Record<string, ReadonlyArray<CodexFeedbackSubmission>>>
  >;
  readonly setKeepFullHistory: (threadKey: string, keep: boolean) => void;
  readonly acknowledgeActiveThreadWoke: () => void;
  readonly handleInteractionModeChange: (mode: import("@t3tools/contracts").ComposerMode) => void;
  /** Resolves true once the side chat started and got the prompt. */
  readonly onSideChat?: ((prompt: string) => Promise<boolean>) | undefined;
  /** Refuses `/side` with this reason and keeps the draft. */
  readonly sideChatDisabledReason: string | null;
  readonly handleNewThreadInActiveProject: () => void;
  readonly persistThreadSettingsForNextTurn: (input: {
    threadId: ThreadId;
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
}

/**
 * Everything the composer's send button can start: a turn on this thread or a new one,
 * a multiple-model start, a queued or steering message, a plan follow-up or implementation
 * thread, a feedback upload, and resuming an interrupted run. Each path restores the draft
 * when it fails.
 */
export function useComposerSend(input: ComposerSendInput) {
  const {
    environmentId,
    threadId,
    routeThreadKey,
    draftId,
    draftThread,
    activeThreadKey,
    activeThreadBranch,
    activeProject,
    activeProjectDefaultModelSelection,
    activeProposedPlan,
    activeMessageCount,
    isServerThread,
    isLocalDraftThread,
    isGitRepo,
    runtimeMode,
    sendEnvMode,
    startFromOrigin,
    localCheckoutBranchMismatch,
    logicalProjectEnvironments,
    providerInstanceEntries,
    composerDraftTarget,
    sendBlockedReason,
    canSteer,
    feedbackUploadsInFlightRef,
    queuedRunEdit,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    isSendBusy,
    sendQueuesBehindSetup,
    panelAnimationsActive,
    panelAnimationDurationMs,
    keepFullHistory,
    resumeCompactionTokens,
    showPlanFollowUpPrompt,
    usageLimitsOffered,
    toggleUsageLimits,
    needsLoadBalancing,
    loadBalancing,
    readPendingEnvironmentChange,
    pendingApprovals,
    respondingRequestIds,
    onAdvanceActivePendingUserInput,
    onRespondToApproval: onRespondToApprovalStable,
    captureDraftHeroComposerRect,
    optimisticBlobPreviews,
    setFeedbackSubmissionsByThreadKey,
    setKeepFullHistory,
    acknowledgeActiveThreadWoke,
    handleInteractionModeChange,
    onSideChat,
    sideChatDisabledReason,
    handleNewThreadInActiveProject,
    persistThreadSettingsForNextTurn,
  } = input;
  const translate = useInterfaceTranslator().message;
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const handleNewThread = useNewThreadHandler();
  const navigate = useNavigate();
  const openChat = useOpenComposerChat();
  const clientSettingsHydrated = useClientSettingsHydrated();
  const planModeEnabled = useEnvironmentSettings(environmentId, selectPlanModeEnabled);
  const improvePrompt = useAtomCommand(serverEnvironment.improvePrompt, { reportFailure: false });
  const [promptPreparation, setPromptPreparation] = useState<{
    routeThreadKey: string;
    generation: number;
  } | null>(null);
  const createDeepPlanThread = useOrchestrationCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const dispatchDeepPlan = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const uploadThreadFeedback = useOrchestrationCommand(threadEnvironment.uploadFeedback, {
    reportFailure: false,
  });
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const setComposerDraftPreviewAnnotations = useComposerDraftStore(
    (store) => store.setPreviewAnnotations,
  );
  const setComposerDraftReviewComments = useComposerDraftStore((store) => store.setReviewComments);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );
  const clearComposerDraftContent = useComposerDraftStore((store) => store.clearComposerContent);
  const sendToMultipleModels = useMultipleModelSend({
    environmentId,
    routeThreadKey,
    draftId,
    composerDraftTarget,
    runtimeMode,
    startFromOrigin,
  });
  const submitPlanFollowUp = usePlanFollowUpSend({
    environmentId,
    routeThreadKey,
    activeThreadBranch,
    activeProposedPlan,
    isServerThread,
    isSendBusy,
    runtimeMode,
    localCheckoutBranchMismatch,
    persistThreadSettingsForNextTurn,
  });
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);
  const shownSendGenerationRef = useRef(0);
  const environmentUnavailableSendToastSlotRef = useRef(0);
  // A send awaits uploads before it declines, so it reads the approvals pending by then.
  const shownPendingApprovalsRef = useRef(pendingApprovals);
  const respondingRequestIdsRef = useRef(respondingRequestIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors approvals into refs that an async send reads after awaiting uploads
  useLayoutEffect(() => {
    shownPendingApprovalsRef.current = pendingApprovals;
    respondingRequestIdsRef.current = respondingRequestIds;
  }, [pendingApprovals, respondingRequestIds]);

  const send = async (
    view: ComposerSendView,
    /** The chat was left before this message was final, so nothing on screen belongs to it. */
    detached: boolean,
    e?: { preventDefault: () => void },
    dispatchMode: ComposerDispatchMode = "auto",
    submissionIntent: ComposerSubmissionIntent = "foreground",
    directAnnotation?: {
      annotation: PreviewAnnotationPayload;
      image: ComposerImageAttachment | null;
    },
  ) => {
    e?.preventDefault();
    const {
      composerRef,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerTerminalContextsRef,
      currentRouteThreadKeyRef,
      activeThread,
      phase,
      isDraftHeroState,
      activePendingProgress,
      beginLocalDispatch,
      resetLocalDispatch,
      beginWorktreeSetup,
      setDockedDraftHeroThreadKey,
      setSetupQueueSendThreadKey,
      setOptimisticUserMessages,
      setThreadError,
      anchorNewTurn,
    } = view;
    const pendingApprovalsRef = detached ? NO_PENDING_APPROVALS : shownPendingApprovalsRef;
    const composerSendGenerationRef = detached ? { current: 0 } : shownSendGenerationRef;
    // What the user pressed send on; uploads below can take a while, and a redirect must not
    // decline approvals for a draft that changed meanwhile.
    const promptAtSend = promptRef.current;
    if (
      usageLimitsOffered &&
      !directAnnotation &&
      !draftHasNonPromptContent(composerDraftTarget) &&
      isUsageLimitsCommand(promptRef.current)
    ) {
      if ((await toggleUsageLimits()) && promptRef.current === promptAtSend) {
        promptRef.current = "";
        setComposerDraftPrompt(composerDraftTarget, "");
        composerRef.current?.resetCursorState();
      }
      return;
    }

    const notifyDirectAnnotationAttached = () => {
      if (!directAnnotation) return;
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: "Annotation attached to draft",
          description: "Sending is unavailable right now. Finish the current action, then send.",
        }),
      );
    };
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !activeThread ||
      (isSendBusy && !sendQueuesBehindSetup) ||
      isRevertingCheckpoint ||
      !clientSettingsHydrated ||
      threadDetailLoading ||
      readPendingEnvironmentChange() !== null ||
      sendInFlightRef.current ||
      feedbackUploadsInFlightRef.current.has(routeThreadKey)
    ) {
      notifyDirectAnnotationAttached();
      return;
    }
    if (needsLoadBalancing) {
      const draft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      toastManager.add({
        type: "warning",
        ...loadBalancingSendWarning({
          pending: loadBalancing.pending,
          threadContexts: draft ? referencedThreadContexts(draft) : [],
          candidateEnvironmentIds: logicalProjectEnvironments.map(
            (candidate) => candidate.environmentId,
          ),
        }),
      });
      return;
    }
    if (activeEnvironmentUnavailable) {
      const toastSlot = environmentUnavailableSendToastSlotRef.current;
      environmentUnavailableSendToastSlotRef.current =
        (toastSlot + 1) % ENVIRONMENT_UNAVAILABLE_SEND_TOAST_TRAIL_SIZE;
      toastManager.add({
        ...stackedThreadToast({
          type: "warning",
          title: "Not connected: message not sent",
          description: "Reconnecting to the environment. Try again once it is connected.",
        }),
        id: `chat-send-environment-unavailable:${toastSlot}`,
      });
      return;
    }
    const composerSendCtx = composerRef.current?.getSendContext();
    // `/deep-plan <prompt>` sends the prompt as a DeepPlan turn; an answer keeps its text.
    const deepPlanCommand =
      composerSendCtx &&
      !directAnnotation &&
      !queuedRunEdit.isEditing &&
      !(Boolean(activePendingProgress) && composerSendCtx.answeringPendingUserInput !== false)
        ? parseDeepPlanComposerCommand(promptAtSend)
        : null;
    const sendCtx =
      composerSendCtx && deepPlanCommand
        ? {
            ...composerSendCtx,
            composerMode: "deep-plan" as const,
            interactionMode: "plan" as const,
          }
        : composerSendCtx;
    const sendPreferences = getClientSettings();
    const fetchModeForSend = sendCtx
      ? composerFetchMode({
          prompt: promptAtSend,
          composerMode: sendCtx.composerMode,
          preferences: sendPreferences,
          supportsAgentWorkflow:
            (appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.environment
              .capabilities.agentWorkflowVersion ?? 0) >= 1,
        })
      : undefined;
    const draftVoiceFileReferences = reconcileVoiceFileReferences(
      promptAtSend,
      useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.voiceFileReferences ??
        [],
    );
    if (
      (showPlanFollowUpPrompt || sendCtx?.showPlanImplementationActions) &&
      promptAtSend.trim().length === 0 &&
      sendCtx?.planParallelismReviewStatus === "reviewing"
    )
      return;
    // `/side` beats an open question and a plan follow-up, which would send the text to main.
    const sideChatCommand =
      sendCtx && !directAnnotation && !queuedRunEdit.isEditing
        ? parseSideChatCommand(promptAtSend)
        : null;
    const answeringQuestion =
      Boolean(activePendingProgress) && sendCtx?.answeringPendingUserInput !== false;
    // Where side chats are unavailable, `/side` text can still be a literal answer.
    if (sideChatDisabledReason !== null && sideChatCommand && !answeringQuestion) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Side chat not started",
          description: sideChatDisabledReason,
        }),
      );
      return;
    }
    if (onSideChat && sendCtx && sideChatCommand && sideChatDisabledReason === null) {
      if (
        draftVoiceFileReferences.length > 0 ||
        sendCtx.images.length > 0 ||
        sendCtx.files.length > 0 ||
        filterTerminalContextsWithText(sendCtx.terminalContexts).length > 0 ||
        sendCtx.previewAnnotations.length > 0 ||
        sendCtx.reviewComments.length > 0 ||
        sendCtx.threadContexts.length > 0 ||
        sendCtx.environmentContexts.length > 0
      ) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: "Side chats take text only",
            description: "Remove the attachments and context, then send it again.",
          }),
        );
        return;
      }
      const started = await onSideChat(sideChatCommand.prompt);
      // Clear only what was sent; the user may have edited the draft or left meanwhile.
      if (
        started &&
        currentRouteThreadKeyRef.current === routeThreadKey &&
        promptRef.current === promptAtSend
      ) {
        promptRef.current = "";
        setComposerDraftPrompt(composerDraftTarget, "");
        composerRef.current?.resetCursorState();
      }
      return;
    }
    if (answeringQuestion) {
      if (directAnnotation) {
        notifyDirectAnnotationAttached();
        return;
      }
      onAdvanceActivePendingUserInput();
      return;
    }
    if (!sendCtx?.providerAvailable) {
      notifyDirectAnnotationAttached();
      return;
    }
    const multipleModelSelections = sendCtx.multipleModelSelections;
    if (deepPlanCommand) {
      if (useComposerDraftStore.getState().getComposerDraft(composerDraftTarget)?.replyTarget) {
        setThreadError(activeThread.id, translate("chat.deepPlan.replyUnavailable"));
        return;
      }
      if (!sendCtx.interactionModeEnabled) {
        setThreadError(activeThread.id, translate("chat.deepPlan.unavailable"));
        return;
      }
    }
    if (sendCtx.composerMode === "deep-plan") {
      const availability = resolveDeepPlanningAvailability({
        capabilities: appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)
          ?.environment.capabilities,
        provider: providerInstanceEntries.find(
          (entry) => entry.instanceId === sendCtx.selectedModelSelection.instanceId,
        )?.snapshot,
      });
      if (!availability.supported || multipleModelSelections !== null) {
        setThreadError(
          activeThread?.id ?? null,
          multipleModelSelections !== null
            ? "DeepPlan supports one model at a time."
            : availability.reasonKey
              ? translate(availability.reasonKey)
              : availability.reason,
        );
        return;
      }
      const run = activeThread.deepPlan;
      if (
        run &&
        !isDeepPlanLegacyRun(run) &&
        (run.phase === "implementing" || run.phase === "finalReview")
      ) {
        setThreadError(activeThread.id, translate("chat.deepPlan.finishActiveRun"));
        return;
      }
    }
    if (deepPlanCommand) {
      handleInteractionModeChange("deep-plan");
      promptRef.current = deepPlanCommand.prompt;
      setComposerDraftPrompt(composerDraftTarget, deepPlanCommand.prompt);
      composerRef.current?.resetCursorState({
        prompt: deepPlanCommand.prompt,
        cursor: collapseExpandedComposerCursor(
          deepPlanCommand.prompt,
          deepPlanCommand.prompt.length,
        ),
      });
      if (deepPlanCommand.prompt.trim().length === 0) return;
    }
    const approvalFeedbackTarget = pendingApprovalsRef.current.find(
      (approval) =>
        approval.supportsFeedback && approval.requestId === sendCtx.shownPendingApprovalIds[0],
    );
    const multipleModelBlock =
      multipleModelSelections === null
        ? null
        : multipleModelSendBlock({
            selectionCount: multipleModelSelections.length,
            serverSupportsWorktreeBootstrap:
              readEnvironmentPresentation(activeThread.environmentId)?.serverConfig?.environment
                .capabilities.requiredWorktreeBootstrap === true,
            isLocalDraftThread,
            isGitRepo,
            branch: activeThreadBranch,
          });
    if (multipleModelBlock === "server-outdated") {
      setThreadError(activeThread.id, "Update this server before starting multiple models.");
      return;
    }
    if (multipleModelBlock === "needs-new-git-thread") {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Choose models and a base branch",
          description:
            "Multiple models need a new thread in a Git project. Each gets its own worktree.",
        }),
      );
      return;
    }
    const {
      images: sendContextImages,
      files: composerFiles,
      terminalContexts: composerTerminalContexts,
      previewAnnotations: sendContextPreviewAnnotations,
      reviewComments: composerReviewComments,
      threadContexts: composerThreadContexts,
      environmentContexts: composerEnvironmentContexts,
      selectedProvider: ctxSelectedProvider,
      selectedModel: ctxSelectedModel,
      selectedProviderModels: ctxSelectedProviderModels,
      selectedPromptEffort: ctxSelectedPromptEffort,
      selectedModelSelection: ctxSelectedModelSelection,
      interactionMode: sendInteractionMode,
      interactionModeEnabled: sendInteractionModeEnabled,
    } = sendCtx;
    const { images: composerImages, previewAnnotations: composerPreviewAnnotations } =
      mergeDirectPreviewAnnotation({
        images: sendContextImages,
        fileCount: composerFiles.length,
        previewAnnotations: sendContextPreviewAnnotations,
        direct: directAnnotation,
      });
    // A direct "send annotation" writes the draft and sends in the same tick; the reference
    // must be in the text now, not after the next render.
    const promptForSend = directAnnotation
      ? ensureInlineContextReferences(promptRef.current, [
          previewAnnotationContextReference(directAnnotation.annotation),
        ])
      : promptRef.current;
    const strandedThread = threadContextsOutsideEnvironment({
      text: promptForSend,
      records: composerThreadContexts,
      environmentId,
      linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner =
        readEnvironmentPresentation(strandedThread.environmentId)?.entry.target.label ??
        "its machine";
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Attached thread is on another machine",
          description: `This machine's agent can't read "${strandedThread.title}". Remove it, or switch back to ${owner} to send.`,
        }),
      );
      return;
    }
    if (queuedRunEdit.isEditing) {
      // Edit mode repurposes the composer: sending saves the queued message
      // in place instead of dispatching a new turn.
      await queuedRunEdit.saveEdit(
        {
          prompt: appendVoiceFileContext(
            promptForSend,
            reconcileVoiceFileReferences(promptForSend, draftVoiceFileReferences),
          ),
          images: composerImages,
          files: composerFiles,
          terminalContexts: composerTerminalContexts,
          reviewComments: composerReviewComments,
          previewAnnotations: composerPreviewAnnotations,
          threadContexts: composerThreadContexts,
          environmentContexts: composerEnvironmentContexts,
        },
        setThreadError,
      );
      return;
    }
    const {
      trimmedPrompt: trimmed,
      sendableTerminalContexts: sendableComposerTerminalContexts,
      expiredTerminalContextCount,
      hasSendableContent,
    } = deriveComposerSendState({
      prompt: promptForSend,
      imageCount: composerImages.length + composerFiles.length,
      terminalContexts: composerTerminalContexts,
      elementContextCount:
        composerPreviewAnnotations.length +
        composerReviewComments.length +
        composerThreadContexts.length +
        composerEnvironmentContexts.length,
    });
    const feedbackCommand =
      ctxSelectedProvider === "codex" &&
      composerImages.length === 0 &&
      composerFiles.length === 0 &&
      sendableComposerTerminalContexts.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerThreadContexts.length === 0 &&
      composerEnvironmentContexts.length === 0
        ? parseCodexFeedbackCommand(trimmed)
        : null;
    if (feedbackCommand && multipleModelSelections === null) {
      if (!isServerThread || activeThread.activeProviderThreadId === null) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: "Start a Codex thread first",
            description: "Send a message before you submit feedback.",
          }),
        );
        return;
      }
      feedbackUploadsInFlightRef.current.add(routeThreadKey);
      await submitCodexFeedback({
        submission: {
          id: newMessageId(),
          command: trimmed,
          createdAt: new Date().toISOString(),
        },
        clearDraft: () => {
          promptRef.current = "";
          clearComposerDraftContent(composerDraftTarget);
          composerRef.current?.resetCursorState();
        },
        onUpdate: (submission) => {
          setFeedbackSubmissionsByThreadKey((current) => {
            const existing = current[routeThreadKey] ?? [];
            const found = existing.some((entry) => entry.id === submission.id);
            return {
              ...current,
              [routeThreadKey]: found
                ? existing.map((entry) => (entry.id === submission.id ? submission : entry))
                : [...existing, submission],
            };
          });
        },
        upload: () =>
          uploadThreadFeedback({
            environmentId: activeThread.environmentId,
            input: { threadId: activeThread.id, ...feedbackCommand },
          }),
      }).finally(() => {
        feedbackUploadsInFlightRef.current.delete(routeThreadKey);
      });

      return;
    }
    if (
      !directAnnotation &&
      sendInteractionModeEnabled &&
      (showPlanFollowUpPrompt ||
        (sendCtx.showPlanImplementationActions && promptForSend.trim().length === 0)) &&
      activeProposedPlan &&
      composerImages.length === 0 &&
      composerFiles.length === 0
    ) {
      const followUp = resolvePlanFollowUpSubmission({
        draftText: promptForSend,
        planMarkdown: activeProposedPlan.planMarkdown,
      });
      if (followUp.interactionMode === "default") {
        const implementation = resolvePlanImplementationDispatch({
          planMarkdown: activeProposedPlan.planMarkdown,
          strategy: sendCtx.planImplementationStrategy ?? { kind: "standard" },
          selectedProviderInstanceId: ctxSelectedModelSelection.instanceId,
          providerStatuses:
            appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? [],
        });
        if (implementation._tag === "Blocked") {
          setThreadError(activeThread.id, implementation.error);
          return;
        }
        followUp.text = implementation.prompt;
      }
      const followUpVoiceReferences = reconcileVoiceFileReferences(
        promptForSend,
        draftVoiceFileReferences,
      );
      const followUpText = appendVoiceFileContext(followUp.text, followUpVoiceReferences);
      const outgoingFollowUpText = formatOutgoingPrompt({
        provider: ctxSelectedProvider,
        model: ctxSelectedModel,
        models: ctxSelectedProviderModels,
        effort: ctxSelectedPromptEffort,
        text: followUpText.trim(),
      });
      if (composerRef.current?.validateProviderInput(outgoingFollowUpText) === false) {
        return;
      }
      const followUpPromptSnapshot = promptRef.current;
      const followUpTerminalContexts = [...sendableComposerTerminalContexts];
      const followUpReviewComments = [...composerReviewComments];
      const followUpPreviewAnnotations = [...composerPreviewAnnotations];
      const followUpThreadContexts = [...composerThreadContexts];
      const followUpEnvironmentContexts = [...composerEnvironmentContexts];
      promptRef.current = "";
      clearComposerDraftContent(composerDraftTarget);
      composerRef.current?.resetCursorState();
      const followUpSent = await submitPlanFollowUp(view, {
        text: followUpText,
        context: buildMessageContext({
          terminalContexts: sendableComposerTerminalContexts,
          reviewComments: composerReviewComments,
          previewAnnotations: composerPreviewAnnotations,
          threadContexts: composerThreadContexts,
          environmentContexts: composerEnvironmentContexts,
        }),
        interactionMode: followUp.interactionMode,
        ...(fetchModeForSend === undefined ? {} : { fetchMode: fetchModeForSend }),
      });
      if (!followUpSent) {
        useComposerDraftStore
          .getState()
          .setVoiceFileReferences(composerDraftTarget, followUpVoiceReferences);
        restorePlanFollowUpComposer({
          snapshot: {
            prompt: followUpPromptSnapshot,
            terminalContexts: followUpTerminalContexts,
            reviewComments: followUpReviewComments,
            previewAnnotations: followUpPreviewAnnotations,
            threadContexts: followUpThreadContexts,
            environmentContexts: followUpEnvironmentContexts,
          },
          draftHasUserContent: composerDraftHasUserContent(
            useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
          ),
          routeIsCurrent: currentRouteThreadKeyRef.current === routeThreadKey,
          writeComposerRefs: (snapshot) => {
            promptRef.current = snapshot.prompt;
            composerTerminalContextsRef.current = [...snapshot.terminalContexts];
          },
          writePrompt: (prompt) => setComposerDraftPrompt(composerDraftTarget, prompt),
          writeTerminalContexts: (contexts) =>
            setComposerDraftTerminalContexts(composerDraftTarget, [...contexts]),
          writeReviewComments: (comments) =>
            setComposerDraftReviewComments(composerDraftTarget, [...comments]),
          writePreviewAnnotations: (annotations) =>
            setComposerDraftPreviewAnnotations(composerDraftTarget, [...annotations]),
          writeThreadContexts: (records) =>
            setComposerDraftThreadContexts(composerDraftTarget, [...records]),
          writeEnvironmentContexts: (records) =>
            setComposerDraftEnvironmentContexts(composerDraftTarget, [...records]),
          resetCursor: (options) => composerRef.current?.resetCursorState(options),
        });
      } else if (
        submissionIntent === "background" &&
        currentRouteThreadKeyRef.current === routeThreadKey
      ) {
        handleNewThreadInActiveProject();
      }
      return;
    }
    const standaloneSlashCommand =
      composerImages.length === 0 &&
      composerFiles.length === 0 &&
      sendableComposerTerminalContexts.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerThreadContexts.length === 0 &&
      composerEnvironmentContexts.length === 0
        ? parseStandaloneComposerSlashCommand(trimmed, sendInteractionModeEnabled)
        : null;
    if (standaloneSlashCommand && multipleModelSelections === null) {
      handleInteractionModeChange(standaloneSlashCommand);
      promptRef.current = "";
      clearComposerDraftContent(composerDraftTarget);
      composerRef.current?.resetCursorState();
      return;
    }
    if (!hasSendableContent) {
      if (expiredTerminalContextCount > 0) {
        const toastCopy = buildExpiredTerminalContextToastCopy(
          expiredTerminalContextCount,
          "empty",
        );
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: toastCopy.title,
            description: toastCopy.description,
          }),
        );
      }
      return;
    }
    if (!activeProject) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: "Choose a project first",
          description: "This draft no longer points to an available project.",
        }),
      );
      return;
    }
    const threadIdForSend = activeThread.id;
    const sendSnapshot = snapshotComposerSend({
      prompt: promptForSend,
      images: composerImages,
      files: composerFiles,
      terminalContexts: composerTerminalContexts,
      sendableTerminalContexts: sendableComposerTerminalContexts,
      previewAnnotations: composerPreviewAnnotations,
      reviewComments: composerReviewComments,
      threadContexts: composerThreadContexts,
      environmentContexts: composerEnvironmentContexts,
    });
    const {
      files: composerFilesSnapshot,
      attachments: composerAttachmentsSnapshot,
      terminalContexts: composerTerminalContextsSnapshot,
      previewAnnotations: composerPreviewAnnotationsSnapshot,
      reviewComments: composerReviewCommentsSnapshot,
      threadContexts: composerThreadContextsSnapshot,
      environmentContexts: composerEnvironmentContextsSnapshot,
      messageText: originalMessageTextForSend,
    } = sendSnapshot;
    const {
      missingWorktreeBaseBranch,
      baseBranchForWorktree,
      compactBeforeSend,
      turnDispatchMode,
      shouldQueueBehindActiveRun,
    } = planComposerTurn({
      messageText: originalMessageTextForSend,
      sendQueuesBehindSetup,
      isServerThread,
      activeMessageCount,
      sendEnvMode,
      worktreePath: activeThread.worktreePath,
      activeThreadBranch,
      resumeCompactionTokens,
      keepFullHistory,
      phase,
      dispatchMode,
    });
    if (missingWorktreeBaseBranch) {
      setThreadError(threadIdForSend, "Select a base branch before sending in New worktree mode.");
      return;
    }
    const draftBeforePreparation = useComposerDraftStore
      .getState()
      .getComposerDraft(composerDraftTarget);
    const preparationGeneration = ++composerSendGenerationRef.current;
    const selectedModelBeforePreparation = JSON.stringify(ctxSelectedModelSelection);
    const approvalsBeforePreparation = JSON.stringify(
      pendingApprovalsRef.current.map((approval) => approval.requestId),
    );
    const isPreparationCurrent = () => {
      if (
        composerSendGenerationRef.current !== preparationGeneration ||
        (!detached && currentRouteThreadKeyRef.current !== routeThreadKey) ||
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      )
        return false;
      if (promptRef.current !== promptAtSend && promptRef.current !== promptForSend) return false;
      if (
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) !==
        draftBeforePreparation
      )
        return false;
      if (detached) return true;
      const current = composerRef.current?.getSendContext();
      if (
        !current ||
        current.composerMode !== sendCtx.composerMode ||
        JSON.stringify(current.selectedModelSelection) !== selectedModelBeforePreparation
      )
        return false;
      if (
        JSON.stringify(pendingApprovalsRef.current.map((approval) => approval.requestId)) !==
        approvalsBeforePreparation
      )
        return false;
      if (isServerThread) {
        const shell = readThreadShell(scopeThreadRef(environmentId, threadIdForSend));
        if (
          !shell ||
          shell.latestRun?.runId !== activeThread.latestRun?.runId ||
          shell.runtime?.activeRunId !== activeThread.runtime?.activeRunId ||
          shell.runtimeMode !== activeThread.runtimeMode ||
          shell.hasPendingUserInput !== activeThread.hasPendingUserInput
        )
          return false;
      }
      return true;
    };
    const preparationInput = {
      prompt: originalMessageTextForSend,
      composerMode: sendCtx.composerMode,
      preferences: {
        experimentalFetch: sendPreferences.experimentalFetch,
        improvePromptBeforeSend:
          sendPreferences.improvePromptBeforeSend &&
          !directAnnotation &&
          approvalFeedbackTarget === undefined,
      },
      supportsAgentWorkflow:
        (appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.environment
          .capabilities.agentWorkflowVersion ?? 0) >= 1,
      voiceFileReferences: draftVoiceFileReferences,
      isCurrent: isPreparationCurrent,
      improve: async (text: string) => {
        const result = await improvePrompt({
          environmentId,
          input: { projectId: activeProject.id, text },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        return result.value.text;
      },
      format: (text: string, references) =>
        formatOutgoingPrompt({
          provider: ctxSelectedProvider,
          model: ctxSelectedModel,
          models: ctxSelectedProviderModels,
          effort: ctxSelectedPromptEffort,
          text: appendVoiceFileContext(text || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT, references),
        }),
    } satisfies ComposerSendPreparationInput;
    sendInFlightRef.current = true;
    if (shouldImproveComposerPrompt(preparationInput))
      setPromptPreparation({ routeThreadKey, generation: preparationGeneration });
    const preparationResult = await settlePromise(() =>
      prepareComposerSend(preparationInput),
    ).finally(() => {
      if (composerSendGenerationRef.current === preparationGeneration)
        sendInFlightRef.current = false;
      setPromptPreparation((current) =>
        current?.routeThreadKey === routeThreadKey && current.generation === preparationGeneration
          ? null
          : current,
      );
    });
    if (preparationResult._tag === "Failure") {
      const error = squashAtomCommandFailure(preparationResult);
      if (isPreparationCurrent())
        setThreadError(
          threadIdForSend,
          error instanceof Error ? error.message : "Could not improve the prompt.",
        );
      return;
    }
    const prepared = preparationResult.value;
    if (prepared === null) return;
    const messageTextForSend = prepared.prompt;
    // Records bind attachments by the id each side knows: the local id for the optimistic
    // row, the upload id (or local id on the data-URL path) on the wire; the server
    // rebinds them to the persisted id.
    const buildOutgoingMessageContext = (attachmentIds: ReadonlyArray<string>) =>
      buildMessageContext({
        terminalContexts: composerTerminalContextsSnapshot,
        reviewComments: composerReviewCommentsSnapshot,
        previewAnnotations: composerPreviewAnnotationsSnapshot,
        threadContexts: composerThreadContextsSnapshot,
        environmentContexts: composerEnvironmentContextsSnapshot,
        attachments: composerAttachmentsSnapshot.map((attachment, index) => ({
          attachment,
          attachmentId: attachmentIds[index] ?? attachment.id,
        })),
      });
    const outgoingMessageContext = buildOutgoingMessageContext(
      composerAttachmentsSnapshot.map((attachment) => attachment.id),
    );
    const messageIdForSend = newMessageId();
    const messageCreatedAt = new Date().toISOString();
    const composerVoiceFileReferences = prepared.voiceFileReferences;
    const outgoingMessageText = prepared.text;
    if (composerRef.current?.validateProviderInput(outgoingMessageText) === false) {
      return;
    }

    const readLiveAttachmentCapabilities = () => {
      const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId) ?? null;
      const liveSupportsAttachmentUploads = config !== null;
      return {
        supportsAttachmentUploads: liveSupportsAttachmentUploads,
        fileBlockReason: fileAttachmentCapabilityBlockReason({
          files: composerFilesSnapshot,
          attachmentUploadsCapabilityKnown: config !== null,
          supportsAttachmentUploads: liveSupportsAttachmentUploads,
          maxFileAttachmentBytes:
            config?.environment.capabilities.fileAttachments?.maxUploadBytes ?? null,
        }),
      };
    };

    const multipleTargets: MultipleModelTarget[] = [];
    for (const resolved of resolveMultipleModelTargets({
      selections: multipleModelSelections ?? [],
      providerInstanceEntries,
      messageText: messageTextForSend,
      planModeEnabled,
      interactionMode: sendInteractionMode,
    })) {
      if ("error" in resolved) {
        setThreadError(threadIdForSend, resolved.error);
        return;
      }
      if (composerRef.current?.validateProviderInput(resolved.text) === false) return;
      multipleTargets.push(resolved);
    }

    sendInFlightRef.current = true;
    const sendGeneration = ++composerSendGenerationRef.current;
    const attachmentCapabilitiesBeforeUpload = readLiveAttachmentCapabilities();
    if (attachmentCapabilitiesBeforeUpload.fileBlockReason !== null) {
      sendInFlightRef.current = false;
      setThreadError(threadIdForSend, attachmentCapabilitiesBeforeUpload.fileBlockReason);
      return;
    }
    const turnUsesAttachmentUploads =
      composerFilesSnapshot.length > 0
        ? attachmentCapabilitiesBeforeUpload.supportsAttachmentUploads
        : (readEnvironmentPresentation(environmentId)?.serverConfig ?? null) !== null;
    if (turnUsesAttachmentUploads && composerAttachmentsSnapshot.length > 0) {
      for (const attachment of composerAttachmentsSnapshot) {
        const upload =
          readAttachmentUpload(attachment.id)?.status === "failed"
            ? retryAttachmentUpload
            : startAttachmentUpload;
        upload({
          environmentId,
          image: attachment,
          draftTarget: composerDraftTarget,
        });
      }
      await awaitAttachmentUploads(composerAttachmentsSnapshot.map((attachment) => attachment.id));
      const attachmentCapabilitiesAfterUpload = readLiveAttachmentCapabilities();
      if (attachmentCapabilitiesAfterUpload.fileBlockReason !== null) {
        sendInFlightRef.current = false;
        setThreadError(threadIdForSend, attachmentCapabilitiesAfterUpload.fileBlockReason);
        return;
      }
      if (getUploadedAttachments({ environmentId, images: composerAttachmentsSnapshot }) === null) {
        sendInFlightRef.current = false;
        setThreadError(threadIdForSend, "Retry or remove failed uploads before sending.");
        return;
      }
    }

    if (
      multipleModelSelections === null &&
      shouldDockDraftHeroForSubmission({ isDraftHeroState, activeThreadKey, submissionIntent }) &&
      activeThreadKey
    ) {
      let resolveDockStarted: (() => void) | undefined;
      const dockStarted = new Promise<void>((resolve) => {
        resolveDockStarted = resolve;
      });
      const dockTransition = runMobileComposerTransition(
        () => {
          flushSync(() => {
            captureDraftHeroComposerRect();
            setDockedDraftHeroThreadKey(activeThreadKey);
          });
          resolveDockStarted?.();
        },
        {
          active: panelAnimationsActive,
          durationMs: panelAnimationDurationMs,
        },
      );
      void dockTransition.catch(() => resolveDockStarted?.());
      await dockStarted;
    }

    const attachmentCapabilitiesBeforeDispatch = readLiveAttachmentCapabilities();
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      attachmentCapabilitiesBeforeDispatch.fileBlockReason !== null
    ) {
      sendInFlightRef.current = false;
      setThreadError(
        threadIdForSend,
        attachmentCapabilitiesBeforeDispatch.fileBlockReason ??
          "This connection cannot change threads.",
      );
      setDockedDraftHeroThreadKey((currentThreadKey) =>
        currentThreadKey === activeThreadKey ? null : currentThreadKey,
      );
      return;
    }
    // A message sent while approvals are pending redirects the agent. They are declined only
    // here, after everything above has accepted the send, so local commands and rejected
    // drafts leave them alone. After navigating away during an upload, the shown approvals
    // are another thread's, so this send leaves them alone too.
    const approvalsToDecline =
      currentRouteThreadKeyRef.current === routeThreadKey
        ? pendingApprovalsRef.current.filter((approval) =>
            sendCtx?.shownPendingApprovalIds.includes(approval.requestId),
          )
        : [];
    if (approvalsToDecline.length > 0 || approvalFeedbackTarget !== undefined) {
      // A draft edited since send, or a paste still landing in it, is no longer the message
      // the user sent.
      const attachmentIdsAtSend = composerAttachmentsSnapshot.map((attachment) => attachment.id);
      // A direct annotation send writes its image and reference into the draft as it sends,
      // so the live draft may still lack them; anything else differing is a real edit.
      const annotationImageId = directAnnotation?.image?.id;
      const attachmentIdsBeforeAnnotation = attachmentIdsAtSend.filter(
        (id) => id !== annotationImageId,
      );
      const sameIds = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
        left.length === right.length && left.every((id, index) => id === right[index]);
      const draftChangedSinceSend = () => {
        if (composerRef.current?.hasPendingAttachments() === true) return true;
        const sendContext = composerRef.current?.getSendContext();
        const attachmentIds = sendContext
          ? [...sendContext.images, ...sendContext.files].map((attachment) => attachment.id)
          : attachmentIdsAtSend;
        const promptUnchanged =
          promptRef.current === promptAtSend || promptRef.current === promptForSend;
        const attachmentsUnchanged =
          sameIds(attachmentIds, attachmentIdsAtSend) ||
          (annotationImageId !== undefined &&
            sameIds(attachmentIds, attachmentIdsBeforeAnnotation));
        return !promptUnchanged || !attachmentsUnchanged;
      };
      const draftBeforeDecline = useComposerDraftStore
        .getState()
        .getComposerDraft(composerDraftTarget);
      const changedBeforeDecline = draftChangedSinceSend();
      const pendingIdsBeforeDecline = pendingApprovalsRef.current.map(
        (approval) => approval.requestId,
      );
      const approvalResponding = approvalsToDecline.some((approval) =>
        respondingRequestIdsRef.current.includes(approval.requestId),
      );
      if (approvalFeedbackTarget !== undefined) {
        if (composerAttachmentsSnapshot.length > 0 || outgoingMessageContext !== undefined) {
          setThreadError(
            threadIdForSend,
            "Send approval feedback without attachments or added context.",
          );
          sendInFlightRef.current = false;
          return;
        }
        if (
          changedBeforeDecline ||
          approvalResponding ||
          currentRouteThreadKeyRef.current !== routeThreadKey
        ) {
          sendInFlightRef.current = false;
          return;
        }
        const sent = await sendApprovalFeedback(
          approvalFeedbackTarget,
          messageTextForSend,
          onRespondToApprovalStable,
        ).catch(() => false);
        sendInFlightRef.current = false;
        if (
          sent &&
          !draftChangedSinceSend() &&
          currentRouteThreadKeyRef.current === routeThreadKey &&
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) ===
            draftBeforeDecline
        ) {
          promptRef.current = "";
          clearComposerDraftContent(composerDraftTarget);
          composerRef.current?.resetCursorState();
        }
        return;
      }
      const declined =
        !changedBeforeDecline &&
        !approvalResponding &&
        (await declinePendingApprovals(approvalsToDecline, onRespondToApprovalStable).catch(
          () => false,
        ));
      const draftChanged =
        changedBeforeDecline ||
        draftChangedSinceSend() ||
        useComposerDraftStore.getState().getComposerDraft(composerDraftTarget) !==
          draftBeforeDecline;
      // An approval that arrived during the decline would block the redirect; keep the draft so
      // the next send declines it too.
      const approvalArrived = pendingApprovalsRef.current.some(
        (approval) => !pendingIdsBeforeDecline.includes(approval.requestId),
      );
      if (
        !declined ||
        draftChanged ||
        approvalArrived ||
        currentRouteThreadKeyRef.current !== routeThreadKey
      ) {
        sendInFlightRef.current = false;
        setDockedDraftHeroThreadKey((currentThreadKey) =>
          currentThreadKey === activeThreadKey ? null : currentThreadKey,
        );
        const notice = approvalRedirectNotice({
          draftChanged,
          declined,
          approvalResponding,
          approvalArrived,
        });
        if (notice !== null) {
          toastManager.add({
            type: "info",
            title: notice,
            description: "Send again when it's ready.",
          });
        }
        return;
      }
    }
    if (sendQueuesBehindSetup) {
      setSetupQueueSendThreadKey(activeThreadKey);
    } else {
      beginLocalDispatch({
        preparingWorktree: multipleModelSelections !== null || Boolean(baseBranchForWorktree),
        submissionIntent:
          submissionIntent === "background" && !isLocalDraftThread
            ? "foreground"
            : submissionIntent,
      });
      beginWorktreeSetup(
        multipleModelSelections === null && baseBranchForWorktree
          ? { environmentId: activeThread.environmentId, threadId: threadIdForSend }
          : null,
      );
    }

    const turnAttachmentsPromise = prepareTurnAttachments({
      environmentId,
      attachments: composerAttachmentsSnapshot,
      usesAttachmentUploads: turnUsesAttachmentUploads,
    });
    if (multipleModelSelections !== null) {
      await sendToMultipleModels(view, {
        threadId: threadIdForSend,
        project: activeProject,
        branch: activeThreadBranch!,
        selections: multipleModelSelections,
        targets: multipleTargets,
        allowAgentPlanMode: planModeEnabled,
        voiceFileReferences: composerVoiceFileReferences,
        ...(prepared.fetchMode === undefined ? {} : { fetchMode: prepared.fetchMode }),
        sendSnapshot,
        createdAt: messageCreatedAt,
        attachmentsPromise: turnAttachmentsPromise,
        usesAttachmentUploads: turnUsesAttachmentUploads,
        readFileBlockReason: () => readLiveAttachmentCapabilities().fileBlockReason,
        buildOutgoingMessageContext,
        isCurrentSend: () => composerSendGenerationRef.current === sendGeneration,
      });
      return;
    }
    const optimisticAttachments = optimisticMessageAttachments(composerAttachmentsSnapshot);
    if (!shouldQueueBehindActiveRun) {
      anchorNewTurn(
        scopedThreadKey(scopeThreadRef(activeThread.environmentId, threadIdForSend)),
        messageIdForSend,
      );
    }
    const optimisticMessage: ChatMessage = {
      id: messageIdForSend,
      role: "user",
      text: outgoingMessageText,
      ...(optimisticAttachments.length > 0 ? { attachments: optimisticAttachments } : {}),
      ...(outgoingMessageContext !== undefined ? { context: outgoingMessageContext } : {}),
      runId: null,
      createdAt: messageCreatedAt,
      updatedAt: messageCreatedAt,
      streaming: false,
      ...(shouldQueueBehindActiveRun
        ? { inputIntent: "queued_turn" as const }
        : phase === "running" && dispatchMode === "steer"
          ? { inputIntent: "steer" as const }
          : {}),
    };
    // After leaving the thread during an upload, its previews were already released and the
    // message is never shown, so tracking them would keep them alive past the thread.
    if (currentRouteThreadKeyRef.current === routeThreadKey) {
      optimisticBlobPreviews.track(optimisticMessage);
    } else {
      optimisticBlobPreviews.release(optimisticMessage);
    }
    setOptimisticUserMessages((existing) => [...existing, optimisticMessage]);
    setThreadError(threadIdForSend, null);
    if (expiredTerminalContextCount > 0) {
      const toastCopy = buildExpiredTerminalContextToastCopy(
        expiredTerminalContextCount,
        "omitted",
      );
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: toastCopy.title,
          description: toastCopy.description,
        }),
      );
    }
    const sentDraftThreadRef = isLocalDraftThread
      ? scopeThreadRef(environmentId, threadIdForSend)
      : null;
    // Keep new-thread flows from reusing this draft while attachments and worktree setup settle.
    if (sentDraftThreadRef) markPromotedDraftThreadByRef(sentDraftThreadRef);
    promptRef.current = "";
    clearComposerDraftContent(composerDraftTarget);
    composerRef.current?.resetCursorState();

    const title = deriveThreadTitleSeed({
      text: messageTextForSend,
      attachments: composerAttachmentsSnapshot,
      fallbackLabels: sendTitleFallbackLabels(sendSnapshot),
    });
    const threadCreateModelSelection = createModelSelection(
      ctxSelectedModelSelection.instanceId,
      ctxSelectedModel || activeProjectDefaultModelSelection?.model || DEFAULT_MODEL,
      ctxSelectedModelSelection.options,
    );

    let failure: AtomCommandResult<unknown, unknown> | null = null;

    if (failure === null && isServerThread) {
      const settingsResult = await persistThreadSettingsForNextTurn({
        threadId: threadIdForSend,
        createdAt: messageCreatedAt,
        ...(localCheckoutBranchMismatch
          ? { branch: localCheckoutBranchMismatch.currentBranch }
          : {}),
        runtimeMode,
        interactionMode: sendInteractionMode,
      });
      if (settingsResult._tag === "Failure") {
        failure = settingsResult;
      }
    }

    const turnAttachmentsResult = await settlePromise(async () => {
      const turnAttachments = await turnAttachmentsPromise;
      const liveFileBlockReason = readLiveAttachmentCapabilities().fileBlockReason;
      if (liveFileBlockReason !== null) {
        throw new Error(liveFileBlockReason);
      }
      return turnAttachments;
    });
    if (failure === null && turnAttachmentsResult._tag === "Failure") {
      failure = turnAttachmentsResult;
    }

    if (failure === null && compactBeforeSend) {
      const compactResult = await startThreadTurn({
        environmentId,
        input: {
          threadId: threadIdForSend,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: "/compact",
            attachments: [],
            idleCompaction: "onReturn",
          },
          modelSelection: ctxSelectedModelSelection,
          runtimeMode,
          interactionMode: sendInteractionMode,
        },
      });
      if (compactResult._tag === "Failure") {
        failure = compactResult;
      }
    }

    let backgroundDraftOpened = false;
    let turnStartSucceeded = false;
    if (failure === null && turnAttachmentsResult._tag === "Success") {
      const bootstrap =
        isLocalDraftThread || baseBranchForWorktree
          ? {
              ...(isLocalDraftThread
                ? {
                    createThread: {
                      projectId: activeProject.id,
                      title,
                      modelSelection: threadCreateModelSelection,
                      runtimeMode,
                      interactionMode: sendInteractionMode,
                      branch: activeThreadBranch,
                      worktreePath: activeThread.worktreePath,
                      createdAt: activeThread.createdAt,
                    },
                  }
                : {}),
              ...(baseBranchForWorktree
                ? {
                    prepareWorktree: {
                      projectCwd: activeProject.workspaceRoot,
                      baseBranch: baseBranchForWorktree,
                      ...(startFromOrigin ? { startFromOrigin: true } : {}),
                    },
                    runSetupScript: true,
                  }
                : {}),
            }
          : undefined;
      const backgroundThreadRef =
        submissionIntent === "background" && isLocalDraftThread
          ? scopeThreadRef(environmentId, threadIdForSend)
          : null;
      if (backgroundThreadRef) beginBackgroundDraftSubmissionByRef(backgroundThreadRef);
      const startPromise = (async () => {
        let dispatchBootstrap = bootstrap;
        if (sendCtx.composerMode === "deep-plan") {
          const serverThread = readThreadShell(scopeThreadRef(environmentId, threadIdForSend));
          if (bootstrap?.createThread) {
            if (!serverThread) {
              const created = await createDeepPlanThread({
                environmentId,
                input: { threadId: threadIdForSend, ...bootstrap.createThread },
              });
              if (created._tag === "Failure") return created;
            }
            const { createThread: _created, ...remaining } = bootstrap;
            dispatchBootstrap = remaining.prepareWorktree ? remaining : undefined;
          }
          const run = serverThread?.deepPlan ?? activeThread.deepPlan;
          if (
            !run ||
            isDeepPlanLegacyRun(run) ||
            run.phase === "completed" ||
            run.phase === "cancelled"
          ) {
            const started = await dispatchDeepPlan({
              environmentId,
              input: buildDeepPlanStartCommand({
                threadId: threadIdForSend,
                commandId: CommandId.make(randomUUID()),
                createdAt: messageCreatedAt,
                chats: sendCtx.deepPlanSourceRefs,
                includeProjectChats: sendCtx.deepPlanIncludeProjectChats === true,
              }),
            });
            if (started._tag === "Failure") return started;
          }
        }
        return startThreadTurn(
          preparedComposerTurnRequest(
            {
              environmentId,
              input: {
                threadId: threadIdForSend,
                message: {
                  messageId: messageIdForSend,
                  role: "user",
                  attachments: turnAttachmentsResult.value,
                  ...withMessageContext({
                    text: outgoingMessageText,
                    context: buildOutgoingMessageContext(
                      boundAttachmentIds(turnAttachmentsResult.value, composerAttachmentsSnapshot),
                    ),
                  }),
                },
                modelSelection: ctxSelectedModelSelection,
                titleSeed: title,
                runtimeMode,
                interactionMode: sendInteractionMode,
                deepPlanning: sendCtx.composerMode === "deep-plan",
                allowAgentPlanMode: planModeEnabled,
                dispatchMode: turnDispatchMode,
                ...(dispatchBootstrap ? { bootstrap: dispatchBootstrap } : {}),
                createdAt: messageCreatedAt,
              },
            },
            prepared,
          ),
        );
      })().catch((cause: unknown) => AsyncResult.failure(Cause.fail(cause)));

      if (backgroundThreadRef) {
        try {
          backgroundDraftOpened = Boolean(
            await handleNewThread(
              scopeProjectRef(activeProject.environmentId, activeProject.id),
              resolveBackgroundDraftWorkspaceOptions({
                envMode: sendEnvMode,
                branch: activeThreadBranch,
                startFromOrigin,
              }),
            ),
          );
        } catch (error) {
          clearBackgroundDraftSubmissionByRef(backgroundThreadRef);
          toastManager.add(
            stackedThreadToast({
              type: "warning",
              title: "Could not open a fresh composer",
              description: error instanceof Error ? error.message : undefined,
            }),
          );
        }
      }
      const startResult = await startPromise;
      if (startResult._tag === "Failure") {
        failure = startResult;
      } else {
        turnStartSucceeded = true;
        setKeepFullHistory(routeThreadKey, false);
        if (turnUsesAttachmentUploads) {
          releaseDraftAttachments(composerAttachmentsSnapshot);
        }
        acknowledgeActiveThreadWoke();
        // A draft still on screen finalizes once its thread route takes over.
        if (sentDraftThreadRef) {
          if (backgroundDraftOpened || currentRouteThreadKeyRef.current !== routeThreadKey) {
            finalizePromotedDraftThreadByRef(sentDraftThreadRef);
          } else {
            clearBackgroundDraftSubmissionByRef(sentDraftThreadRef);
          }
        }
        if (backgroundThreadRef) {
          if (backgroundDraftOpened) {
            toastManager.add(
              stackedThreadToast({
                type: "success",
                title: "Started in background",
                timeout: 5_000,
                actionProps: {
                  children: "Open",
                  onClick: () => {
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: buildThreadRouteParams(backgroundThreadRef),
                    });
                  },
                },
              }),
            );
          }
        } else if (
          submissionIntent === "background" &&
          currentRouteThreadKeyRef.current === routeThreadKey
        ) {
          handleNewThreadInActiveProject();
        }
        void recordPromptSent(environmentId);
      }
    }

    if (failure !== null) {
      if (isLocalDraftThread && draftId && draftThread) {
        restoreFailedDraftThread(
          draftId,
          draftThread,
          wasBootstrapThreadDeleted(squashAtomCommandFailure(failure))
            ? newThreadId()
            : threadIdForSend,
        );
        clearBackgroundDraftSubmissionByRef(scopeThreadRef(environmentId, threadIdForSend));
      }
      if (
        !composerDraftHasUserContent(
          useComposerDraftStore.getState().getComposerDraft(composerDraftTarget),
        )
      ) {
        setOptimisticUserMessages((existing) => {
          const next = existing.filter((message) => message.id !== messageIdForSend);
          return next.length === existing.length ? existing : next;
        });
        // The restored draft clones its images, so the sent copies are no longer used.
        optimisticBlobPreviews.release(optimisticMessage);
        const retryComposerImages = restoreComposerDraft(composerDraftTarget, sendSnapshot);
        useComposerDraftStore
          .getState()
          .setVoiceFileReferences(composerDraftTarget, composerVoiceFileReferences);
        if (currentRouteThreadKeyRef.current === routeThreadKey) {
          promptRef.current = sendSnapshot.messageText;
          composerImagesRef.current = retryComposerImages;
          composerFilesRef.current = composerFilesSnapshot;
          composerTerminalContextsRef.current = composerTerminalContextsSnapshot;
          composerRef.current?.resetCursorState({
            cursor: collapseExpandedComposerCursor(
              sendSnapshot.messageText,
              sendSnapshot.messageText.length,
            ),
            prompt: sendSnapshot.messageText,
            detectTrigger: true,
          });
        }
      }
      if (!isAtomCommandInterrupted(failure)) {
        const error = squashAtomCommandFailure(failure);
        setThreadError(
          threadIdForSend,
          error instanceof Error ? error.message : "Failed to send message.",
        );
        if (
          !detached &&
          draftId &&
          (backgroundDraftOpened || currentRouteThreadKeyRef.current !== routeThreadKey)
        ) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title:
                submissionIntent === "background"
                  ? "Background task failed"
                  : "Could not start thread",
              description: error instanceof Error ? error.message : "Failed to send message.",
              actionProps: {
                children: "Open draft",
                onClick: () => {
                  void navigate({ to: "/draft/$draftId", params: { draftId } });
                },
              },
            }),
          );
        }
      }
    }
    sendInFlightRef.current = false;
    setSetupQueueSendThreadKey((current) => (current === activeThreadKey ? null : current));
    if (!turnStartSucceeded) {
      setDockedDraftHeroThreadKey((currentThreadKey) =>
        currentThreadKey === activeThreadKey ? null : currentThreadKey,
      );
      if (!sendQueuesBehindSetup) resetLocalDispatch();
    }
  };

  const onSend = (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    directAnnotation?: {
      annotation: PreviewAnnotationPayload;
      image: ComposerImageAttachment | null;
    },
  ) => send(input, false, e, dispatchMode, submissionIntent, directAnnotation);

  const sendDetached = async (
    composer: Pick<ChatComposerHandle, "hasPendingAttachments">,
    shownContext: ReturnType<ChatComposerHandle["getSendContext"]>,
    alternateModifier: boolean,
  ) => {
    const draft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
    if (!composerDraftHasUserContent(draft) || !draft) return;
    const shell = isServerThread ? readThreadShell(scopeThreadRef(environmentId, threadId)) : null;
    const phase = shell ? derivePhase(shell.runtime) : input.phase;
    const promptRef = { current: draft.prompt };
    let error = sendBlockedReason;
    if (
      error === null &&
      !composer.hasPendingAttachments() &&
      !queuedRunEdit.isEditing &&
      !draft.replyTarget &&
      // These open something in the chat instead of sending a message.
      !isUsageLimitsCommand(draft.prompt) &&
      !parseSideChatCommand(draft.prompt) &&
      (!isServerThread || (shell !== null && !shell.hasPendingUserInput))
    ) {
      const sendContext = {
        ...shownContext,
        prompt: draft.prompt,
        images: draft.images,
        files: draft.files,
        terminalContexts: draft.terminalContexts,
        previewAnnotations: draft.previewAnnotations,
        reviewComments: draft.reviewComments,
        threadContexts: draft.threadContexts,
        environmentContexts: draft.environmentContexts,
      };
      await send(
        {
          composerRef: {
            current: {
              getSendContext: () => sendContext,
              validateProviderInput: (providerInput) => {
                const message = getComposerSubmissionValidationMessage({
                  prompt: promptRef.current,
                  providerInput,
                  submissionTarget: "provider-turn",
                });
                error = message;
                return message === null;
              },
              resetCursorState: noop,
              hasPendingAttachments: composer.hasPendingAttachments,
            },
          },
          promptRef,
          composerImagesRef: { current: [...draft.images] },
          composerFilesRef: { current: [...draft.files] },
          composerTerminalContextsRef: { current: [...draft.terminalContexts] },
          currentRouteThreadKeyRef: { current: null },
          activeThread: shell ?? input.activeThread,
          phase,
          isDraftHeroState: false,
          activePendingProgress: null,
          beginLocalDispatch: noop,
          resetLocalDispatch: noop,
          beginWorktreeSetup: noop,
          setDockedDraftHeroThreadKey: noop,
          setSetupQueueSendThreadKey: noop,
          setOptimisticUserMessages: noop,
          setThreadError: (targetThreadId, message) => {
            error = message;
            input.setThreadError(targetThreadId, message);
          },
          anchorNewTurn: noop,
        },
        true,
        undefined,
        resolveComposerDispatchMode({
          running: phase === "running",
          alternateModifier,
          activeTurnDefault: getClientSettings().followUpBehavior,
          canSteer,
        }),
      );
      // A sent message empties its prompt.
      if (error === null && promptRef.current === "") return;
    }
    const notSentToastId = toastManager.add(
      stackedThreadToast({
        type: "error",
        title: translate("chat.composer.voiceMessageNotSent"),
        description: error ?? translate("chat.composer.voiceMessageKept"),
        timeout: 0,
        actionProps: {
          children: translate("common.open"),
          onClick: () => {
            toastManager.close(notSentToastId);
            openChat(draftId ?? scopeThreadRef(environmentId, threadId));
          },
        },
      }),
    );
  };

  const dictationKey = composerDictationKey(composerDraftTarget);
  const dictatedSendQueued = useComposerDictationStore(
    (store) => store.views[dictationKey]?.sendQueued === true,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the module-level dictation this commit's send, which it runs if the chat is left before the text is final
  useLayoutEffect(() => {
    const composer = input.composerRef.current;
    if (!dictatedSendQueued || threadDetailLoading || !composer) return;
    const shownContext = composer.getSendContext();
    keepDetachedComposerDictationSend(
      dictationKey,
      (alternateModifier) => void sendDetached(composer, shownContext, alternateModifier),
    );
  });

  return { onSend, isImprovingPrompt: promptPreparation?.routeThreadKey === routeThreadKey };
}
