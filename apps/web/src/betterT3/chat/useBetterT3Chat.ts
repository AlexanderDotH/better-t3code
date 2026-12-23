import { useAtomValue } from "@effect/atom-react";
import { canSteerComposerMode, selectDurableDeepPlan } from "@t3tools/client-runtime/deep-planning";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveActiveThreadRun } from "@t3tools/client-runtime/state/thread-workflows";
import {
  resolveBetterT3FeatureFlag,
  resolveResultlessRetryTarget,
  type EnvironmentId,
  type MessageReplyReference,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { useDeepPlanChat } from "../../components/chat/useDeepPlanChat";
import { useMessageReplies } from "../../components/chat/useMessageReplies";
import { useRetryUserMessage } from "../../components/chat/useRetryUserMessage";
import type { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadFork } from "../../hooks/useThreadFork";
import { randomUUID } from "../../lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useQuietThreadShells, type useQuietThreadProjection } from "../../state/entities";
import type { useEnvironment } from "../../state/environments";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { environmentThreadShells, threadFamilies } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import type { SessionPhase } from "../../types";
import type { UnifiedSettings } from "@t3tools/contracts/settings";

type RetryInput = Parameters<typeof useRetryUserMessage>[0];
type ForkInput = Parameters<typeof useThreadFork>[0];
type DeepPlanInput = Parameters<typeof useDeepPlanChat>[0];

/** What the chat view already knows; the fork's chat features read it and add nothing to it. */
export interface BetterT3ChatInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: RetryInput["currentRouteThreadKeyRef"];
  readonly routeThreadRef: ScopedThreadRef;
  readonly routeThreadDetailRef: ScopedThreadRef | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadId: ThreadId | null;
  readonly activeThread: NonNullable<ForkInput["thread"]> | undefined;
  readonly activeProject: ForkInput["project"];
  readonly serverProjection:
    | NonNullable<ReturnType<typeof useQuietThreadProjection>>["projection"]
    | null;
  readonly serverConfig: NonNullable<ReturnType<typeof useEnvironment>>["serverConfig"] | null;
  readonly settings: UnifiedSettings;
  readonly clientSettingsHydrated: boolean;
  readonly embedded: boolean;
  readonly isServerThread: boolean;
  readonly canOperateThread: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly isSendBusy: boolean;
  readonly isResuming: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly isWorking: boolean;
  readonly isCompacting: boolean;
  readonly canSteer: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeHarnessSync: unknown;
  readonly harnessSendDisabledReason: string | null;
  readonly readOnlyDeepPlanReview: boolean;
  readonly phase: SessionPhase;
  readonly runtimeMode: ForkInput["runtimeMode"];
  readonly interactionMode: ForkInput["interactionMode"];
  readonly composerMode: DeepPlanInput["mode"];
  readonly composerDraftTarget: DeepPlanInput["draftTarget"];
  readonly composerSelectedModelSelection: DeepPlanInput["modelSelection"] | undefined;
  readonly deepPlanningAvailability: { readonly supported: boolean };
  readonly providerStatuses: DeepPlanInput["providers"];
  readonly rightPanelState: ReturnType<typeof selectThreadRightPanelState>;
  readonly composerRef: ComposerHandleRef;
  readonly setThreadError: RetryInput["setThreadError"];
  readonly scrollToEnd: RetryInput["scrollToEnd"];
  readonly scheduleComposerFocusStable: () => void;
  readonly sendAppMessageStable: (text: string) => Promise<void>;
  readonly navigate: ReturnType<typeof useNavigate>;
  readonly translate: ReturnType<typeof useInterfaceTranslator>["message"];
}

/**
 * Retry, thread fork, Deep Plan, message replies and the Agent UI host of one chat. The chat view
 * calls it once, right before it builds its send function.
 */
