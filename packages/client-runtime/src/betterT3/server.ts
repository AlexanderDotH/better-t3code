import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Atom, type AtomRegistry } from "effect/reactivity";
import {
  type EnvironmentId,
  type ProjectId,
  type ProviderAuthConnectEvent,
  type ProviderAuthConnectInput,
  SERVER_SETTINGS_DEFAULTS_DIGEST,
  type ServerConfig,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { type EnvironmentRpcInput, requestGuarded, runStream } from "../rpc/client.ts";
import { createAiEndpointDiscoveryAtoms } from "../state/aiEndpoints.ts";
import { createProjectChatSettingsState } from "../state/projectChatSettings.ts";
import {
  type AtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  createRuntimeCommand,
  runStreamInEnvironment,
} from "../state/runtime.ts";

export interface ProviderAuthConnectStateTarget {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderAuthConnectInput["instanceId"];
}

const providerAuthConnectStateKey = (target: ProviderAuthConnectStateTarget): string =>
  JSON.stringify([target.environmentId, target.instanceId]);

const providerAuthCommandKey = (target: {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly instanceId: ProviderAuthConnectInput["instanceId"] };
}): string => `${target.environmentId}:${target.input.instanceId}`;

export function createBetterT3ServerAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, E>,
  options: {
    readonly configScheduler: AtomCommandScheduler;
    readonly configValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
    readonly sparseSettings: Effect.Effect<boolean | undefined>;
  },
) {
  const { configScheduler, configValueAtom, sparseSettings } = options;
  const providerAuthConnectConcurrency = {
    mode: "serial" as const,
    key: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: EnvironmentRpcInput<typeof WS_METHODS.serverProviderAuthConnect>;
    }) => providerAuthCommandKey(target),
  };
  const providerAuthDisconnectConcurrency = {
    mode: "serial" as const,
    key: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: EnvironmentRpcInput<typeof WS_METHODS.serverProviderAuthDisconnect>;
    }) => providerAuthCommandKey(target),
  };
  const providerAuthSetCredentialConcurrency = {
    mode: "serial" as const,
    key: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: EnvironmentRpcInput<typeof WS_METHODS.serverProviderAuthSetCredential>;
    }) => providerAuthCommandKey(target),
  };
  const providerAuthConnectEventFamily = Atom.family((key: string) =>
    Atom.make<ProviderAuthConnectEvent | null>(null).pipe(
      Atom.withLabel(`environment-data:server:provider-auth-connect-event:${key}`),
    ),
  );
  const providerAuthConnectEventAtom = (target: ProviderAuthConnectStateTarget) =>
    providerAuthConnectEventFamily(providerAuthConnectStateKey(target));
  const aiEndpointDiscovery = createAiEndpointDiscoveryAtoms(
    runtime,
    Atom.family((environmentId: EnvironmentId) =>
      Atom.make(
        (get) =>
          get(configValueAtom(environmentId))?.environment.capabilities.aiEndpointDiscovery ===
          true,
      ),
    ),
  );
  const connectProviderAuth = createRuntimeCommand(runtime, {
    label: "environment-data:server:provider-auth-connect",
    scheduler: configScheduler,
    concurrency: providerAuthConnectConcurrency,
    execute: (target, atomRegistry) => {
      const eventAtom = providerAuthConnectEventAtom({
        environmentId: target.environmentId,
        instanceId: target.input.instanceId,
      });
      atomRegistry.set(eventAtom, null);
      return runStreamInEnvironment(
        target.environmentId,
        runStream(WS_METHODS.serverProviderAuthConnect, target.input),
      ).pipe(
        Stream.tap((event) =>
          Effect.sync(() => {
            atomRegistry.set(eventAtom, event);
          }),
        ),
        Stream.runLast,
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new Cause.NoSuchElementError()),
            onSome: Effect.succeed,
          }),
        ),
      );
    },
  });
  const projectMemoryView = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:project-memory:view",
    tag: WS_METHODS.projectMemoryView,
    staleTimeMs: 0,
  });
  const refreshProjectMemory = (
    target: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly projectId: ProjectId };
    },
    atomRegistry: AtomRegistry.AtomRegistry,
  ) =>
    Effect.sync(() => {
      atomRegistry.refresh(
        projectMemoryView({
          environmentId: target.environmentId,
          input: { projectId: target.input.projectId },
        }),
      );
    });
  const projectMemoryConcurrency = {
    mode: "singleFlight" as const,
    key: ({
      environmentId,
      input,
    }: {
      readonly environmentId: string;
      readonly input: { readonly projectId: ProjectId };
    }) => `${environmentId}:${input.projectId}`,
  };

  // Runs outside the config lane: `createProjectChatSettingsState` holds it while it writes.
  const updateSettingsUnqueued = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:server:update-settings",
    tag: WS_METHODS.serverUpdateSettings,
    execute: Effect.fnUntraced(function* (input) {
      const requestSparse =
        input.sparseResult ?? ((yield* sparseSettings) === true ? true : undefined);
      return yield* requestGuarded(
        WS_METHODS.serverUpdateSettings,
        requestSparse === true
          ? {
              ...input,
              sparseResult: true,
              settingsDefaultsDigest:
                input.settingsDefaultsDigest ?? SERVER_SETTINGS_DEFAULTS_DIGEST,
            }
          : input,
      );
    }),
  });
  const projectChatSettings = createProjectChatSettingsState({
    configValueAtom,
    updateSettings: updateSettingsUnqueued,
    scheduler: configScheduler,
  });

  return {
    ...projectChatSettings,
    projectMemoryView,
    adoptMcpServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:adopt-mcp-server",
      tag: WS_METHODS.toolsAdoptMcpServer,
    }),
    shareSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:share-skill",
      tag: WS_METHODS.skillsShare,
    }),
    resourceProtection: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:server:resource-protection",
      tag: WS_METHODS.subscribeResourceProtection,
      idleTtlMs: 0,
    }),
    connectProviderAuth,
    providerAuthConnectEventAtom,
    ...aiEndpointDiscovery,
    setProviderAuthCredential: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:provider-auth-set-credential",
      tag: WS_METHODS.serverProviderAuthSetCredential,
      scheduler: configScheduler,
      concurrency: providerAuthSetCredentialConcurrency,
      onSuccess: ({ environmentId, input }, atomRegistry) =>
        Effect.sync(() => {
          atomRegistry.set(
            providerAuthConnectEventAtom({ environmentId, instanceId: input.instanceId }),
            null,
          );
        }),
    }),
    disconnectProviderAuth: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:provider-auth-disconnect",
      tag: WS_METHODS.serverProviderAuthDisconnect,
      scheduler: configScheduler,
      concurrency: providerAuthDisconnectConcurrency,
      onSuccess: ({ environmentId, input }, atomRegistry) =>
        Effect.sync(() => {
          atomRegistry.set(
            providerAuthConnectEventAtom({ environmentId, instanceId: input.instanceId }),
            null,
          );
        }),
    }),
    compactThread: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:provider:compact-thread",
      tag: WS_METHODS.providerCompactThread,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) => `${environmentId}:${input.threadId}`,
      },
    }),
    updateProjectMemorySettings: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-memory:update-settings",
      tag: WS_METHODS.projectMemoryUpdateSettings,
      concurrency: projectMemoryConcurrency,
      onSuccess: refreshProjectMemory,
    }),
    replaceProjectMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-memory:replace",
      tag: WS_METHODS.projectMemoryReplace,
      concurrency: projectMemoryConcurrency,
      onSuccess: refreshProjectMemory,
    }),
    importProjectMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-memory:import",
      tag: WS_METHODS.projectMemoryImport,
      concurrency: projectMemoryConcurrency,
      onSuccess: refreshProjectMemory,
    }),
    clearProjectMemory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-memory:clear",
      tag: WS_METHODS.projectMemoryClear,
      concurrency: projectMemoryConcurrency,
      onSuccess: refreshProjectMemory,
    }),
    createAssemblyAiStreamingToken: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:create-assembly-ai-streaming-token",
      tag: WS_METHODS.serverCreateAssemblyAiStreamingToken,
    }),
    getVoiceModelRanking: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:get-voice-model-ranking",
      tag: WS_METHODS.serverGetVoiceModelRanking,
    }),
    startSpeechStreamingSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:start-streaming-session",
      tag: WS_METHODS.speechStartStreamingSession,
    }),
    pushSpeechStreamingAudio: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:push-streaming-audio",
      tag: WS_METHODS.speechPushStreamingAudio,
    }),
    finishSpeechStreamingSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:finish-streaming-session",
      tag: WS_METHODS.speechFinishStreamingSession,
    }),
    cancelSpeechStreamingSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:cancel-streaming-session",
      tag: WS_METHODS.speechCancelStreamingSession,
    }),
    getProjectSpeechProfile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:get-project-profile",
      tag: WS_METHODS.speechGetProjectProfile,
    }),
    listProjectSpeechProfiles: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:list-project-profiles",
      tag: WS_METHODS.speechListProjectProfiles,
    }),
    projectSpeechProfileQuery: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:speech:project-profile-query",
      tag: WS_METHODS.speechGetProjectProfile,
    }),
    learnedSpeechVocabularyQuery: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:speech:learned-vocabulary-query",
      tag: WS_METHODS.speechGetLearnedVocabulary,
      staleTimeMs: 0,
    }),
    clearLearnedSpeechVocabulary: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:clear-learned-vocabulary",
      tag: WS_METHODS.speechClearLearnedVocabulary,
    }),
    indexProjectSpeechProfile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:index-project",
      tag: WS_METHODS.speechIndexProject,
      concurrency: {
        mode: "singleFlight",
        key: ({ environmentId, input }) => `${environmentId}:${input.projectId}`,
      },
    }),
    createBasicProjectSpeechProfile: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:create-basic-project-profile",
      tag: WS_METHODS.speechCreateBasicProjectProfile,
    }),
    translateSpeechTranscript: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:translate-transcript",
      tag: WS_METHODS.speechTranslateTranscript,
    }),
    processSpeechDictation: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:process-dictation",
      tag: WS_METHODS.speechProcessDictation,
    }),
    listAssemblyAiModels: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:speech:list-assembly-ai-models",
      tag: WS_METHODS.speechListAssemblyAiModels,
    }),
    assemblyAiModelsQuery: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:speech:assembly-ai-models-query",
      tag: WS_METHODS.speechListAssemblyAiModels,
      staleTimeMs: 0,
    }),
    improvePrompt: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:prompt:improve",
      tag: WS_METHODS.promptImprove,
    }),
    getDeepPlanRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:deep-plan:get-run",
      tag: WS_METHODS.deepPlanGetRun,
    }),
    reviewPlanParallelism: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:plan:review-parallelism",
      tag: WS_METHODS.planReviewParallelism,
    }),
  };
}
