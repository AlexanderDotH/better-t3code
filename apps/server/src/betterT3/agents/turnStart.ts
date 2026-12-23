import {
  isCompactionCommandMessage,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2ThreadProjection,
  parseGoalCommand,
  type RunId,
  withMessageSenderNote,
} from "@t3tools/contracts";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import { isAutoReasoningEnabled } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { isSlashCommandMessage } from "../../orchestration-v2/ContextHandoffDelivery.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import { assertReplySourceAvailable } from "../../orchestration-v2/ReplyThreadScope.ts";
import { isProviderCommand } from "../../orchestration-v2/runOutput.ts";
import * as TurnPromptContext from "../../orchestration-v2/TurnPromptContext.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import type { BetterT3RuntimePolicy } from "./adapterTypes.ts";

type TurnProjection = Pick<OrchestrationV2ThreadProjection, "thread" | "runs">;

const storedRows = new WeakMap<object, object>();

function viewOf<Row extends object>(row: Row, changes: Partial<Row>): Row {
  const view = { ...row, ...changes };
  storedRows.set(view, row);
  return view;
}

/**
 * What a turn runs with: each run on the model it resolved to, and the thread in the run's own
 * mode. Write `betterT3Stored(row)`, never the view, so a run keeps the model its user picked.
 */
export function betterT3TurnView<Projection extends TurnProjection>(
  projection: Projection,
  runId: RunId,
): Projection {
  const { thread } = projection;
  const interactionMode =
    projection.runs.find((run) => run.id === runId)?.interactionMode ?? thread.interactionMode;
  const changes: Partial<TurnProjection> = {
    thread:
      interactionMode === thread.interactionMode ? thread : viewOf(thread, { interactionMode }),
    runs: projection.runs.map((run) =>
      run.resolvedModelSelection === undefined
        ? run
        : viewOf(run, { modelSelection: run.resolvedModelSelection }),
    ),
  };
  return viewOf(projection, changes as Partial<Projection>);
}

export const betterT3Stored = <Row extends object>(row: Row): Row =>
  (storedRows.get(row) as Row | undefined) ?? row;

/** The conductor uses the running event to release other lanes into the shared worktree. */
export const waitsForBaseline = (
  run: Pick<OrchestrationV2Run, "deepPlanRunId">,
  message: Pick<OrchestrationV2ConversationMessage, "createdBy" | "creationSource">,
) =>
  run.deepPlanRunId !== undefined &&
  message.createdBy === "agent" &&
  message.creationSource === "server";

const nativeThreadHasTurns = (input: {
  readonly acceptedAttempts: ReadonlyArray<OrchestrationV2RunAttempt>;
  readonly loadedProviderThread: OrchestrationV2ProviderThread;
  readonly sameNativeThread: boolean;
}) => {
  const nativeId = input.loadedProviderThread.nativeThreadRef?.nativeId;
  return (
    input.acceptedAttempts.some(
      (attempt) => attempt.nativeThreadId !== undefined && attempt.nativeThreadId === nativeId,
    ) ||
    (input.acceptedAttempts.length > 0 &&
      input.sameNativeThread &&
      input.acceptedAttempts.every((attempt) => attempt.nativeThreadId === undefined))
  );
};

export const makeBetterT3TurnStart = Effect.fn("makeBetterT3TurnStart")(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  // Optional so runtimes without the workspace services start turns from the plain message.
  const promptContext = Option.getOrUndefined(
    yield* Effect.serviceOption(TurnPromptContext.TurnPromptContext),
  );

  return {
    /** A run waits here for its model or its exploration; the command that brings it starts the run again. */
    isReady: Effect.fn("BetterT3TurnStart.isReady")(function* (
      projection: Pick<OrchestrationV2ThreadProjection, "thread" | "messages">,
      run: OrchestrationV2Run,
    ) {
      if (projection.thread.messageReply !== undefined)
        yield* assertReplySourceAvailable(projection.thread, (threadId) =>
          projections
            .getThread(threadId)
            .pipe(
              Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(null) }),
            ),
        );
      if (
        run.resolvedModelSelection === undefined &&
        // The voice live-model reactor always answers with `prepared-run.voice-model.complete`.
        (run.voiceMode === true || isAutoReasoningEnabled(run.modelSelection))
      )
        return false;
      const message = projection.messages.find((candidate) => candidate.id === run.userMessageId);
      return message?.fetchMode !== "repository-exploration" || run.fetchContext !== undefined;
    }),
    /** Expands skills and puts the turn's instructions, fetched context and project context first. */
    prompt: Effect.fn("BetterT3TurnStart.prompt")(function* (
      projection: Pick<OrchestrationV2ThreadProjection, "thread">,
      run: OrchestrationV2Run,
      message: OrchestrationV2ConversationMessage,
    ) {
      const projectedText = TurnPromptContext.isProviderCommandText(
        message.text,
        message.attachments.length,
      )
        ? message.text
        : projectComposerContextForProvider({
            text: message.text,
            records: message.context?.records ?? [],
          });
      const prepared =
        promptContext === undefined
          ? undefined
          : yield* projects.getById(projection.thread.projectId).pipe(
              Effect.map(Option.getOrUndefined),
              Effect.orElseSucceed(() => undefined),
              Effect.flatMap((project) =>
                promptContext.prepare({
                  thread: projection.thread,
                  workspaceRoot: project?.workspaceRoot,
                  modelSelection: run.modelSelection,
                  text: projectedText,
                  attachmentCount: message.attachments.length,
                  expandSkills:
                    !isCompactionCommandMessage(message) && parseGoalCommand(message) === null,
                }),
              ),
            );
      const promptMessage = { ...message, text: prepared?.text ?? message.text };
      const messageText = withMessageSenderNote(message, prepared?.text ?? projectedText);
      // Providers parse a command themselves, so nothing may be placed before it.
      const isCommand = isSlashCommandMessage(promptMessage) || isProviderCommand(promptMessage);
      const memory = isCommand ? undefined : prepared?.memory;
      return {
        message: promptMessage,
        text: isCommand
          ? messageText
          : [run.additionalContext, run.fetchContext, prepared?.projectContext, messageText]
              .filter((text) => text !== undefined && text.length > 0)
              .join("\n\n"),
        policy: (policy: BetterT3RuntimePolicy): BetterT3RuntimePolicy =>
          prepared?.projectMemoryMode === undefined
            ? policy
            : { ...policy, projectMemoryMode: prepared.projectMemoryMode },
        /** Project memory opens a native conversation once; later turns already hold it. */
        withMemory: (text: string, native: Parameters<typeof nativeThreadHasTurns>[0]) =>
          memory === undefined || nativeThreadHasTurns(native) ? text : `${memory}\n\n${text}`,
      };
    }),
  };
});
