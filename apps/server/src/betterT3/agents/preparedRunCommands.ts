import type { OrchestrationV2Run, OrchestrationV2ServerCommand } from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { contextPrefixFingerprint } from "../../contextCompaction/contextCompactionPolicy.ts";
import { messagesSinceContextBoundary } from "../../orchestration-v2/contextBoundary.ts";
import type { PendingOrchestrationEffectV2 } from "../../orchestration-v2/EffectOutbox.ts";
import type {
  CommandOf,
  OrchestratorTools,
  PendingEffects,
  PendingEvents,
} from "./orchestratorTools.ts";

/** Saves what a side model worked out for a thread or a run that waits to start. */
export const makeBetterT3PreparedCommands = (tools: OrchestratorTools) => {
  const { emit, mapDispatchError, projectionStore, refuse } = tools;

  const saveContextSummary = Effect.fn("Orchestrator.saveContextSummary")(function* (
    command: CommandOf<"thread.context-compaction.update">,
    events: PendingEvents,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["messages", "runs", "turnItems"], {
        turnItemTypes: ["user_message"],
      })
      .pipe(mapDispatchError(command));
    const messages = messagesSinceContextBoundary(projection);
    if (
      command.checkpoint.prefixMessageCount > messages.length ||
      contextPrefixFingerprint(messages, command.checkpoint.prefixMessageCount) !==
        command.checkpoint.prefixFingerprint ||
      !modelSelectionsEqual(
        command.checkpoint.agentModelSelection,
        projection.thread.modelSelection,
      )
    )
      return yield* refuse(command, "The transcript changed before its context summary was saved.");
    const now = yield* DateTime.now;
    yield* emit(
      events,
      command,
    )({
      type: "thread.metadata-updated",
      threadId: command.threadId,
      occurredAt: now,
      payload: {
        ...projection.thread,
        contextCompaction: { checkpoint: command.checkpoint, state: command.savedState },
        updatedAt: now,
      },
    });
  });

  const startRun = Effect.fnUntraced(function* (
    command: OrchestrationV2ServerCommand,
    run: OrchestrationV2Run,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    yield* emit(
      events,
      command,
    )({
      type: "run.updated",
      threadId: run.threadId,
      runId: run.id,
      occurredAt: yield* DateTime.now,
      payload: run,
    });
    yield* Ref.update(effects, (current) => [
      ...current,
      {
        id: `effect:${command.commandId}:provider-turn.start:${run.id}`,
        commandId: command.commandId,
        threadId: run.threadId,
        request: { type: "provider-turn.start", runId: run.id },
      } satisfies PendingOrchestrationEffectV2,
    ]);
  });

  const completeReasoning = Effect.fn("Orchestrator.completePreparedReasoning")(function* (
    command: CommandOf<"prepared-run.reasoning.complete">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["runs"])
      .pipe(mapDispatchError(command));
    const run = projection.runs.find((run) => run.id === command.runId);
    if (!run || run.status !== "starting" || run.resolvedModelSelection !== undefined) return;
    if (
      run.providerInstanceId !== command.selection.instanceId ||
      run.modelSelection.model !== command.selection.model
    )
      return yield* refuse(
        command,
        "Automatic reasoning cannot change the run's provider or model.",
      );
    yield* startRun(
      command,
      {
        ...run,
        resolvedModelSelection: command.selection,
        ...(command.diagnostic === undefined ? {} : { autoReasoning: command.diagnostic }),
      },
      events,
      effects,
    );
  });

  const completeVoiceModel = Effect.fn("Orchestrator.completePreparedVoiceModel")(function* (
    command: CommandOf<"prepared-run.voice-model.complete">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["runs"])
      .pipe(mapDispatchError(command));
    const run = projection.runs.find((run) => run.id === command.runId);
    if (
      !run ||
      run.status !== "starting" ||
      run.voiceMode !== true ||
      run.resolvedModelSelection !== undefined
    )
      return;
    // The live model may differ from the run's model, but never its provider instance.
    if (run.providerInstanceId !== command.selection.instanceId)
      return yield* refuse(command, "The voice live model must use the run's provider instance.");
    yield* startRun(
      command,
      { ...run, resolvedModelSelection: command.selection },
      events,
      effects,
    );
  });

  const completeFetch = Effect.fn("Orchestrator.completePreparedFetch")(function* (
    command: CommandOf<"prepared-run.fetch.complete">,
    events: PendingEvents,
    effects: PendingEffects,
  ) {
    const projection = yield* projectionStore
      .getThreadRecords(command.threadId, ["runs", "messages"])
      .pipe(mapDispatchError(command));
    const run = projection.runs.find((candidate) => candidate.id === command.runId);
    const message = projection.messages.find((candidate) => candidate.id === run?.userMessageId);
    if (
      !run ||
      run.status !== "starting" ||
      run.fetchContext !== undefined ||
      message?.fetchMode !== "repository-exploration"
    )
      return;
    yield* startRun(command, { ...run, fetchContext: command.context ?? "" }, events, effects);
  });

  return { saveContextSummary, completeReasoning, completeVoiceModel, completeFetch };
};
