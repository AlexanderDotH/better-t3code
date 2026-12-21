import {
  CommandId,
  type ModelSelection,
  type OrchestrationV2ThreadProjection,
  type ProviderOptionSelection,
  type RunId,
  type ServerProvider,
  type ServerProviderModel,
  type ThreadId,
  type VoiceModeSettings,
  type VoiceModelRankingEntry,
} from "@t3tools/contracts";
import { stripAutoReasoning } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ModelBenchmarks from "../provider/modelRanking/ModelBenchmarks.ts";
import {
  fastOption,
  findBenchmark,
  suggestedReasoningOption,
  type ModelBenchmarkSnapshot,
} from "../provider/modelRanking/ranking.ts";
import * as VoiceModelRanking from "../provider/modelRanking/VoiceModelRanking.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";
import { ProviderAdapterRegistryV2 } from "./ProviderAdapterRegistry.ts";

/** The conversation must fill at most this share of the live model's context window. */
const CONTEXT_HEADROOM = 0.7;

/** `none`: the thread has no provider conversation yet, so any window fits. */
export type VoiceContextUsage =
  | { readonly type: "none" }
  | { readonly type: "unknown" }
  | { readonly type: "known"; readonly usedTokens: number; readonly sessionWindowTokens?: number };

/** The faster live model the settings ask for, or null when the chat's provider has none. */
function chooseVoiceLiveModel(input: {
  readonly chatSelection: ModelSelection;
  readonly liveModel: Exclude<VoiceModeSettings["liveModel"], "chat">;
  readonly quick: ReadonlyArray<VoiceModelRankingEntry>;
}): string | null {
  if (input.liveModel !== "auto" && input.liveModel.instanceId === input.chatSelection.instanceId) {
    return input.liveModel.model;
  }
  return (
    input.quick.find((entry) => entry.providerInstanceId === input.chatSelection.instanceId)
      ?.model ?? null
  );
}

const windowTokens = (model: ServerProviderModel | undefined) =>
  model?.capabilities?.contextWindow?.defaultTokens;

/**
 * The candidate's window comes from its capabilities, else the benchmark source. When neither
 * knows it and the chat's model declares none either, both are taken to share the window the
 * session reports, as drivers that publish no per-model windows behave.
 */
function conversationFits(input: {
  readonly usage: VoiceContextUsage;
  readonly chatModel: ServerProviderModel | undefined;
  readonly candidate: ServerProviderModel;
  readonly benchmarks: ModelBenchmarkSnapshot;
}): boolean {
  if (input.usage.type === "none") return true;
  if (input.usage.type === "unknown") return false;
  const window =
    windowTokens(input.candidate) ??
    findBenchmark(input.benchmarks, input.candidate.slug)?.contextTokens ??
    (windowTokens(input.chatModel) === undefined ? input.usage.sessionWindowTokens : undefined);
  return (
    window !== undefined && window !== null && input.usage.usedTokens <= window * CONTEXT_HEADROOM
  );
}

/** Manual reasoning at the model's lowest real level, and only options the model declares. */
function voiceSelection(input: {
  readonly chatSelection: ModelSelection;
  readonly model: ServerProviderModel | undefined;
  readonly fast: boolean;
}): ModelSelection {
  const manual = stripAutoReasoning(input.chatSelection);
  const slug = input.model?.slug ?? manual.model;
  const descriptors = input.model?.capabilities?.optionDescriptors;
  const inherited: ReadonlyArray<ProviderOptionSelection> = manual.options ?? [];
  const kept =
    descriptors === undefined
      ? slug === manual.model
        ? inherited
        : []
      : inherited.filter((option) => descriptors.some((descriptor) => descriptor.id === option.id));
  const reasoning =
    input.model === undefined ? undefined : suggestedReasoningOption(input.model, "quick");
  const fast = input.fast && input.model !== undefined ? fastOption(input.model) : undefined;
  const options = [
    ...kept.filter((option) => option.id !== reasoning?.id && option.id !== fast?.id),
    ...(reasoning === undefined ? [] : [reasoning]),
    ...(fast === undefined ? [] : [fast]),
  ];
  return options.length === 0
    ? { instanceId: manual.instanceId, model: slug }
    : { instanceId: manual.instanceId, model: slug, options };
}

