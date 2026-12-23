import {
  type GitWorkbenchOperationEvent,
  type GitWorkbenchServiceError,
  PreviewPickElementError,
  type TerminalEvent,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as GitWorkbenchService from "../git-workbench/GitWorkbenchService.ts";
import * as PreviewAutomationBroker from "../mcp/PreviewAutomationBroker.ts";
import * as PreviewManager from "../preview/Manager.ts";
import type * as ServerBrowser from "../preview/ServerBrowser.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import { authorizePreviewDocumentUrl } from "./previewDocumentAccess.ts";
import { pickWsRpcGroup } from "./wsRpcGroup.ts";
import { BETTER_T3_WORKSPACE_WS_RPC_TAGS } from "./wsTags.ts";

const WorkspaceWsRpcGroup = pickWsRpcGroup(BETTER_T3_WORKSPACE_WS_RPC_TAGS);

export const layerWorkspaceWsRpc = (options: {
  readonly currentSession: EnvironmentAuth.AuthenticatedSession;
  readonly serverBrowser: ServerBrowser.ServerBrowser["Service"];
}) =>
  WorkspaceWsRpcGroup.toLayer(
    Effect.gen(function* () {
      const { serverBrowser } = options;
      const currentSessionId = options.currentSession.sessionId;
      const pullRequests = yield* PullRequestService.PullRequestService;
      const gitWorkbench = yield* GitWorkbenchService.GitWorkbenchService;
      const random = yield* SecureRandom.SecureRandom;
      const terminalManager = yield* TerminalManager.TerminalManager;
      const previewManager = yield* PreviewManager.PreviewManager;
      const previewAutomationBroker = yield* PreviewAutomationBroker.PreviewAutomationBroker;

      return WorkspaceWsRpcGroup.of({
        [WS_METHODS.pullRequestsCheckLog]: (input) => pullRequests.checkLog(input),
        [WS_METHODS.gitSubscribeWorkbench]: (input) => gitWorkbench.subscribe(input),
        [WS_METHODS.gitRefreshWorkbench]: (input) => gitWorkbench.snapshot(input),
        [WS_METHODS.gitGetRepositoryInsights]: (input) => gitWorkbench.insights(input),
        [WS_METHODS.gitListHistory]: (input) => gitWorkbench.history(input),
        [WS_METHODS.gitGetCommitDetail]: (input) => gitWorkbench.commitDetail(input),
        [WS_METHODS.gitGetCommitFileDiff]: (input) => gitWorkbench.commitFileDiff(input),
        [WS_METHODS.gitGetChangesDiff]: (input) => gitWorkbench.changesDiff(input),
        [WS_METHODS.gitGetInteractiveRebasePlan]: (input) =>
          gitWorkbench.interactiveRebasePlan(input),
        [WS_METHODS.gitApplyChangeSelection]: (input) => gitWorkbench.applySelection(input),
        [WS_METHODS.gitRunWorkbenchOperation]: (input) =>
          Stream.callback<GitWorkbenchOperationEvent, GitWorkbenchServiceError>((queue) =>
            Effect.gen(function* () {
              const operationId = yield* random.uuidV4();
              yield* Queue.offer(queue, {
                _tag: "started" as const,
                operationId,
                actionKind: input.action.kind,
              });
              yield* Queue.offer(queue, {
                _tag: "progress" as const,
                operationId,
                phase: "running",
                label: "Running Git operation…",
              });
              yield* gitWorkbench.runOperation(input).pipe(
                Effect.matchCauseEffect({
                  onFailure: (cause) =>
                    Queue.offer(queue, {
                      _tag: "failed" as const,
                      operationId,
                      message: Cause.pretty(cause).slice(0, 4_096),
                    }).pipe(Effect.andThen(Queue.failCause(queue, cause))),
                  onSuccess: (result) =>
                    Queue.offer(queue, {
                      _tag: "completed" as const,
                      operationId,
                      result,
                    }).pipe(Effect.andThen(Queue.end(queue).pipe(Effect.asVoid))),
                }),
              );
            }).pipe(Effect.orDie),
          ),
        [WS_METHODS.gitListUndoSnapshots]: (input) => gitWorkbench.listUndo(input),
        [WS_METHODS.gitCreateUndoSnapshot]: (input) => gitWorkbench.createUndo(input),
        [WS_METHODS.gitRestoreUndoSnapshot]: (input) => gitWorkbench.restoreUndo(input),
        [WS_METHODS.gitUpsertQueuedWorkflow]: (input) => gitWorkbench.upsertQueue(input),
        [WS_METHODS.gitCancelQueuedWorkflow]: (input) => gitWorkbench.cancelQueue(input),
        [WS_METHODS.terminalRestart]: (input) => terminalManager.restart(input),
        [WS_METHODS.subscribeTerminalEvents]: (_input) =>
          Stream.callback<TerminalEvent>((queue) =>
            Effect.acquireRelease(
              terminalManager.subscribe((event) => Queue.offer(queue, event)),
              (unsubscribe) => Effect.sync(unsubscribe),
            ),
          ),
        [WS_METHODS.previewNavigate]: (input) =>
          previewManager.assertDocumentAccess(input, currentSessionId).pipe(
            Effect.flatMap((document) =>
              document ? authorizePreviewDocumentUrl(input) : Effect.void,
            ),
            Effect.andThen(previewManager.navigate(input)),
          ),
        [WS_METHODS.previewRefresh]: (input) =>
          previewManager
            .assertDocumentAccess(input, currentSessionId)
            .pipe(Effect.andThen(previewManager.refresh(input))),
        [WS_METHODS.previewAutomationConnect]: (input) =>
          Stream.unwrap(previewAutomationBroker.connect(input)),
        [WS_METHODS.previewAutomationRespond]: (input) => previewAutomationBroker.respond(input),
        [WS_METHODS.previewAutomationFocusHost]: (input) =>
          previewAutomationBroker.focusHost(input),
        [WS_METHODS.previewPickElementAt]: (input) =>
          previewManager.assertDocumentAccess(input, currentSessionId).pipe(
            Effect.mapError(
              (cause) =>
                new PreviewPickElementError({
                  threadId: input.threadId,
                  tabId: input.tabId,
                  cause,
                }),
            ),
            Effect.andThen(serverBrowser.pickElementAt(input)),
          ),
      });
    }),
  );
