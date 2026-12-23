import {
  buildDeepPlanStartCommand,
  isDeepPlanLegacyRun,
} from "@t3tools/client-runtime/deep-planning";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { CommandId, type DeepPlanSourceRef, type EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import { randomUUID } from "../../lib/utils";
import { readThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { type BetterT3TurnExtras, withBetterT3TurnFields } from "./composerSend";

interface TurnRequest {
  readonly environmentId: EnvironmentId;
  readonly input: StartThreadTurnInput & { readonly createdAt: string };
}

export interface BetterT3TurnStart extends BetterT3TurnExtras {
  /** The run the thread on screen shows, used until the server has the thread. */
  readonly shownDeepPlan: EnvironmentThreadShell["deepPlan"];
  readonly deepPlanSourceRefs: ReadonlyArray<DeepPlanSourceRef>;
  readonly deepPlanIncludeProjectChats: boolean | undefined;
}

/** Sends the composer's turn with the fork's fields, after starting a Deep Plan run if it needs one. */
export function useBetterT3ComposerSend() {
  const createDeepPlanThread = useOrchestrationCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const dispatchDeepPlan = useOrchestrationCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });

  const turnStarter =
    (
      startTurn: (request: TurnRequest) => Promise<AtomCommandResult<unknown, unknown>>,
      turn: BetterT3TurnStart,
    ) =>
    (request: TurnRequest): Promise<AtomCommandResult<unknown, unknown>> =>
      (async () => {
        const { environmentId } = request;
        const createdAt = request.input.createdAt;
        let input = withBetterT3TurnFields(request.input, turn);
        if (turn.composerMode === "deep-plan") {
          const serverThread = readThreadShell(scopeThreadRef(environmentId, input.threadId));
          const bootstrap = input.bootstrap;
          if (bootstrap?.createThread) {
            if (!serverThread) {
              const created = await createDeepPlanThread({
                environmentId,
                input: { threadId: input.threadId, ...bootstrap.createThread },
              });
              if (created._tag === "Failure") return created;
            }
            const { createThread, ...remaining } = bootstrap;
            const { bootstrap: _bootstrap, ...withoutBootstrap } = input;
            input = remaining.prepareWorktree
              ? {
                  ...withoutBootstrap,
                  bootstrap: {
                    ...remaining,
                    existingThread: {
                      projectId: createThread.projectId,
                      title: createThread.title,
                    },
                  },
                }
              : withoutBootstrap;
          }
          const run = serverThread?.deepPlan ?? turn.shownDeepPlan;
          if (
            !run ||
            isDeepPlanLegacyRun(run) ||
            run.phase === "completed" ||
            run.phase === "cancelled"
          ) {
            const started = await dispatchDeepPlan({
              environmentId,
              input: buildDeepPlanStartCommand({
                threadId: input.threadId,
                commandId: CommandId.make(randomUUID()),
                createdAt,
                chats: turn.deepPlanSourceRefs,
                includeProjectChats: turn.deepPlanIncludeProjectChats === true,
              }),
            });
            if (started._tag === "Failure") return started;
          }
        }
        return startTurn({ environmentId, input: { ...input, createdAt } });
      })().catch((cause: unknown) => AsyncResult.failure(Cause.fail(cause)));

  return { turnStarter };
}
