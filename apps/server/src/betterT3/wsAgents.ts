import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
  ProviderAuthOperationError,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import { DeepPlanWorkflow } from "../deepPlanning/DeepPlanWorkflow.ts";
import { makeHarnessChatSync } from "../harnessChatSync.ts";
import { compactThread } from "../orchestration-v2/BetterT3Runtime.ts";
import * as ThreadAiSearch from "../orchestration-v2/ThreadAiSearch.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PlanParallelismReview from "../plan/PlanParallelismReview.ts";
import { subscribeCodexAuthCallback } from "../provider/CodexAuthCallback.ts";
import { AiEndpointDiscovery } from "../provider/discovery/AiEndpointDiscovery.ts";
import * as VoiceModelRanking from "../provider/modelRanking/VoiceModelRanking.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { SubagentResourceGovernor } from "../resourceProtection/SubagentResourceGovernor.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AssemblyAiDictation } from "../speech/AssemblyAiDictation.ts";
import * as AssemblyAiStreamingSessions from "../speech/AssemblyAiStreamingSessions.ts";
import * as ProjectSpeechProfiles from "../speech/ProjectSpeechProfiles.ts";
import * as ProjectTextTransforms from "../speech/ProjectTextTransforms.ts";
import { makeT3ChatImport } from "../t3ChatImport.ts";
import { pickWsRpcGroup } from "./wsRpcGroup.ts";
import { BETTER_T3_AGENT_WS_RPC_TAGS } from "./wsTags.ts";

const AgentWsRpcGroup = pickWsRpcGroup(BETTER_T3_AGENT_WS_RPC_TAGS);

