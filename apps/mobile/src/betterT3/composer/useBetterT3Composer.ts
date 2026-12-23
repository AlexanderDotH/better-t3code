import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { deriveLatestContextWindowSnapshot } from "@t3tools/client-runtime/context-window";
import {
  getProviderInteractionMode,
  isDeepPlanLegacyRun,
  resolveComposerMode,
  selectDurableDeepPlan,
} from "@t3tools/client-runtime/deep-planning";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { deriveRoutedModel } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  ComposerMode,
  EnvironmentId,
  MessageReplyReference,
  ServerConfig,
} from "@t3tools/contracts";
import { translateVoiceDictationResult } from "@t3tools/shared/voiceFileContext";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { composerModeAvailability } from "../../features/threads/composer-mode-availability";
import { threadAutoReasoningEffort } from "../../features/threads/thread-settings-summary";
import { useOpenLinkedThread } from "../../features/threads/useOpenLinkedThread";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { activeMobileHarnessSession } from "../../state/active-harness-session";
import { agentSettingsEnvironment } from "../../state/agent-settings";
import { appAtomRegistry } from "../../state/atom-registry";
import { useThreadShells } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  getComposerDraftSnapshot,
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { useThreadMessageReplies } from "../../state/use-thread-message-replies";
import { MOBILE_CLIENT_PREFERENCE_DEFAULTS } from "../preferences";

/** The composer props the fork reads. Spelled out here: importing them from the composer would be an import cycle. */
export interface BetterT3ComposerProps {
  readonly environmentId: EnvironmentId;
  readonly selectedThread: EnvironmentThreadShell;
  readonly isDraft: boolean | undefined;
  readonly connectionState: RemoteClientConnectionState;
  readonly serverConfig: ServerConfig | null;
  readonly projectCwd: string | null;
  readonly activeThreadBusy: boolean;
  readonly onOpenReplySource: ((reference: MessageReplyReference) => void) | undefined;
  readonly onReplySentInTimeline: (() => void) | undefined;
}

export interface BetterT3ComposerInput extends Pick<
  BetterT3ComposerProps,
  | "environmentId"
  | "selectedThread"
  | "isDraft"
  | "connectionState"
  | "serverConfig"
  | "onReplySentInTimeline"
> {
  readonly composerDraftKey: string;
  readonly navigation: { getState(): unknown; isFocused(): boolean };
}

/** Fork state of the thread composer: Deep Plan, replies, harness sync, drafts and the tool drawer. */
export function useBetterT3Composer(props: BetterT3ComposerInput) {
  const { composerDraftKey, navigation } = props;
  const draft = useComposerDraft(composerDraftKey);
  const translator = useMobileInterfaceTranslator();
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
  const [toolsFor, setToolsFor] = useState<string | null>(null);

  return {
    translator,
    draft,
    composerDraftKey,
    projection,
    contextSnapshot,
    deepPlan,
    currentDeepPlan,
    deepPlanThreadShells,
    dispatchDeepPlanCommand,
    canDispatchDeepPlan,
    openLinkedThread,
    activeHarness,
    canRefreshHarness,
    refreshingHarness,
    refreshHarnessStatus,
    preferencesResult,
    contextMeterEnabled,
    sourceFocused,
    replies,
    composerMode,
    setComposerMode,
    savePreferences,
    fetchToggleOffered,
    fetchEnabled,
    draftLibraryOpen,
    setDraftLibraryOpen,
    canImprovePrompt,
    improvingPrompt,
    improveDraft,
    toolsFor,
    setToolsFor,
    /** Locks sending while fork work owns the draft. */
    locksSubmission: improvingPrompt || replies.sending || activeHarness !== null,
  };
}

export type BetterT3Composer = ReturnType<typeof useBetterT3Composer>;

type SelectedProvider = Parameters<typeof composerModeAvailability>[0]["provider"];

/** Values the upstream composer reads once the selected provider and model are known. */
export function betterT3ComposerModel(
  composer: BetterT3Composer,
  input: Pick<BetterT3ComposerProps, "serverConfig" | "connectionState" | "selectedThread"> & {
    readonly provider: SelectedProvider;
  },
) {
  const { draft, projection, preferencesResult } = composer;
  const currentModelSelection = input.selectedThread.modelSelection;
  const routedModel = projection ? deriveRoutedModel(projection) : null;
  const unavailableModes = composerModeAvailability(
    {
      provider: input.provider,
      capabilities: input.serverConfig?.environment.capabilities,
      connected: input.connectionState === "connected",
      planningEnabled:
        AsyncResult.isSuccess(preferencesResult) &&
        preferencesResult.value.planModeEnabled === true,
      multipleModels: draft.additionalModelSelections?.some(
        (selection) =>
          selection.instanceId !== currentModelSelection.instanceId ||
          selection.model !== currentModelSelection.model,
      ),
    },
    composer.translator,
  );
  return {
    unavailableModes,
    commandMenu: {
      onSelectDeepPlan:
        draft.messageReply || unavailableModes["deep-plan"]
          ? undefined
          : () => composer.setComposerMode("deep-plan"),
      showSkillsInSlashMenu:
        (AsyncResult.isSuccess(preferencesResult)
          ? preferencesResult.value.showSkillsInSlashMenu
          : undefined) ?? MOBILE_CLIENT_PREFERENCE_DEFAULTS.showSkillsInSlashMenu,
    },
    modelControl: {
      routedModel:
        routedModel !== null &&
        routedModel.instanceId === currentModelSelection.instanceId &&
        routedModel.model === currentModelSelection.model
          ? routedModel.routedModel
          : undefined,
      autoReasoningEffort: threadAutoReasoningEffort(
        currentModelSelection,
        projection?.runs.at(-1),
      ),
    },
  };
}

export type BetterT3ComposerModel = ReturnType<typeof betterT3ComposerModel>;
