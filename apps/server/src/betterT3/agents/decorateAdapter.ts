import type {
  ModelSelection,
  OrchestrationV2ProviderCapabilities,
  ProviderDriverKind,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { turnUsageSample } from "@t3tools/provider-core/server/usageEstimate";
import {
  resolveCodexContextWindowTokens,
  resolveCodexPersistentOverride,
} from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Stream from "effect/Stream";

import { DEEP_PLAN_PROVIDER_SUPPORT } from "../../provider/DeepPlanSupport.ts";
import type { BetterT3Adapter, BetterT3SessionRuntime } from "./adapterTypes.ts";

type DeepPlanSupport = NonNullable<OrchestrationV2ProviderCapabilities["deepPlan"]>;

const DEEP_PLAN_BY_DRIVER: Readonly<Record<string, DeepPlanSupport>> = {
  codex: DEEP_PLAN_PROVIDER_SUPPORT.codex,
  claudeAgent: DEEP_PLAN_PROVIDER_SUPPORT.claude,
  cursor: DEEP_PLAN_PROVIDER_SUPPORT.cursor,
};

const DEEP_PLAN_NOT_GUARANTEED: DeepPlanSupport = {
  supported: false,
  reason: "This provider does not guarantee read-only planning with the Deep Plan toolkit.",
};

/** Adapters that declare their own support keep it; every other driver gets the stated default. */
export function withBetterT3DeepPlan(
  driver: ProviderDriverKind,
  capabilities: OrchestrationV2ProviderCapabilities,
): OrchestrationV2ProviderCapabilities {
  return capabilities.deepPlan === undefined
    ? { deepPlan: DEEP_PLAN_BY_DRIVER[driver] ?? DEEP_PLAN_NOT_GUARANTEED, ...capabilities }
    : capabilities;
}

function reportDeepPlan(runtime: BetterT3SessionRuntime): BetterT3SessionRuntime {
  const stamp = (session: BetterT3SessionRuntime["providerSession"]) => ({
    ...session,
    capabilities: withBetterT3DeepPlan(runtime.driver, session.capabilities),
  });
  return {
    ...runtime,
    get providerSession() {
      return stamp(runtime.providerSession);
    },
    events: runtime.events.pipe(
      Stream.map((event) =>
        event.type === "provider_session.updated"
          ? { ...event, providerSession: stamp(event.providerSession) }
          : event,
      ),
    ),
  };
}

// The adapter reports cumulative turn totals, including a final reading that can repeat a live one.
function observeTurnUsage(
  runtime: BetterT3SessionRuntime,
  snapshot: ProviderInstance["snapshot"],
): BetterT3SessionRuntime {
  const record = snapshot.recordUsage;
  if (!record) return runtime;
  const selections = new Map<string, { thread: string; selection: ModelSelection }>();
  const totals = new Map<string, number>();
  const remember = (input: {
    attemptId: string;
    modelSelection: ModelSelection;
    providerThread: { id: string };
  }) => {
    selections.set(input.attemptId, {
      thread: input.providerThread.id,
      selection: input.modelSelection,
    });
    if (selections.size > 128) selections.delete(selections.keys().next().value!);
  };
  const updateSelection = (thread: string, selection: ModelSelection) =>
    Effect.sync(() => {
      for (const active of selections.values()) {
        if (active.thread === thread) active.selection = selection;
      }
    });
  const applySelection = runtime.applyModelSelection;
  const resume = runtime.resumeTurn;
  return {
    ...runtime,
    get providerSession() {
      return runtime.providerSession;
    },
    startTurn: (input) =>
      Effect.sync(() => remember(input)).pipe(Effect.andThen(runtime.startTurn(input))),
    ...(resume
      ? {
          resumeTurn: (input) =>
            Effect.sync(() => remember(input)).pipe(Effect.andThen(resume(input))),
        }
      : {}),
    steerTurn: (input) =>
      runtime
        .steerTurn(input)
        .pipe(
          Effect.tap(() =>
            input.modelSelection
              ? updateSelection(input.providerThread.id, input.modelSelection)
              : Effect.void,
          ),
        ),
    ...(applySelection
      ? {
          applyModelSelection: (input) =>
            applySelection(input).pipe(
              Effect.tap(() => updateSelection(input.providerThread.id, input.modelSelection)),
            ),
        }
      : {}),
    events: runtime.events.pipe(
      Stream.tap((event) => {
        if (event.type !== "provider_turn.updated") return Effect.void;
        const turn = event.providerTurn;
        const usage = turn.turnTokenUsage;
        if (!usage || usage.localCommand || !turn.runAttemptId) return Effect.void;
        const selection = selections.get(turn.runAttemptId)?.selection;
        if (!selection) return Effect.void;
        const sample = turnUsageSample(usage, selection);
        const delta = sample.tokens - (totals.get(turn.id) ?? 0);
        if (delta <= 0) return Effect.void;
        totals.set(turn.id, sample.tokens);
        if (totals.size > 128) totals.delete(totals.keys().next().value!);
        return record({ ...sample, tokens: delta });
      }),
    ),
  } satisfies BetterT3SessionRuntime;
}

/** Codex reads the context window and the persistent override only when it loads the thread. */
const keepsLoadedCodexThread = (
  input: Parameters<BetterT3Adapter["planSelectionTransition"]>[0],
): boolean =>
  resolveCodexContextWindowTokens(input.current) ===
    resolveCodexContextWindowTokens(input.target) &&
  Equal.equals(
    resolveCodexPersistentOverride(input.current),
    resolveCodexPersistentOverride(input.target),
  );

export function decorateBetterT3Adapter(
  adapter: BetterT3Adapter,
  instance: Pick<ProviderInstance, "driverKind" | "snapshot">,
): BetterT3Adapter {
  return {
    ...adapter,
    getCapabilities: () =>
      adapter
        .getCapabilities()
        .pipe(
          Effect.map((capabilities) => withBetterT3DeepPlan(instance.driverKind, capabilities)),
        ),
    ...(instance.driverKind === "codex"
      ? {
          listsMcpToolsOnce: true,
          planSelectionTransition: (input) =>
            keepsLoadedCodexThread(input)
              ? adapter.planSelectionTransition(input)
              : Effect.succeed({ type: "restart_session" as const }),
        }
      : {}),
    openSession: (input) =>
      adapter
        .openSession(input)
        .pipe(
          Effect.map((runtime) => observeTurnUsage(reportDeepPlan(runtime), instance.snapshot)),
        ),
  };
}

export const decorateBetterT3Instance = (instance: ProviderInstance): ProviderInstance => ({
  ...instance,
  orchestrationAdapter: decorateBetterT3Adapter(instance.orchestrationAdapter, instance),
});