export const layerAgentWsRpc = (options: { readonly acceptsDeepPlan: boolean }) =>
  AgentWsRpcGroup.toLayer(
    Effect.gen(function* () {
      const { acceptsDeepPlan } = options;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const threadAiSearch = yield* ThreadAiSearch.ThreadAiSearch;
      const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
      const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;
      const hostPowerMonitor = yield* HostPowerMonitor.HostPowerMonitor;
      const aiEndpointDiscovery = yield* AiEndpointDiscovery;
      const projectSpeechProfiles = yield* ProjectSpeechProfiles.make;
      const projectTextTransforms = yield* ProjectTextTransforms.make;
      const assemblyAiDictation = yield* AssemblyAiDictation;
      const voiceModelRanking = yield* VoiceModelRanking.VoiceModelRanking;
      const deepPlanWorkflow = yield* DeepPlanWorkflow;
      const planParallelismReview = yield* PlanParallelismReview.PlanParallelismReview;
      const t3ChatImport = yield* makeT3ChatImport();
      const harnessChatSync = yield* makeHarnessChatSync();
      const assemblyAiStreamingSessions = yield* AssemblyAiStreamingSessions.make();
      const resourceProtection = yield* SubagentResourceGovernor;

      return AgentWsRpcGroup.of({
        [WS_METHODS.serverDiscoverAiEndpoints]: (input) => aiEndpointDiscovery.discover(input),
        [WS_METHODS.codexAuthCallbackSubscribe]: (input) => subscribeCodexAuthCallback(input),
        [WS_METHODS.serverProviderAuthConnect]: (input) =>
          Stream.unwrap(
            providerInstances.getInstance(input.instanceId).pipe(
              Effect.map((instance) => {
                if (!instance) {
                  return Stream.fail(
                    new ProviderAuthOperationError({
                      instanceId: input.instanceId,
                      operation: "connect",
                      code: "provider-not-found",
                      reason: `Provider instance '${input.instanceId}' was not found.`,
                      retryable: false,
                    }),
                  );
                }
                const authentication = instance.authentication;
                if (authentication?.connect === undefined) {
                  return Stream.fail(
                    new ProviderAuthOperationError({
                      instanceId: input.instanceId,
                      operation: "connect",
                      code: "auth-unsupported",
                      reason: `Provider instance '${input.instanceId}' does not support account connection.`,
                      retryable: false,
                    }),
                  );
                }
                return authentication
                  .connect(input)
                  .pipe(
                    Stream.tap((event) =>
                      event.type === "connected"
                        ? providerRegistry
                            .refreshInstance(input.instanceId)
                            .pipe(Effect.asVoid, Effect.ignore)
                        : Effect.void,
                    ),
                  );
              }),
            ),
          ),
        [WS_METHODS.serverProviderAuthSetCredential]: (input) =>
          providerInstances.getInstance(input.instanceId).pipe(
            Effect.flatMap((instance) => {
              if (!instance) {
                return new ProviderAuthOperationError({
                  instanceId: input.instanceId,
                  operation: "set-credential",
                  code: "provider-not-found",
                  reason: `Provider instance '${input.instanceId}' was not found.`,
                  retryable: false,
                });
              }
              const authentication = instance.authentication;
              if (authentication?.setCredential === undefined) {
                return new ProviderAuthOperationError({
                  instanceId: input.instanceId,
                  operation: "set-credential",
                  code: "auth-unsupported",
                  reason: `Provider instance '${input.instanceId}' does not support API-key authentication.`,
                  retryable: false,
                });
              }
              return authentication.setCredential(input);
            }),
            Effect.tap(() =>
              providerRegistry.refreshInstance(input.instanceId).pipe(Effect.ignore),
            ),
          ),
        [WS_METHODS.serverProviderAuthDisconnect]: (input) =>
          providerInstances.getInstance(input.instanceId).pipe(
            Effect.flatMap((instance) => {
              if (!instance) {
                return new ProviderAuthOperationError({
                  instanceId: input.instanceId,
                  operation: "disconnect",
                  code: "provider-not-found",
                  reason: `Provider instance '${input.instanceId}' was not found.`,
                  retryable: false,
                });
              }
              const authentication = instance.authentication;
              if (authentication?.disconnect === undefined) {
                return new ProviderAuthOperationError({
                  instanceId: input.instanceId,
                  operation: "disconnect",
                  code: "auth-unsupported",
                  reason: `Provider instance '${input.instanceId}' does not support account disconnection.`,
                  retryable: false,
                });
              }
              return authentication.disconnect(input);
            }),
            Effect.tap(() =>
              providerRegistry.refreshInstance(input.instanceId).pipe(Effect.ignore),
            ),
          ),
        [WS_METHODS.providerCompactThread]: ({ threadId }) => compactThread(threadId),
        [WS_METHODS.serverCreateAssemblyAiStreamingToken]: (input) =>
          assemblyAiDictation.createStreamingConfiguration(input),
        [WS_METHODS.serverReportHostPowerState]: (input) => hostPowerMonitor.report(input),
        [WS_METHODS.serverGetBackgroundPolicy]: (_input) => backgroundPolicy.snapshot,
        [WS_METHODS.serverGetVoiceModelRanking]: (input) =>
          voiceModelRanking.get({ refresh: input.refresh }),
        [WS_METHODS.speechStartStreamingSession]: (input) =>
          assemblyAiStreamingSessions.start(input),
        [WS_METHODS.speechPushStreamingAudio]: (input) => assemblyAiStreamingSessions.push(input),
        [WS_METHODS.speechFinishStreamingSession]: (input) =>
          assemblyAiStreamingSessions.finish(input),
        [WS_METHODS.speechCancelStreamingSession]: (input) =>
          assemblyAiStreamingSessions.cancel(input),
        [WS_METHODS.speechGetProjectProfile]: ({ projectId }) =>
          projectSpeechProfiles.get(projectId).pipe(Effect.map(Option.getOrNull)),
        [WS_METHODS.speechListProjectProfiles]: (_input) =>
          projectSpeechProfiles.list().pipe(Effect.map((profiles) => ({ profiles }))),
        [WS_METHODS.speechGetLearnedVocabulary]: ({ projectId }) =>
          projectSpeechProfiles.getLearnedVocabulary(projectId),
        [WS_METHODS.speechClearLearnedVocabulary]: ({ projectId }) =>
          projectSpeechProfiles.clearLearnedVocabulary(projectId),
        [WS_METHODS.speechIndexProject]: ({ projectId }) => projectSpeechProfiles.index(projectId),
        [WS_METHODS.speechCreateBasicProjectProfile]: ({ projectId }) =>
          projectSpeechProfiles.createBasic(projectId),
        [WS_METHODS.speechTranslateTranscript]: (input) =>
          projectTextTransforms.translateTranscript(input),
        [WS_METHODS.speechProcessDictation]: (input) => assemblyAiDictation.process(input),
        [WS_METHODS.speechListAssemblyAiModels]: () =>
          assemblyAiDictation.listModels().pipe(Effect.map((models) => ({ models }))),
        [WS_METHODS.promptImprove]: (input) => projectTextTransforms.improvePrompt(input),
        [WS_METHODS.deepPlanGetRun]: (input) =>
          acceptsDeepPlan ? deepPlanWorkflow.getRun(input) : Effect.succeed(null),
        [WS_METHODS.planReviewParallelism]: (input) => planParallelismReview.review(input),
        [WS_METHODS.chatImportDiscover]: (_input) => t3ChatImport.discover,
        [WS_METHODS.chatImportRun]: (input) => t3ChatImport.importSource(input),
        [WS_METHODS.harnessChatSyncSources]: (_input) => harnessChatSync.sources,
        [WS_METHODS.harnessChatSyncList]: (input) => harnessChatSync.list(input),
        [WS_METHODS.harnessChatSyncRun]: (input) => harnessChatSync.run(input),
        [WS_METHODS.harnessChatSyncStatus]: (input) => harnessChatSync.status(input),
        [ORCHESTRATION_V2_WS_METHODS.getInlineReplyPage]: (input) =>
          threadManagement.getInlineReplyPage(input).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationV2GetThreadProjectionError({
                  threadId: input.threadId,
                  message: "Failed to load inline replies",
                  cause,
                }),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.subscribeInlineReplies]: (input) =>
          threadManagement.subscribeInlineReplies(input).pipe(
            Stream.mapError(
              (cause) =>
                new OrchestrationV2GetThreadProjectionError({
                  threadId: input.threadId,
                  message: "Failed to stream inline replies",
                  cause,
                }),
            ),
          ),
        [WS_METHODS.subscribeBackgroundPolicy]: () =>
          Stream.concat(
            Stream.fromEffect(backgroundPolicy.snapshot),
            Stream.merge(
              hostPowerMonitor.streamChanges.pipe(Stream.map(() => undefined)),
              serverSettings.streamChanges.pipe(Stream.map(() => undefined)),
            ).pipe(Stream.mapEffect(() => backgroundPolicy.snapshot)),
          ),
        [WS_METHODS.subscribeResourceProtection]: () =>
          Stream.unwrap(
            Effect.map(resourceProtection.subscribe, ({ latest, changes }) =>
              Stream.concat(Stream.make(latest), changes),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.aiSearchThreads]: (input) =>
          threadAiSearch.searchStream(input),
      });
    }),
  );