/**
 * `live` is a different model that passed every check that needs no provider session; the caller
 * still asks the session whether it can take it without a restart. `fallback` is the chat's model.
 * With `liveModel: "chat"` the chat's agent orchestrates as it is configured: no other model and
 * no lowered reasoning, so its judgement and its prompt cache both carry over.
 */
export function planVoiceLiveSelection(input: {
  readonly chatSelection: ModelSelection;
  readonly provider: ServerProvider | undefined;
  readonly settings: VoiceModeSettings;
  readonly attachments?: ReadonlyArray<{ readonly mimeType: string }> | undefined;
  readonly quick: ReadonlyArray<VoiceModelRankingEntry>;
  readonly usage: VoiceContextUsage;
  readonly benchmarks: ModelBenchmarkSnapshot;
}): { readonly live: ModelSelection | null; readonly fallback: ModelSelection } {
  const liveModel = input.settings.liveModel;
  // Only the chat model is known to accept the recording. A faster model may silently drop it.
  if (
    liveModel === "chat" ||
    input.attachments?.some((file) => file.mimeType.startsWith("audio/"))
  ) {
    return { live: null, fallback: stripAutoReasoning(input.chatSelection) };
  }
  const models = input.provider?.models ?? [];
  const chatModel = models.find((model) => model.slug === input.chatSelection.model);
  const fallback = voiceSelection({
    chatSelection: input.chatSelection,
    model: chatModel,
    fast: false,
  });
  const slug = chooseVoiceLiveModel({
    chatSelection: input.chatSelection,
    liveModel,
    quick: input.quick,
  });
  const candidate = slug === null ? undefined : models.find((model) => model.slug === slug);
  if (candidate === undefined) return { live: null, fallback };
  const selection = voiceSelection({
    chatSelection: input.chatSelection,
    model: candidate,
    fast: input.settings.allowFast,
  });
  if (candidate.slug === input.chatSelection.model) return { live: null, fallback: selection };
  return conversationFits({
    usage: input.usage,
    chatModel,
    candidate,
    benchmarks: input.benchmarks,
  })
    ? { live: selection, fallback }
    : { live: null, fallback };
}

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestration = yield* OrchestratorV2;
    const providers = yield* ProviderRegistry;
    const settings = yield* ServerSettingsService;
    const ranking = yield* VoiceModelRanking.VoiceModelRanking;
    const benchmarks = yield* ModelBenchmarks.ModelBenchmarks;
    const adapters = yield* ProviderAdapterRegistryV2;
    const scope = yield* Scope.Scope;
    const active = new Set<RunId>();

    const canSwitchInSession = Effect.fn("VoiceLiveModelPreparation.canSwitchInSession")(function* (
      sessions: OrchestrationV2ThreadProjection["providerSessions"],
      current: ModelSelection,
      target: ModelSelection,
    ) {
      const own = sessions
        .filter((session) => session.providerInstanceId === current.instanceId)
        .toSorted(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        );
      const session =
        own.find((candidate) => candidate.status !== "stopped" && candidate.status !== "error") ??
        own[0];
      // No session record: the next session starts on the live model.
      if (session === undefined) return true;
      const adapter = yield* adapters.get(current.instanceId);
      const plan = yield* adapter.planSelectionTransition({
        current,
        target,
        sessionCapabilities: session.capabilities,
      });
      return plan.type === "apply_on_next_turn";
    });

    const dispatch = (threadId: ThreadId, runId: RunId, selection: ModelSelection) =>
      orchestration.dispatch({
        type: "prepared-run.voice-model.complete",
        commandId: CommandId.make(`voice-model-ready:${runId}`),
        threadId,
        runId,
        selection,
      });

    const prepare = Effect.fn("VoiceLiveModelPreparation.prepare")(function* (
      threadId: ThreadId,
      runId: RunId,
    ) {
      const projection = yield* orchestration.getThreadRecords(threadId, ["runs"], {
        runIds: [runId],
      });
      const run = projection.runs[0];
      if (
        !run ||
        run.status !== "starting" ||
        run.voiceMode !== true ||
        run.resolvedModelSelection !== undefined
      )
        return;
      const current = yield* settings.getSettings;
      if (current.voiceMode.liveModel === "chat") {
        yield* dispatch(threadId, runId, stripAutoReasoning(run.modelSelection));
        return;
      }
      const activeProviderThreadId = projection.thread.activeProviderThreadId;
      const records = yield* orchestration.getThreadRecords(
        threadId,
        ["providerThreads", "providerSessions", "messages"],
        {
          ...(activeProviderThreadId === null
            ? {}
            : { providerThreadIds: [activeProviderThreadId] }),
          messageIds: [run.userMessageId],
        },
      );
      const providerThread = records.providerThreads.find(
        (candidate) => candidate.id === activeProviderThreadId,
      );
      const usage: VoiceContextUsage =
        providerThread === undefined
          ? { type: "none" }
          : providerThread.providerInstanceId !== run.providerInstanceId ||
              providerThread.contextUsage == null
            ? { type: "unknown" }
            : {
                type: "known",
                usedTokens: providerThread.contextUsage.usedTokens,
                ...(providerThread.contextUsage.maxTokens === undefined
                  ? {}
                  : { sessionWindowTokens: providerThread.contextUsage.maxTokens }),
              };
      const provider = (yield* providers.getProviders).find(
        (candidate) => candidate.instanceId === run.providerInstanceId,
      );
      const table = yield* ranking.get();
      const plan = planVoiceLiveSelection({
        chatSelection: run.modelSelection,
        attachments: records.messages[0]?.attachments,
        provider,
        settings: current.voiceMode,
        quick: table.classes.quick,
        usage,
        benchmarks: yield* benchmarks.current,
      });
      const selection =
        plan.live !== null &&
        (yield* canSwitchInSession(records.providerSessions, run.modelSelection, plan.live))
          ? plan.live
          : plan.fallback;
      yield* dispatch(threadId, runId, selection);
    });

    const enqueue = Effect.fn("VoiceLiveModelPreparation.enqueue")(function* (
      threadId: ThreadId,
      runId: RunId,
    ) {
      if (active.has(runId)) return;
      active.add(runId);
      yield* prepare(threadId, runId).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.gen(function* () {
                yield* Effect.logWarning("Voice live model preparation failed", {
                  threadId,
                  runId,
                  cause,
                });
                const projection = yield* orchestration.getThreadRecords(threadId, ["runs"], {
                  runIds: [runId],
                });
                const run = projection.runs[0];
                if (
                  !run ||
                  run.status !== "starting" ||
                  run.voiceMode !== true ||
                  run.resolvedModelSelection !== undefined
                )
                  return;
                // The run waits for this command, so a failure still releases it on the chat's model.
                yield* dispatch(threadId, runId, stripAutoReasoning(run.modelSelection));
              }).pipe(
                Effect.catchCause((failure) =>
                  Effect.logError("Voice live model fallback could not be persisted", {
                    threadId,
                    runId,
                    failure,
                  }),
                ),
              ),
        ),
        Effect.ensuring(Effect.sync(() => active.delete(runId))),
        Effect.forkIn(scope),
      );
    });

    const snapshot = yield* orchestration.getShellSnapshot();
    yield* forkParked(
      orchestration.streamStoredEventsFrom({ afterSequence: snapshot.snapshotSequence }).pipe(
        Stream.runForEach((stored) => {
          const event = stored.event;
          return (event.type === "run.created" || event.type === "run.updated") &&
            event.payload.status === "starting" &&
            event.payload.voiceMode === true &&
            event.payload.resolvedModelSelection === undefined
            ? enqueue(event.threadId, event.payload.id)
            : Effect.void;
        }),
      ),
    );
    for (const thread of snapshot.threads)
      if (thread.activeRunId !== null) yield* enqueue(thread.id, thread.activeRunId);
  }),
);
