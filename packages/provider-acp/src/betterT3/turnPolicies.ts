import type { ProviderDriverKind, ThreadId } from "@t3tools/contracts";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import {
  ProviderAdapterOpenSessionError,
  type ProviderAdapterV2OpenSessionInput,
  type ProviderAdapterV2RuntimePolicy,
  type ProviderAdapterV2TurnInput,
  ProviderAdapterProtocolError,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import type { RequestPermissionRequest } from "effect-acp/compat";
import type { AcpPermissionDisposition } from "../server/clientPolicy.ts";

/** What an ACP client decision needs to know beyond upstream's policy. */
export type BetterT3ClientPolicy = Partial<
  Pick<ProviderAdapterV2RuntimePolicy, "interactionMode" | "commandExecutionPolicy">
>;

const RUNS_COMMANDS =
  "This ACP provider cannot guarantee a worker with command execution disabled.";

const isChat = (policy: ProviderAdapterV2RuntimePolicy) => policy.interactionMode === "chat";

/** ACP agents have no Chat mode, so a Chat turn asks before everything. */
export const betterT3NativePolicy = (
  policy: ProviderAdapterV2RuntimePolicy,
): ProviderAdapterV2RuntimePolicy =>
  isChat(policy)
    ? { ...policy, runtimeMode: "approval-required", maxRuntimeMode: "approval-required" }
    : policy;

export const withBetterT3NativePolicy =
  <Start, Selection, Rest extends ReadonlyArray<unknown>, Result>(
    configure: (
      start: Start,
      selection: Selection,
      policy: ProviderAdapterV2RuntimePolicy,
      ...rest: Rest
    ) => Result,
  ): typeof configure =>
  (start, selection, policy, ...rest) =>
    configure(start, selection, betterT3NativePolicy(policy), ...rest);

type PermissionRule = (
  policy: ProviderAdapterV2RuntimePolicy,
  request: RequestPermissionRequest,
) => AcpPermissionDisposition;

/** Chat only reads, so there a provider's own rule can narrow the shared answer but never widen it. */
export const withBetterT3ChatRule = <
  Options extends { readonly flavor: { readonly permissionDisposition?: PermissionRule } },
>(
  options: Options,
  shared: PermissionRule,
): Options => {
  const own = options.flavor.permissionDisposition;
  if (own === undefined) return options;
  const permissionDisposition: PermissionRule = (policy, request) => {
    if (!isChat(policy)) return own(policy, request);
    const answer = shared(policy, request);
    return answer === "allow" ? own(betterT3NativePolicy(policy), request) : answer;
  };
  return { ...options, flavor: { ...options.flavor, permissionDisposition } };
};

/** Remembers each thread's last policy, because the agent's process and MCP servers follow it. */
export const makeBetterT3TurnPolicies = (driver: ProviderDriverKind) => {
  const policies = new Map<ThreadId, ProviderAdapterV2RuntimePolicy>();
  return {
    /** Chat, read-only and plan review turns get none of the user's MCP servers. */
    restrict: (threadId: ThreadId, session: McpProviderSessionConfig | undefined) => {
      const policy = policies.get(threadId);
      const withholdsServers =
        policy?.interactionMode === "chat" ||
        policy?.commandExecutionPolicy === "deny" ||
        session?.deepPlan?.phase === "review";
      return withholdsServers && session?.tools !== undefined
        ? { ...session, tools: { ...session.tools, servers: [], legacyServers: [] } }
        : session;
    },
    openSession: Effect.fn("BetterT3TurnPolicies.openSession")(function* (
      input: ProviderAdapterV2OpenSessionInput,
    ) {
      if (input.runtimePolicy.commandExecutionPolicy === "deny")
        return yield* new ProviderAdapterOpenSessionError({
          driver,
          providerSessionId: input.providerSessionId,
          cause: RUNS_COMMANDS,
        });
      policies.set(input.threadId, input.runtimePolicy);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          policies.delete(input.threadId);
        }),
      );
      let openedForChat = isChat(input.runtimePolicy);
      return {
        runtimeStarted: (policy: ProviderAdapterV2RuntimePolicy) => {
          openedForChat = isChat(policy);
        },
        refuseWithoutCommands: (turn: ProviderAdapterV2TurnInput) =>
          turn.runtimePolicy.commandExecutionPolicy === "deny"
            ? Effect.fail(new ProviderAdapterProtocolError({ driver, detail: RUNS_COMMANDS }))
            : Effect.void,
        /** Process permissions and MCP servers are fixed at launch, so Chat needs its own process. */
        startTurn: Effect.fn("BetterT3TurnPolicies.startTurn")(function* <E, R>(
          turn: ProviderAdapterV2TurnInput,
          runtime: {
            readonly isResumable: boolean;
            readonly hasPendingWork: Effect.Effect<boolean, E, R>;
            readonly retire: Effect.Effect<void, E, R>;
          },
        ) {
          if (openedForChat !== isChat(turn.runtimePolicy)) {
            if (!runtime.isResumable || (yield* runtime.hasPendingWork))
              return yield* new ProviderAdapterProtocolError({
                driver,
                detail:
                  "Switching Chat mode needs a resumable ACP session with no pending background work.",
              });
            yield* runtime.retire;
          }
          policies.set(turn.threadId, turn.runtimePolicy);
        }),
      };
    }),
  };
};
