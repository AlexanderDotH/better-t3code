import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  GitRunStackedActionInput,
  ScopedThreadRef,
  VcsStatusResult,
} from "@t3tools/contracts";
import { msg, useGT } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { useOpenLink } from "../../browser/useOpenLink";
import { requestGitWorkbenchEntry } from "../../components/git-workbench/gitWorkbenchEntryBus";
import {
  subscribeGitActionsControl,
  type GitCommitOutcome,
} from "../../components/gitActionsControlBus";
import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { gitWorkbenchEnvironment } from "../../state/gitWorkbench";
import { useAtomCommand } from "../../state/use-atom-command";
import { m } from "../messages";

/** Opens the Workbench on its commit form. False when no Workbench takes the request. */
export function openBetterT3WorkbenchCommit(scope: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly canWrite: boolean;
}): boolean {
  return (
    scope.environmentId !== null &&
    scope.cwd !== null &&
    scope.canWrite &&
    requestGitWorkbenchEntry({
      environmentId: scope.environmentId,
      cwd: scope.cwd,
      focusCommit: true,
    })
  );
}

/**
 * Lets the Git Workbench drive this checkout's Git actions control: commit what it selected, pull,
 * push, run the quick action and open the pull request, all through the control's own runner.
 */
export function useBetterT3GitWorkbenchRequests(input: {
  /** Only the active Workbench checkout listens for requests. */
  readonly accept: boolean;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly gitCwd: string | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly canWriteSourceControl: boolean;
  readonly workbenchAvailable: boolean;
  readonly isGitActionRunning: boolean;
  readonly gitStatus: Pick<VcsStatusResult, "refName" | "pr"> | null | undefined;
  readonly threadToastData: { readonly threadRef: ScopedThreadRef } | undefined;
  readonly runGitAction: (action: {
    readonly action: "commit" | "push" | "create_pr";
    readonly commitSelection?: NonNullable<GitRunStackedActionInput["commitSelection"]>;
    readonly commitMessage?: string;
    readonly featureBranch?: boolean;
    readonly expectedBranch?: string;
    readonly onOutcome?: (outcome: GitCommitOutcome) => void;
  }) => Promise<boolean>;
  readonly runPull: () => void;
  readonly runQuickAction: () => void;
  readonly openCommitDialog: () => void;
}) {
  const gt = useGT();
  const { accept, activeEnvironmentId, gitCwd, activeThreadRef, threadToastData } = input;
  const openLink = useOpenLink(activeThreadRef);
  const openChangeRequest = useOpenChangeRequestLink(activeThreadRef ?? undefined);
  const refreshWorkbench = useAtomCommand(gitWorkbenchEnvironment.refresh, {
    reportFailure: false,
  });
  const workbenchCommitInFlight = useRef(false);
  const requestScope = JSON.stringify([activeEnvironmentId, gitCwd, activeThreadRef?.threadId]);
  const activeRequestScope = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pending workbench requests belong to this committed checkout and thread
  useLayoutEffect(() => {
    activeRequestScope.current = requestScope;
    return () => {
      activeRequestScope.current = null;
    };
  }, [requestScope]);
  const handleWorkbenchAction = useEffectEvent(
    (request: Parameters<Parameters<typeof subscribeGitActionsControl>[0]>[0]) => {
      if (request.environmentId !== activeEnvironmentId || request.cwd !== gitCwd) return;
      if (request.intent === "execute-commit") {
        if (!request.claim()) return;
        if (!input.canWriteSourceControl || !input.workbenchAvailable) {
          request.complete({ status: "blocked", reason: "unavailable" });
          return;
        }
        if (input.isGitActionRunning || workbenchCommitInFlight.current) {
          request.complete({ status: "blocked", reason: "busy" });
          return;
        }
        workbenchCommitInFlight.current = true;
        void (async (): Promise<GitCommitOutcome> => {
          const refreshed = await refreshWorkbench({
            environmentId: request.environmentId,
            input: { cwd: request.cwd },
          });
          if (activeRequestScope.current !== requestScope) return { status: "cancelled" };
          if (refreshed._tag === "Failure") {
            if (isAtomCommandInterrupted(refreshed)) return { status: "cancelled" };
            const error = squashAtomCommandFailure(refreshed);
            return {
              status: "failure",
              message: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
            };
          }
          const snapshot = refreshed.value;
          if (!snapshot.isRepository || snapshot.truncated)
            return { status: "blocked", reason: "unavailable" };
          if (snapshot.stateToken !== request.expectedStateToken)
            return { status: "blocked", reason: "changed" };
          if (snapshot.operation.kind !== "none" || snapshot.totals.conflicted > 0) {
            return { status: "blocked", reason: "operation" };
          }
          if (request.commitSelection.mode === "staged" && snapshot.totals.staged === 0) {
            return { status: "blocked", reason: "empty" };
          }
          // The runner reports every exit but a cancelled one.
          const reported: { outcome: GitCommitOutcome } = { outcome: { status: "cancelled" } };
          await input.runGitAction({
            action: "commit",
            commitSelection: request.commitSelection,
            ...(request.commitMessage === undefined
              ? {}
              : { commitMessage: request.commitMessage }),
            ...(request.featureBranch === undefined
              ? {}
              : { featureBranch: request.featureBranch }),
            ...(input.gitStatus?.refName ? { expectedBranch: input.gitStatus.refName } : {}),
            onOutcome: (outcome) => {
              reported.outcome = outcome;
            },
          });
          return reported.outcome;
        })()
          .catch((error: unknown): GitCommitOutcome => ({
            status: "failure",
            message: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
          }))
          .then((outcome) => {
            workbenchCommitInFlight.current = false;
            request.complete(outcome);
          });
        return;
      }
      if (request.intent === "open-pull-request") {
        const pr = input.gitStatus?.pr;
        if (!pr || pr.state !== "open") {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`No open pull request on this branch.`,
              ...(threadToastData ? { data: threadToastData } : {}),
            }),
          );
          return;
        }
        const opened = openChangeRequest(
          { metaKey: false, ctrlKey: false, preventDefault() {}, stopPropagation() {} },
          pr.url,
          activeThreadRef ?? undefined,
        );
        if (!opened)
          void openLink(pr.url).catch((error: unknown) => {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: m(msg("Unable to open pull request link")),
                description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
                ...(threadToastData ? { data: threadToastData } : {}),
              }),
            );
          });
        return;
      }
      if (!input.canWriteSourceControl || input.isGitActionRunning) return;
      if (request.intent === "pull") input.runPull();
      else if (request.intent === "quick") input.runQuickAction();
      else if (request.intent === "commit-staged" || request.intent === "stage-all-and-commit") {
        input.openCommitDialog();
      } else {
        void input.runGitAction({ action: request.intent === "push" ? "push" : "create_pr" });
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the active Workbench checkout listens for requests
  useEffect(
    () => (accept ? subscribeGitActionsControl(handleWorkbenchAction) : undefined),
    [accept],
  );
}
