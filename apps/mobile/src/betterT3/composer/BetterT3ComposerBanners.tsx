import {
  formatDeepPlanForDisplay,
  resolveDeepPlanningAvailability,
} from "@t3tools/client-runtime/deep-planning";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { CommandId } from "@t3tools/contracts";
import { proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ComposerDraftLibrary } from "../../features/threads/ComposerDraftLibrary";
import { ComposerPlanBanner } from "../../features/threads/ComposerPlanBanner";
import { DeepPlanChecklist, type DeepPlanControl } from "../../features/threads/DeepPlanChecklist";
import { DeepPlanReviewCard } from "../../features/threads/DeepPlanReviewCard";
import { DeepPlanSources } from "../../features/threads/DeepPlanSources";
import { MessageReplyPreview } from "../../features/threads/MessageReplyPreview";
import { ThreadDetailSheet } from "../../features/threads/ThreadDetailSheet";
import { ThreadReplyTopicStatus } from "../../features/threads/ThreadReplyTopicStatus";
import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { updateComposerDraftSettings } from "../../state/use-composer-drafts";
import type {
  BetterT3Composer,
  BetterT3ComposerModel,
  BetterT3ComposerProps,
} from "./useBetterT3Composer";

type DeepPlanningInput = Parameters<typeof resolveDeepPlanningAvailability>[0];
type ProviderOptionInput = Parameters<typeof resolveProviderOptionDescriptors>[0];

/** Everything the fork shows above the composer surface. */
export function BetterT3ComposerBanners(
  props: Pick<
    BetterT3ComposerProps,
    | "environmentId"
    | "selectedThread"
    | "isDraft"
    | "connectionState"
    | "serverConfig"
    | "projectCwd"
    | "activeThreadBusy"
    | "onOpenReplySource"
  > & {
    readonly composer: BetterT3Composer;
    readonly model: BetterT3ComposerModel;
    readonly editingQueuedRun: boolean;
    readonly disabled: boolean;
    readonly provider: DeepPlanningInput["provider"];
    readonly modelCapabilities: ProviderOptionInput["capabilities"];
  },
) {
  const { composer } = props;
  const {
    translator,
    draft,
    composerDraftKey,
    projection,
    deepPlan,
    currentDeepPlan,
    composerMode,
    activeHarness,
    canDispatchDeepPlan,
    dispatchDeepPlanCommand,
    openLinkedThread,
  } = composer;
  const currentModelSelection = props.selectedThread.modelSelection;
  const [reviewRunId, setReviewRunId] = useState<string | null>(null);
  const closeDeepPlanReview = useCallback(() => setReviewRunId(null), [setReviewRunId]);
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

  return (
    <>
      {activeHarness ? (
        <View className="mb-2 gap-1 px-2">
          <Text className="text-sm text-foreground-muted">
            {translator.message("chat.harness.activeElsewhere", {
              provider: activeHarness.providerLabel,
            })}
          </Text>
          <Button
            label={translator.message(
              composer.refreshingHarness ? "chat.harness.checking" : "chat.harness.checkAgain",
            )}
            tone="text"
            disabled={
              composer.refreshingHarness ||
              !composer.canRefreshHarness ||
              props.connectionState !== "connected"
            }
            onPress={() => void composer.refreshHarnessStatus()}
          />
        </View>
      ) : null}
      {!props.isDraft ? (
        <ThreadReplyTopicStatus
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
        />
      ) : null}
      {composer.draftLibraryOpen && !props.editingQueuedRun && !draft.messageReply ? (
        <ComposerDraftLibrary
          draftKey={composerDraftKey}
          environmentId={props.environmentId}
          disabled={props.disabled}
          messages={projection?.messages ?? []}
          onClose={() => composer.setDraftLibraryOpen(false)}
        />
      ) : null}
      {deepPlan ? (
        <DeepPlanChecklist
          run={deepPlan}
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          threadShells={composer.deepPlanThreadShells}
          controlsDisabled={!canDispatchDeepPlan || props.connectionState !== "connected"}
          deepPlanSupported={
            resolveDeepPlanningAvailability({
              capabilities: props.serverConfig?.environment.capabilities,
              provider: props.provider,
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
            capabilities: props.modelCapabilities,
            selections: currentModelSelection.options,
          })}
          autoReasoningEffort={props.model.modelControl.autoReasoningEffort}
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
          onCancel={composer.replies.cancelReply}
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
          disabled={props.disabled}
          onChange={(deepPlanSourceRefs, include) =>
            updateComposerDraftSettings(composerDraftKey, {
              deepPlanSourceRefs,
              deepPlanIncludeProjectChats: include ? true : undefined,
            })
          }
        />
      ) : null}
    </>
  );
}
