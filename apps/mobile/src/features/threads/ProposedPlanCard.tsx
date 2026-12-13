import { useMessages } from "gt-react-native";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { useEnvironmentScope } from "../../state/session";
import { useSelectedThreadProjection } from "../../state/use-thread-detail";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  buildDeepPlanApproveCommand,
  isDeepPlanLegacyRun,
  getDeepPlanProposalBlockReason,
  resolveDeepPlanningAvailability,
  selectDurableDeepPlan,
  formatDeepPlanForDisplay,
} from "@t3tools/client-runtime/deep-planning";
import {
  buildPlanImplementationPrompt,
  resolvePlanImplementationSuggestion,
  type PlanImplementationStrategy,
} from "@t3tools/client-runtime/plan-implementation";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  deriveDeepPlanImplementationThreadId,
  MessageId,
  PlanId,
  ThreadId,
  type OrchestrationV2TurnItem,
  type StoredDeepPlanRun,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useEnvironmentServerConfig, useThreadShell, useThreadShells } from "../../state/entities";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import {
  updateComposerDraftSettings,
  setComposerDraftText,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { makeQueuedMessageMetadata } from "../../lib/commandMetadata";
import { uuidv4 } from "../../lib/uuid";
import { useMobilePlanParallelismReview } from "./use-plan-parallelism-review";
import { mobilePreferencesAtom } from "../../state/preferences";
import { AsyncResult } from "effect/reactivity";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { orchestrationEnvironment } from "../../state/orchestration";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { CopyTextButton } from "./CopyTextButton";
import { ThreadForkButton } from "./ThreadForkButton";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useThreadForkAction } from "./use-thread-fork-action";
import { useMobileInterfaceTranslator } from "../../localization/useMobileInterfaceTranslator";
import { DeepPlanChecklist } from "./DeepPlanChecklist";
import { sharePlanMarkdown } from "./share-plan-markdown";
import { buildCollapsedProposedPlanPreviewMarkdown } from "@t3tools/client-runtime/proposed-plan";
import { stashComposerDraft } from "../../state/composer-library";