export function useBetterT3Chat(input: BetterT3ChatInput) {
  const {
    environmentId,
    threadId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    routeThreadRef,
    routeThreadDetailRef,
    activeThreadRef,
    activeThreadId,
    activeThread,
    activeProject,
    serverProjection,
    serverConfig,
    settings,
    clientSettingsHydrated,
    embedded,
    isServerThread,
    canOperateThread,
    activeEnvironmentUnavailable,
    isSendBusy,
    isResuming,
    isRevertingCheckpoint,
    isWorking,
    isCompacting,
    canSteer,
    threadDetailLoading,
    activeHarnessSync,
    harnessSendDisabledReason,
    readOnlyDeepPlanReview,
    phase,
    runtimeMode,
    interactionMode,
    composerMode,
    composerDraftTarget,
    composerSelectedModelSelection,
    deepPlanningAvailability,
    providerStatuses,
    rightPanelState,
    composerRef,
    setThreadError,
    scrollToEnd,
    scheduleComposerFocusStable,
    sendAppMessageStable,
    navigate,
    translate,
  } = input;
  const gt = useGT();
  const retryTarget = serverProjection ? resolveResultlessRetryTarget(serverProjection) : null;
  const retryAction = useRetryUserMessage({
    environmentId,
    threadId,
    routeThreadKey,
    currentRouteThreadKeyRef,
    target: retryTarget,
    originalText:
      serverProjection?.messages.find((message) => message.id === retryTarget?.messageId)?.text ??
      "",
    supported: isServerThread && serverConfig?.environment.capabilities.threadRetry === true,
    supportsAgentWorkflow: (serverConfig?.environment.capabilities.agentWorkflowVersion ?? 0) >= 1,
    blocked:
      isSendBusy ||
      isResuming ||
      isRevertingCheckpoint ||
      threadDetailLoading ||
      activeEnvironmentUnavailable ||
      activeHarnessSync !== null,
    composerRef,
    setThreadError,
    scrollToEnd,
  });
  const forkControl = useThreadFork({
    thread: activeThread ?? null,
    project: activeProject,
    available:
      isServerThread &&
      canOperateThread &&
      !embedded &&
      !activeEnvironmentUnavailable &&
      serverConfig?.environment.capabilities.threadForking === true,
    settings,
    runtimeMode,
    interactionMode,
    getModelSelection: () => composerRef.current?.getSendContext().selectedModelSelection,
    onError: setThreadError,
    onReady: scheduleComposerFocusStable,
  });
  const deepPlanOwnerThreads = useQuietThreadShells();
  const deepPlanChat = useDeepPlanChat({
    environmentId,
    threadRef: routeThreadRef,
    projectId: activeProject?.id ?? null,
    workspaceRoot: activeProject?.workspaceRoot,
    draftTarget: composerDraftTarget,
    mode: composerMode,
    run: selectDurableDeepPlan(activeThread, deepPlanOwnerThreads),
    threadShells: deepPlanOwnerThreads,
    supported: deepPlanningAvailability.supported,
    connected: !activeEnvironmentUnavailable,
    canOperate: canOperateThread,
    working: isWorking || isSendBusy || phase === "connecting",
    readOnlyReview: readOnlyDeepPlanReview,
    providers: providerStatuses,
    modelSelection: composerSelectedModelSelection ?? activeThread?.modelSelection ?? null,
    getModelSelection: () => composerRef.current?.getSendContext().selectedModelSelection,
  });
  const nativeSubagentDisplay = resolveBetterT3FeatureFlag(
    settings.betterT3Device,
    "agent.nativeSubagentDisplay",
  );
  const projectKnowledgeSupported =
    activeProject !== null &&
    (serverConfig?.environment.capabilities.projectKnowledgeVersion ?? 0) >= 1;
  const projectKnowledgeAvailable =
    projectKnowledgeSupported &&
    resolveBetterT3FeatureFlag(settings.betterT3Environment, "knowledge.graph");
  const vaultSurfaceAvailable = serverConfig?.onePasswordVault === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Remove persisted panel surfaces after their provider or feature becomes unavailable.
  useEffect(() => {
    if (!activeThreadRef || serverConfig === null) return;
    for (const surface of rightPanelState.surfaces) {
      if (
        (surface.kind === "agents" && clientSettingsHydrated && !nativeSubagentDisplay) ||
        (surface.kind === "knowledge-graph" && !projectKnowledgeSupported) ||
        (surface.kind === "vault" && !vaultSurfaceAvailable)
      )
        useRightPanelStore.getState().closeSurface(activeThreadRef, surface.id);
    }
  }, [
    activeThreadRef,
    serverConfig,
    rightPanelState.surfaces,
    clientSettingsHydrated,
    nativeSubagentDisplay,
    projectKnowledgeSupported,
    vaultSurfaceAvailable,
  ]);
  const messageRepliesEnabled =
    isServerThread &&
    canOperateThread &&
    clientSettingsHydrated &&
    resolveBetterT3FeatureFlag(settings.betterT3Device, "chat.messageReplies") &&
    serverConfig?.environment.capabilities.messageReplies === true;
  const replyPresentation = useClientSettings((settings) => settings.replyPresentation);
  const replyTopicParentId =
    isServerThread &&
    activeThread?.messageReply === undefined &&
    serverConfig?.environment.capabilities.messageReplies === true
      ? (routeThreadDetailRef?.threadId ?? null)
      : null;
  const replyTopicThreads = useAtomValue(
    environmentThreadShells.replyTopicsAtom(
      replyTopicParentId === null ? null : scopeThreadRef(environmentId, replyTopicParentId),
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads saved reply shells omitted from the live shell while their parent is visible
  useEffect(() => {
    if (replyTopicParentId === null) return;
    return threadFamilies.mountReplyTopics(
      appAtomRegistry,
      scopeThreadRef(environmentId, replyTopicParentId),
    );
  }, [environmentId, replyTopicParentId]);
  const inlineReplyRef =
    replyTopicParentId !== null &&
    replyPresentation === "inline" &&
    serverConfig?.environment.capabilities.inlineMessageReplies === true
      ? routeThreadDetailRef
      : null;
  const jumpToParentReplySource = useStableCallback(
    (source: Pick<MessageReplyReference, "messageId" | "replyTopicId">) => {
      const parentId = activeThread?.messageReply?.sourceThreadId;
      if (parentId === undefined) return false;
      const parentRef = scopeThreadRef(environmentId, parentId);
      if (embedded) useRightPanelStore.getState().close(parentRef);
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(parentRef),
        resetScroll: false,
        state: {
          replySourceJump: {
            ref: parentRef,
            source: {
              messageId: source.messageId,
              ...(source.replyTopicId === undefined ? {} : { replyTopicId: source.replyTopicId }),
            },
            key: randomUUID(),
          },
        },
      });
      return true;
    },
  );
  const messageReplies = useMessageReplies({
    messageReply: activeThread?.messageReply,
    threadRef: routeThreadRef,
    composerRef,
    enabled: messageRepliesEnabled,
    replyPresentation,
    blocked: activeEnvironmentUnavailable || isRevertingCheckpoint,
    runtimeMode,
    onSent: (presentation) => {
      if (presentation === "inline" && activeThread?.messageReply === undefined) scrollToEnd();
      scheduleComposerFocusStable();
    },
  });
  const sendBlockedReason = readOnlyDeepPlanReview
    ? translate("chat.deepPlan.reviewReadOnly")
    : harnessSendDisabledReason;
  const agentUiChatHost = {
    environmentId,
    threadId,
    send: isServerThread && activeThreadId !== null ? sendAppMessageStable : undefined,
    disabledReason:
      sendBlockedReason ??
      (isServerThread && activeThreadId !== null
        ? null
        : gt`Send a first message to start this thread.`),
  };
  const canSteerActiveRun =
    canSteer &&
    !isCompacting &&
    canSteerComposerMode(
      serverProjection && resolveActiveThreadRun(serverProjection),
      composerMode,
    );
  return {
    retryAction,
    forkControl,
    deepPlanChat,
    nativeSubagentDisplay,
    projectKnowledgeAvailable,
    vaultSurfaceAvailable,
    messageRepliesEnabled,
    replyTopicThreads,
    inlineReplyRef,
    jumpToParentReplySource,
    messageReplies,
    sendBlockedReason,
    agentUiChatHost,
    canSteerActiveRun,
  };
}
