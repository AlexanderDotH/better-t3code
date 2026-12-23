import { type ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type {
  McpProviderSessionConfig,
  McpProviderSessionTools,
} from "@t3tools/provider-core/server/mcpSession";
import {
  ProviderAdapterRuntimeRequestResponseError,
  ProviderAdapterSteerRunError,
  ProviderAdapterTurnStartError,
} from "@t3tools/provider-core/server/ProviderAdapter";
import { withAgentPlanModeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { supportsAgentPlanMode } from "../../provider/DeepPlanSupport.ts";
import { makeUsageHardBudgetCheck, UsageHardBudgetError } from "../../provider/usageHardBudget.ts";
import * as ServerSettings from "../../serverSettings.ts";
import type { BetterT3SessionRuntime, BetterT3TurnInput } from "./adapterTypes.ts";
import {
  allowsWorkspaceWrites,
  type BetterT3McpTurnPolicy,
  withStartPolicy,
} from "./mcpSessionPolicy.ts";

class DeepPlanProviderBindingError extends Schema.TaggedError<DeepPlanProviderBindingError>()(
  "DeepPlanProviderBindingError",
  {
    threadId: ThreadId,
    reason: Schema.Literals(["unsupported-provider", "provider-mismatch"]),
  },
) {
  override get message(): string {
    return this.reason === "unsupported-provider"
      ? "This provider does not support read-only Deep Planning and its run-bound tools."
      : "This Deep Plan turn is bound to a different provider.";
  }
}

type FollowedTurn = Pick<
  BetterT3TurnInput,
  | "appThread"
  | "modelSelection"
  | "runtimePolicy"
  | "runId"
  | "attemptId"
  | "threadId"
  | "providerThread"
> & {
  readonly allowAgentPlanMode?: boolean;
  readonly allowPlanEntry?: boolean;
};

export const makeBetterT3SessionTurns = Effect.fn("makeBetterT3SessionTurns")(function* (upstream: {
  readonly policy: BetterT3McpTurnPolicy;
  readonly withPrepareLock: <A, E, R>(
    threadId: ThreadId,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly routeThroughGateway: (
    session: McpProviderSessionConfig,
    tools: McpProviderSessionTools,
    providerInstanceId: ProviderInstanceId,
  ) => Effect.Effect<McpProviderSessionTools>;
}) {
  const { policy } = upstream;
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const credentials = yield* McpSessionRegistry.McpSessionRegistry;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const serverSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const checkUsageBudget = Option.isSome(serverSettings)
    ? yield* makeUsageHardBudgetCheck.pipe(
        Effect.provideService(ServerSettings.ServerSettingsService, serverSettings.value),
      )
    : () => Effect.succeed(null);
  const requireUsageBudget = Effect.fn("BetterT3SessionTurns.requireUsageBudget")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const detail = yield* checkUsageBudget(instanceId);
    if (detail !== null) return yield* new UsageHardBudgetError({ detail });
  });
  const turnStartError =
    (
      runtime: BetterT3SessionRuntime,
      input: Pick<BetterT3TurnInput, "threadId" | "providerThread" | "runId">,
    ) =>
    (cause: unknown) =>
      new ProviderAdapterTurnStartError({
        driver: runtime.driver,
        threadId: input.threadId,
        providerThreadId: input.providerThread.id,
        runId: input.runId,
        cause,
      });

  // Deep Plan phases and thread modes change between turns; a live credential follows them.
  const followTurn = Effect.fn("BetterT3SessionTurns.followTurn")(
    function* (runtime: BetterT3SessionRuntime, input: FollowedTurn) {
      const binding = yield* policy.deepPlanBinding({
        thread: input.appThread,
        modelSelection: input.modelSelection,
        interactionMode: input.runtimePolicy.interactionMode,
        runId: input.runId,
      });
      if (binding !== undefined) {
        const adapter = yield* adapters.get(runtime.instanceId);
        if ((yield* adapter.getCapabilities()).deepPlan?.supported !== true)
          return yield* new DeepPlanProviderBindingError({
            threadId: input.threadId,
            reason: "unsupported-provider",
          });
        if (binding.modelSelection.instanceId !== runtime.instanceId)
          return yield* new DeepPlanProviderBindingError({
            threadId: input.threadId,
            reason: "provider-mismatch",
          });
      }
      const workspaceWriteEnabled =
        input.appThread.fetchWorker === undefined &&
        allowsWorkspaceWrites(input.runtimePolicy, binding);
      const projectMemoryMode = input.runtimePolicy.projectMemoryMode;
      return yield* upstream.withPrepareLock(
        input.threadId,
        Effect.gen(function* () {
          const config = yield* mcpSessions.read(input.threadId);
          const planModeEntry =
            config?.capabilities?.has("orchestration") === true &&
            config.providerInstanceId === runtime.instanceId &&
            input.allowPlanEntry === true &&
            input.allowAgentPlanMode === true &&
            input.runtimePolicy.interactionMode === "default" &&
            binding === undefined &&
            input.appThread.messageReply === undefined &&
            input.appThread.lineage.relationshipToParent !== "subagent" &&
            supportsAgentPlanMode(runtime.providerSession.capabilities)
              ? { runId: input.runId, attemptId: input.attemptId }
              : undefined;
          yield* credentials.bindDeepPlan(input.threadId, binding, {
            planModeEntry,
            interactionMode: input.runtimePolicy.interactionMode,
            workspaceWriteEnabled,
            ...(projectMemoryMode === undefined
              ? {}
              : { projectMemoryEnabled: projectMemoryMode === "project" }),
          });
          if (config === undefined) return false;
          const { deepPlan: _previous, ...rest } = config;
          const capabilities = new Set(config.capabilities);
          if (binding === undefined) capabilities.delete("deep-plan");
          else capabilities.add("deep-plan");
          if (workspaceWriteEnabled) capabilities.add("workspace-write");
          else capabilities.delete("workspace-write");
          const tools = yield* policy.turnTools(
            input.threadId,
            runtime.instanceId,
            input.runtimePolicy,
          );
          yield* mcpSessions.set({
            ...rest,
            capabilities,
            tools: yield* upstream.routeThroughGateway(config, tools, runtime.instanceId),
            ...(binding === undefined ? {} : { deepPlan: binding }),
          });
          return planModeEntry !== undefined;
        }),
      );
    },
    (effect, runtime, input) => effect.pipe(Effect.mapError(turnStartError(runtime, input))),
  );

  return {
    /** Every turn the adapter starts first updates the thread's credential, servers and mode. */
    followTurns: (runtime: BetterT3SessionRuntime): BetterT3SessionRuntime => {
      const { resumeTurn, compactThread } = runtime;
      return {
        ...runtime,
        get providerSession() {
          return runtime.providerSession;
        },
        startTurn: (input) =>
          followTurn(runtime, { ...input, allowPlanEntry: true }).pipe(
            Effect.flatMap((canEnterPlanMode) =>
              runtime.startTurn(
                canEnterPlanMode
                  ? {
                      ...input,
                      message: {
                        ...input.message,
                        text: withAgentPlanModeInstructions(input.message.text),
                      },
                    }
                  : input,
              ),
            ),
          ),
        ...(resumeTurn === undefined
          ? {}
          : {
              resumeTurn: (input) =>
                followTurn(runtime, input).pipe(Effect.andThen(resumeTurn(input))),
            }),
        ...(compactThread === undefined
          ? {}
          : {
              compactThread: (input) =>
                followTurn(runtime, input).pipe(Effect.andThen(compactThread(input))),
            }),
      };
    },
    /** Refuses work over the daily budget before it counts as activity, and passes start policies on. */
    guardWork: (
      runtime: BetterT3SessionRuntime,
      exposed: BetterT3SessionRuntime,
    ): BetterT3SessionRuntime => {
      const { resumeTurn, compactThread } = exposed;
      const requireTurnBudget = (
        input: Pick<BetterT3TurnInput, "threadId" | "providerThread" | "runId">,
      ) =>
        requireUsageBudget(runtime.instanceId).pipe(
          Effect.mapError(turnStartError(runtime, input)),
        );
      return {
        ...exposed,
        get providerSession() {
          return exposed.providerSession;
        },
        ensureThread: (input) =>
          exposed.ensureThread(input).pipe(withStartPolicy(input.runtimePolicy)),
        resumeThread: (input) =>
          exposed.resumeThread(input).pipe(withStartPolicy(input.runtimePolicy)),
        startTurn: (input) =>
          requireTurnBudget(input).pipe(Effect.andThen(exposed.startTurn(input))),
        ...(resumeTurn === undefined
          ? {}
          : {
              resumeTurn: (input) =>
                requireTurnBudget(input).pipe(Effect.andThen(resumeTurn(input))),
            }),
        ...(compactThread === undefined
          ? {}
          : {
              compactThread: (input) =>
                requireTurnBudget(input).pipe(Effect.andThen(compactThread(input))),
            }),
        steerTurn: (input) =>
          requireUsageBudget(runtime.instanceId).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterSteerRunError({
                  driver: runtime.driver,
                  providerThreadId: input.providerThread.id,
                  providerTurnId: input.providerTurnId,
                  cause,
                }),
            ),
            Effect.andThen(exposed.steerTurn(input)),
          ),
        respondToRuntimeRequest: (input) =>
          requireUsageBudget(runtime.instanceId).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderAdapterRuntimeRequestResponseError({
                  driver: runtime.driver,
                  requestId: input.requestId,
                  cause,
                }),
            ),
            Effect.andThen(exposed.respondToRuntimeRequest(input)),
          ),
      };
    },
  };
});