export function ProposedPlanCard(props: {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string | null | undefined;
  readonly markdown: string;
  readonly plan: Pick<
    Extract<OrchestrationV2TurnItem, { readonly type: "proposed_plan" }>,
    "threadId" | "planId" | "updatedAt" | "deepPlan"
  >;
  readonly deepPlan?: StoredDeepPlanRun | null;
  readonly onActionComplete?: () => void;
  readonly renderMarkdown: (text: string) => ReactNode;
}) {
  const m = useMessages();
  const translator = useMobileInterfaceTranslator();
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const config = useEnvironmentServerConfig(props.environmentId);
  const thread = useThreadShell(scopeThreadRef(props.environmentId, props.plan.threadId));
  const draftSettings = useComposerDraftSettings(
    thread ? scopedThreadKey(props.environmentId, thread.id) : null,
  );
  const implementationModel = draftSettings.modelSelection ?? thread?.modelSelection;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const projection = useSelectedThreadProjection();
  const threadShells = useThreadShells();
  const durableRun = props.deepPlan ?? selectDurableDeepPlan(thread, threadShells);
  const deepPlanReference =
    props.plan.deepPlan ??
    projection?.projection.plans.find((plan) => plan.id === props.plan.planId)?.deepPlan;
  const durableRunId = durableRun?.id;
  const referencedRunId = deepPlanReference?.runId;
  const referencedPlanVersion = deepPlanReference?.planVersion;
  const matchingRun = durableRunId === referencedRunId ? durableRun : null;
  const legacyPlan = isDeepPlanLegacyRun(matchingRun);
  const deepPlanRun = matchingRun && !legacyPlan ? matchingRun : null;
  const deepPlan = deepPlanRun?.plan;
  const deepPlanVersion = deepPlan?.version;
  const fullMarkdown =
    deepPlan && deepPlanVersion === referencedPlanVersion
      ? formatDeepPlanForDisplay({ plan: deepPlan }, translator)
      : props.markdown;
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const forkAction = useThreadForkAction({
    environmentId: props.environmentId,
    threadId: props.plan.threadId,
  });
  const canRefine =
    thread !== null &&
    canOperate &&
    !threadRuntimeIsActive(thread.runtime) &&
    (!deepPlanReference ||
      (deepPlanVersion === deepPlanReference.planVersion &&
        (deepPlanRun?.phase === "planning" ||
          deepPlanRun?.phase === "awaitingApproval" ||
          deepPlanRun?.phase === "paused")));
  const dispatchDeepPlanCommand = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const canDispatchDeepPlan = useAtomValue(
    orchestrationEnvironment.v2.dispatchCommand.permissionAtom(props.environmentId),
  );
  const available =
    canRefine &&
    (!deepPlanReference || canDispatchDeepPlan) &&
    getDeepPlanProposalBlockReason({ deepPlan: deepPlanReference }, durableRun, translator) ===
      null;
  const parallelEnabled =
    AsyncResult.isSuccess(preferences) &&
    preferences.value.experimentalParallelPlanImplementation === true;
  const implementationProvider =
    config?.providers.find((provider) => provider.instanceId === implementationModel?.instanceId) ??
    null;
  const review = useMobilePlanParallelismReview({
    enabled: !deepPlanReference && parallelEnabled,
    environmentId: props.environmentId,
    threadId: props.plan.threadId,
    plan: {
      id: PlanId.make(props.plan.planId),
      updatedAt: DateTime.formatIso(props.plan.updatedAt),
      planMarkdown: fullMarkdown,
      implementedAt: null,
      ...(deepPlanReference ? { deepPlan: deepPlanReference } : {}),
    },
    implementationProvider,
    reviewerSelection: config?.settings.parallelPlanReviewModelSelection ?? null,
    providers: config?.providers ?? [],
  });
  const suggestion = resolvePlanImplementationSuggestion({
    featureEnabled: parallelEnabled,
    planMarkdown: fullMarkdown,
    provider: implementationProvider,
    reviewedSubagentCount: review.reviewedSubagentCount,
    ...(deepPlanRun?.plan ? { deepPlanSteps: deepPlanRun.plan.steps } : {}),
  });
  const suggestedParallelism = suggestion?.strategy.count ?? 0;
  const [laneChoice, setLaneChoice] = useState<{
    readonly runId: string;
    readonly planVersion: number;
    readonly count: number;
  } | null>(null);
  const laneCount =
    laneChoice &&
    laneChoice.runId === referencedRunId &&
    laneChoice.planVersion === referencedPlanVersion
      ? laneChoice.count
      : (suggestion?.strategy.count ?? 1);
  const [implementing, setImplementing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const collapsible = props.markdown.length > 2_400 || props.markdown.split("\n").length > 40;
  const implementationPending = useRef(false);
  const implement = async (
    newThread: boolean,
    strategy: PlanImplementationStrategy = { kind: "standard" },
  ) => {
    if (
      !available ||
      !thread ||
      !config ||
      implementationPending.current ||
      review.status === "reviewing"
    )
      return;
    implementationPending.current = true;
    setImplementing(true);
    await Promise.resolve()
      .then(async () => {
        const metadata = makeQueuedMessageMetadata();
        if (deepPlanReference) {
          if (!deepPlanRun || deepPlanVersion === undefined) return;
          const command = buildDeepPlanApproveCommand({
            run: deepPlanRun,
            implementation: implementationModel ?? thread.modelSelection,
            implementationThread: newThread ? "new" : "current",
            parallelism: laneCount,
            commandId: CommandId.make(metadata.commandId),
            operationId: uuidv4(),
            createdAt: metadata.createdAt,
          });
          const result = await dispatchDeepPlanCommand({
            environmentId: props.environmentId,
            input: command,
          });
          if (result._tag === "Failure") {
            if (isAtomCommandInterrupted(result)) return;
            throw squashAtomCommandFailure(result);
          }
          updateComposerDraftSettings(scopedThreadKey(props.environmentId, thread.id), {
            composerMode: "default",
            interactionMode: "default",
          });
          props.onActionComplete?.();
          if (newThread) {
            openLinkedThread({
              environmentId: props.environmentId,
              threadId: deriveDeepPlanImplementationThreadId(deepPlanRun.id, deepPlanVersion),
            });
          }
          return;
        }
        const targetThreadId = newThread ? ThreadId.make(uuidv4()) : thread.id;
        const text = buildPlanImplementationPrompt(props.markdown, {
          strategy,
          provider: implementationProvider ?? undefined,
        });
        await enqueueThreadOutboxMessage({
          environmentId: props.environmentId,
          threadId: targetThreadId,
          commandId: CommandId.make(metadata.commandId),
          messageId: MessageId.make(metadata.messageId),
          text,
          attachments: [],
          createdAt: metadata.createdAt,
          modelSelection: implementationModel ?? thread.modelSelection,
          runtimeMode: draftSettings.runtimeMode ?? thread.runtimeMode,
          interactionMode: "default",
          composerMode: "default",
          sourceProposedPlan: {
            threadId: props.plan.threadId,
            planId: PlanId.make(props.plan.planId),
          },
          ...(newThread
            ? {
                creation: {
                  projectId: thread.projectId,
                  projectCwd: props.workspaceRoot ?? undefined,
                  workspaceMode: "local",
                  branch: thread.branch,
                  worktreePath: thread.worktreePath,
                },
              }
            : {}),
        });
        props.onActionComplete?.();
        if (newThread)
          navigation.dispatch(
            StackActions.push("Thread", {
              environmentId: String(props.environmentId),
              threadId: String(targetThreadId),
            }),
          );
      })
      .catch((error: unknown) => {
        Dialog.alert(
          translator.message("mobile.ui.couldNotImplementPlan"),
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        implementationPending.current = false;
        setImplementing(false);
      });
  };
  const refine = () => {
    if (!thread) return;
    const key = scopedThreadKey(props.environmentId, thread.id);
    stashComposerDraft(key, props.environmentId);
    updateComposerDraftSettings(key, {
      composerMode: deepPlanReference ? "deep-plan" : "plan",
      interactionMode: "plan",
    });
    setComposerDraftText(key, "Revise this plan: ");
    props.onActionComplete?.();
    if (projection?.projection.thread.id !== thread.id)
      navigation.dispatch(
        StackActions.push("Thread", {
          environmentId: String(props.environmentId),
          threadId: String(thread.id),
        }),
      );
  };
  const canWrite = useAtomValue(projectEnvironment.writeFile.permissionAtom(props.environmentId));
  const writeFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [lastPath, setLastPath] = useState("plan.md");
  const contents = `${fullMarkdown.trimEnd()}\n`;

  const save = async (path: string) => {
    const relativePath = path.trim();
    if (!canWrite || !props.workspaceRoot || inFlight.current) return;
    if (!relativePath) {
      Dialog.alert(translator.message("chat.plan.enterWorkspacePath"));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setLastPath(relativePath);
    const result = await writeFile({
      environmentId: props.environmentId,
      input: { cwd: props.workspaceRoot, relativePath, contents },
    }).finally(() => {
      inFlight.current = false;
      setSaving(false);
    });
    if (result._tag === "Success") {
      Dialog.alert(translator.message("chat.plan.saved"), result.value.relativePath);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        translator.message("chat.plan.saveFailed"),
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <Text accessibilityRole="header" className="flex-1 font-t3-bold text-base text-foreground">
          {proposedPlanTitle(props.markdown) ?? translator.message("mobile.subagent.proposedPlan")}
        </Text>
        <CopyTextButton
          accessibilityLabel={translator.message("mobile.ui.copyPlan")}
          text={contents}
        />
        {forkAction && !deepPlanReference ? (
          <ThreadForkButton
            boundary={{ kind: "proposed-plan", planId: PlanId.make(props.plan.planId) }}
            action={forkAction}
            buttonSize={28}
            iconSize={13}
          />
        ) : null}
      </View>
      {props.renderMarkdown(
        collapsible && !expanded
          ? buildCollapsedProposedPlanPreviewMarkdown(props.markdown, undefined, m)
          : stripDisplayedPlanMarkdown(props.markdown),
      )}
      {collapsible ? (
        <Button
          label={translator.message(
            expanded ? "mobile.composer.collapsePlan" : "mobile.composer.expandPlan",
          )}
          tone="text"
          onPress={() => setExpanded(!expanded)}
        />
      ) : null}
      {matchingRun ? (
        <DeepPlanChecklist
          embedded
          environmentId={props.environmentId}
          run={matchingRun}
          deepPlanSupported={
            resolveDeepPlanningAvailability({
              capabilities: config?.environment.capabilities,
              provider: implementationProvider,
            }).supported
          }
          threadId={props.plan.threadId}
          threadShells={threadShells.filter((shell) => shell.environmentId === props.environmentId)}
          onOpenThread={(threadId) => {
            props.onActionComplete?.();
            openLinkedThread({ environmentId: props.environmentId, threadId });
          }}
        />
      ) : null}
      {available && deepPlanRun && deepPlanVersion !== undefined && suggestion ? (
        <View className="flex-row flex-wrap gap-2">
          {[1, ...suggestion.supportedCounts].map((count) => (
            <Pressable
              key={count}
              accessibilityRole="radio"
              accessibilityState={{ checked: count === laneCount }}
              className={`min-h-11 justify-center rounded-full px-3 ${count === laneCount ? "bg-warning" : "bg-secondary"}`}
              disabled={implementing}
              onPress={() =>
                setLaneChoice({
                  runId: deepPlanRun.id,
                  planVersion: deepPlanVersion,
                  count,
                })
              }
            >
              <Text
                className={`text-xs font-t3-medium ${count === laneCount ? "text-warning-foreground" : "text-secondary-foreground"}`}
              >
                {translator.message("chat.deepPlan.laneCount", { count })}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {review.status === "reviewing" ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
          {translator.message("chat.composer.analyzingPlan")}
        </Text>
      ) : review.status === "fallback" ? (
        <Text className="text-xs text-foreground-muted">
          {translator.message("chat.composer.planReviewFallback")}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {!legacyPlan ? (
          <>
            <Button
              label={
                implementing
                  ? translator.message("mobile.ui.starting")
                  : deepPlanRun && laneCount > 1
                    ? translator.message("chat.deepPlan.implementWithLanes", { count: laneCount })
                    : translator.message("mobile.thread.implement")
              }
              disabled={!available || implementing || review.status === "reviewing"}
              onPress={() => void implement(false)}
            />
            <Button
              label={
                deepPlanRun && laneCount > 1
                  ? translator.message("chat.deepPlan.implementWithLanesNewThread", {
                      count: laneCount,
                    })
                  : translator.message("chat.composer.implementNewThread")
              }
              tone="secondary"
              disabled={!available || implementing || review.status === "reviewing"}
              onPress={() => void implement(true)}
            />
          </>
        ) : null}
        {!deepPlanReference && parallelEnabled && suggestedParallelism >= 2 ? (
          <Button
            label={translator.message("mobile.composer.useAgents", { count: suggestedParallelism })}
            tone="secondary"
            disabled={!available || implementing || review.status === "reviewing"}
            onPress={() =>
              void implement(false, { kind: "subagents", count: suggestedParallelism })
            }
          />
        ) : null}
        {!deepPlanReference && parallelEnabled && suggestedParallelism >= 2 ? (
          <Button
            label={translator.message("mobile.composer.parallelNewThread", {
              count: suggestedParallelism,
            })}
            tone="secondary"
            disabled={!available || implementing || review.status === "reviewing"}
            onPress={() => void implement(true, { kind: "subagents", count: suggestedParallelism })}
          />
        ) : null}
        <Button
          label={translator.message("mobile.composer.sharePlan")}
          tone="secondary"
          onPress={() =>
            void sharePlanMarkdown(contents).catch((error: unknown) =>
              Dialog.alert(
                translator.message("mobile.composer.shareFailed"),
                error instanceof Error ? error.message : String(error),
              ),
            )
          }
        />
        {!legacyPlan ? (
          <Button
            label={translator.message("chat.composer.refine")}
            tone="secondary"
            disabled={!canRefine || implementing}
            onPress={refine}
          />
        ) : null}

        <Button
          label={
            saving
              ? translator.message("mobile.ui.saving")
              : translator.message("chat.plan.saveWorkspace")
          }
          tone="secondary"
          disabled={!canWrite || !props.workspaceRoot || saving}
          onPress={() =>
            Dialog.prompt({
              title: translator.message("chat.plan.saveTitle"),
              // The write replaces an existing file, and the RPC has no create-only mode.
              message: translator.message("mobile.ui.enterAPathRelativeToTheThreads"),
              initialValue: lastPath,
              confirmText: translator.message("mobile.connection.save"),
              onConfirm: (path) => void save(path),
            })
          }
        />
      </View>
    </View>
  );
}
