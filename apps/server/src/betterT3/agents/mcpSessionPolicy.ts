import {
  DeepPlanExecutionContext,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import {
  EMPTY_MCP_PROVIDER_SESSION_TOOLS,
  type McpProviderSessionTools,
} from "@t3tools/provider-core/server/mcpSession";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { resolveLiveDeepPlan } from "../../deepPlanning/DeepPlanProviderContext.ts";
import type { McpCapability, McpThreadInvocationScope } from "../../mcp/McpInvocationContext.ts";
import type { McpCredentialRequest } from "../../mcp/McpSessionRegistry.ts";
import { agentTools, resolveAgentTools } from "../../mcp/resolveAgentTools.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import type { BetterT3RuntimePolicy } from "./adapterTypes.ts";

type AccessPolicy = Pick<
  BetterT3RuntimePolicy,
  "runtimeMode" | "interactionMode" | "cwd" | "commandExecutionPolicy" | "projectMemoryMode"
>;

const StartPolicy = Context.Reference<AccessPolicy | undefined>("t3/betterT3/agents/StartPolicy", {
  defaultValue: () => undefined,
});

/** Tells the MCP session prepared inside `effect` which policy the thread starts with. */
export const withStartPolicy =
  (policy: AccessPolicy | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, StartPolicy, policy);

const sameDeepPlan = Schema.toEquivalence(Schema.NullOr(DeepPlanExecutionContext));

export const allowsWorkspaceWrites = (
  policy: Pick<BetterT3RuntimePolicy, "runtimeMode" | "interactionMode">,
  deepPlan: DeepPlanExecutionContext | undefined,
) =>
  policy.runtimeMode !== "approval-required" &&
  policy.interactionMode === "default" &&
  deepPlan?.phase !== "planning" &&
  deepPlan?.readOnly !== true;

/** What a thread's MCP session may reach: its servers, vault access and the grants of its mode. */
export const makeBetterT3McpSessionPolicy = Effect.fn("makeBetterT3McpSessionPolicy")(function* <
  Access extends { readonly browser: boolean; readonly tools?: McpProviderSessionTools },
>(upstream: {
  readonly agentAccessSettings: (threadId: ThreadId) => Effect.Effect<Access>;
  readonly withEnvironmentReferences: (
    threadId: ThreadId,
    tools: McpProviderSessionTools,
  ) => Effect.Effect<McpProviderSessionTools>;
}) {
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const serverSettings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const projectService = yield* Effect.serviceOption(ProjectService.ProjectService);

  const configuredAccess = Effect.fn("BetterT3McpSessionPolicy.configuredAccess")(function* (
    settingsService: ServerSettings.ServerSettingsService["Service"],
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
    policy: AccessPolicy | undefined,
  ) {
    const settings = yield* settingsService.getSettings;
    const thread = yield* projections.getThread(threadId);
    const project = Option.isSome(projectService)
      ? yield* projectService.value
          .getById(thread.projectId)
          .pipe(Effect.orElseSucceed(() => Option.none()))
      : Option.none();
    const configured = resolveAgentTools(settings, thread.projectId, thread.toolOverrides, {
      providerInstanceId,
      cwd: policy?.cwd ?? thread.worktreePath,
      projectCwd: Option.getOrUndefined(project)?.workspaceRoot,
    });
    // Plan keeps the user's servers; only Chat, Fetch and read-only Deep Plan runs withhold them.
    const withholdsServers =
      (policy?.interactionMode ?? thread.interactionMode) === "chat" ||
      policy?.commandExecutionPolicy === "deny" ||
      thread.fetchWorker !== undefined ||
      thread.deepPlanExecution?.readOnly === true;
    return {
      vault: settings.onePasswordVault.enabled && settings.onePasswordVault.agentAccess,
      tools: withholdsServers ? agentTools([], configured.disabledSkills) : configured,
    };
  });

  const deepPlanBinding = Effect.fn("BetterT3McpSessionPolicy.deepPlanBinding")(function* (input: {
    readonly thread: OrchestrationV2AppThread;
    readonly modelSelection: ModelSelection;
    readonly interactionMode: ProviderInteractionMode;
    readonly runId?: RunId;
  }) {
    const { thread, modelSelection, interactionMode, runId } = input;
    if (
      interactionMode === "chat" ||
      (thread.deepPlan == null && thread.deepPlanExecution === undefined)
    ) {
      return undefined;
    }
    const live = yield* resolveLiveDeepPlan({
      threadId: thread.id,
      modelSelection,
      interactionMode,
      ...(runId === undefined ? {} : { turnId: runId }),
    }).pipe(Effect.provideService(ProjectionStore.ProjectionStoreV2, projections));
    return live?.grant;
  });

  const listsDeepPlanToolsUpfront = Effect.fn("BetterT3McpSessionPolicy.listsDeepPlanToolsUpfront")(
    function* (providerInstanceId: ProviderInstanceId) {
      const adapter = yield* adapters.get(providerInstanceId);
      return (
        adapter.listsMcpToolsOnce === true &&
        (yield* adapter.getCapabilities()).deepPlan?.supported === true
      );
    },
    Effect.orElseSucceed(() => false),
  );

  const grant = Effect.fn("BetterT3McpSessionPolicy.grant")(function* (
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
    policy: AccessPolicy | undefined,
    vault: boolean,
  ) {
    const thread = yield* projections.getThread(threadId).pipe(Effect.orElseSucceed(() => null));
    const deepPlan =
      thread === null
        ? undefined
        : yield* deepPlanBinding({
            thread,
            modelSelection: thread.modelSelection,
            interactionMode: policy?.interactionMode ?? thread.interactionMode,
          }).pipe(Effect.orDie);
    const isSubagent = thread?.lineage.relationshipToParent === "subagent";
    const workspaceOnly = thread?.fetchWorker !== undefined;
    const readsPlanChat = thread?.fetchWorker?.deepPlanRunId !== undefined;
    const listsDeepPlanTools =
      thread !== null &&
      !isSubagent &&
      !workspaceOnly &&
      (yield* listsDeepPlanToolsUpfront(providerInstanceId));
    // Children work under their root chat's claims; reply topics coordinate as their source.
    const coordination =
      thread !== null && !workspaceOnly && (!isSubagent || thread.messageReply !== undefined);
    const capabilities: ReadonlyArray<McpCapability> = [
      ...(vault ? (["vault"] as const) : []),
      ...(deepPlan === undefined ? [] : (["deep-plan"] as const)),
      ...(readsPlanChat ? (["deep-plan-chat-read"] as const) : []),
      ...(listsDeepPlanTools ? (["deep-plan-tools"] as const) : []),
      "workspace",
    ];
    const credential: Partial<McpCredentialRequest> = {
      workspaceOnly,
      coordinationEnabled: coordination,
      ...(deepPlan === undefined
        ? {}
        : {
            deepPlan,
            workspaceContextThreadId:
              deepPlan.phase === "planning" ? deepPlan.runThreadId : threadId,
          }),
      ...(policy === undefined ? {} : { interactionMode: policy.interactionMode }),
      workspaceWriteEnabled:
        !workspaceOnly && thread !== null && allowsWorkspaceWrites(policy ?? thread, deepPlan),
      ...(policy?.projectMemoryMode === undefined
        ? {}
        : { projectMemoryEnabled: policy.projectMemoryMode === "project" }),
    };
    return {
      capabilities,
      credential,
      /** Whether a live credential still has exactly these grants. */
      matches: (live: McpThreadInvocationScope) =>
        (live.workspaceOnly === true) === workspaceOnly &&
        live.capabilities.has("vault") === vault &&
        live.capabilities.has("coordination") === coordination &&
        live.capabilities.has("deep-plan-chat-read") === readsPlanChat &&
        live.capabilities.has("deep-plan-tools") === listsDeepPlanTools &&
        sameDeepPlan(live.deepPlan ?? null, deepPlan ?? null),
    };
  });

  const resolveAccess = Effect.fn("BetterT3McpSessionPolicy.resolveAccess")(function* (
    threadId: ThreadId,
    providerInstanceId: ProviderInstanceId,
    policy: AccessPolicy | undefined,
  ) {
    const { tools: upstreamTools, ...access } = yield* upstream.agentAccessSettings(threadId);
    if (Option.isNone(serverSettings)) {
      return {
        ...access,
        vault: false,
        tools: upstreamTools ?? EMPTY_MCP_PROVIDER_SESSION_TOOLS,
      };
    }
    const own = yield* configuredAccess(
      serverSettings.value,
      threadId,
      providerInstanceId,
      policy,
    ).pipe(
      Effect.catch(() =>
        mcpSessions.read(threadId).pipe(
          // Servers and the vault can be withheld, but what is known to be off stays off.
          Effect.map((session) => ({
            vault: false,
            tools: agentTools(
              [],
              upstreamTools?.disabledSkills ?? session?.tools?.disabledSkills ?? [],
              [],
              session?.tools?.disabledServers,
            ),
          })),
        ),
      ),
    );
    return { ...access, ...own };
  });

  const withEnvironment = Effect.fn("BetterT3McpSessionPolicy.withEnvironment")(function* (
    threadId: ThreadId,
    tools: McpProviderSessionTools,
  ) {
    const expanded = yield* upstream.withEnvironmentReferences(threadId, tools);
    return expanded === tools
      ? tools
      : agentTools(
          expanded.servers,
          tools.disabledSkills,
          tools.legacyServers,
          tools.disabledServers,
        );
  });

  return {
    deepPlanBinding,
    withEnvironment,
    access: Effect.fn("BetterT3McpSessionPolicy.access")(function* (
      threadId: ThreadId,
      providerInstanceId: ProviderInstanceId,
    ) {
      const policy = yield* StartPolicy;
      const { vault, ...access } = yield* resolveAccess(threadId, providerInstanceId, policy);
      return { ...access, betterT3: yield* grant(threadId, providerInstanceId, policy, vault) };
    }),
    turnTools: Effect.fn("BetterT3McpSessionPolicy.turnTools")(function* (
      threadId: ThreadId,
      providerInstanceId: ProviderInstanceId,
      policy: AccessPolicy,
    ) {
      const { tools } = yield* resolveAccess(threadId, providerInstanceId, policy);
      return yield* withEnvironment(threadId, tools);
    }),
  };
});

/** The part of the policy a running session follows from turn to turn. */
export type BetterT3McpTurnPolicy = Pick<
  Effect.Success<ReturnType<typeof makeBetterT3McpSessionPolicy>>,
  "deepPlanBinding" | "turnTools"
>;
