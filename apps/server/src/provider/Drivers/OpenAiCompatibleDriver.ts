import {
  FireworksSettings,
  LmStudioSettings,
  OpenAiCompatibleSettings,
  ProviderDriverKind,
} from "@t3tools/contracts";
import {
  makeAlreadyLocalProviderHistorySync,
  makeInstanceHistorySyncSource,
  NO_PROVIDER_HISTORY_SYNC_CAPABILITIES,
} from "@t3tools/provider-core/server/ProviderHistorySync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { HttpClient } from "effect/http";

import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import { McpConfigEngine } from "../../mcp/McpConfigEngine.ts";
import { make as makeProcessRunner } from "../../processRunner.ts";
import { SubagentResourceGovernor } from "../../resourceProtection/SubagentResourceGovernor.ts";
import { makeOpenAiCompatibleTextGeneration } from "../../textGeneration/OpenAiCompatibleTextGeneration.ts";
import { ProviderDriverError } from "../Errors.ts";
import { makeFireworksUsageLimitsReader } from "../fireworksUsageLimits.ts";
import { nativeHarnessCommandEnvironment } from "../nativeHarness/NativeHarnessTools.ts";
import { makeNativeProviderHarness } from "../nativeHarness/NativeProviderHarness.ts";
import { makeNativeProviderMcpToolBridge } from "../nativeHarness/NativeProviderMcpToolBridge.ts";
import { makeSharedNativeProviderTurnAdmission } from "../nativeHarness/NativeProviderTurnAdmission.ts";
import { makeOpenAiCompatibleAdapter } from "../openaiCompatible/OpenAiCompatibleAdapter.ts";
import { makeOpenAiCompatibleAuthentication } from "../openaiCompatible/OpenAiCompatibleAuthentication.ts";
import { makeOpenAiCompatibleCredentialStore } from "../openaiCompatible/OpenAiCompatibleCredentialStore.ts";
import {
  OPENAI_COMPATIBLE_PROFILES,
  type OpenAiCompatibleProfile,
} from "../openaiCompatible/OpenAiCompatibleProfile.ts";
import {
  checkOpenAiCompatibleProviderStatus,
  makePendingOpenAiCompatibleProvider,
} from "../openaiCompatible/OpenAiCompatibleProvider.ts";
import {
  makeOpenAiCompatibleTransport,
  OpenAiCompatibleAuthenticationError,
} from "../openaiCompatible/OpenAiCompatibleTransport.ts";
import type { OpenAiDriverEnv } from "./OpenAiDriver.ts";

export type OpenAiCompatibleDriverEnv = OpenAiDriverEnv;

type EndpointConfig = FireworksSettings &
  Partial<Pick<OpenAiCompatibleSettings, "baseUrl" | "protocol">>;

function makeOpenAiCompatibleDriver<Config extends EndpointConfig>(input: {
  readonly profile: OpenAiCompatibleProfile;
  readonly configSchema: Schema.Codec<Config, unknown>;
}): ProviderDriver<Config, OpenAiCompatibleDriverEnv> {
  const { profile } = input;
  const driverKind = ProviderDriverKind.make(profile.driverKind);
  const decodeSettings = Schema.decodeSync(input.configSchema);
  const maintenance = makeManualOnlyProviderMaintenanceCapabilities({
    provider: driverKind,
    packageName: null,
  });

  return {
    driverKind,
    metadata: { displayName: profile.displayName, supportsMultipleInstances: true },
    configSchema: input.configSchema,
    defaultConfig: () => decodeSettings({}),
    create: Effect.fn("OpenAiCompatibleDriver.create")(
      function* ({ instanceId, displayName, accentColor, environment, enabled, config }) {
        const httpClient = yield* HttpClient.HttpClient;
        const resourceGovernor = yield* SubagentResourceGovernor;
        const mcpConfigEngine = yield* McpConfigEngine;
        const toolEnvironment = nativeHarnessCommandEnvironment(
          yield* mergeProviderInstanceEnvironment(environment, yield* HostProcess.Environment),
        );
        const endpointConfig: OpenAiCompatibleSettings = profile.fixedBaseUrl
          ? { ...config, baseUrl: profile.fixedBaseUrl, protocol: "chat-completions" }
          : {
              ...config,
              baseUrl: config.baseUrl ?? "",
              protocol: config.protocol ?? "chat-completions",
            };
        const effectiveConfig = { ...endpointConfig, enabled };
        const credentialStore = yield* makeOpenAiCompatibleCredentialStore({
          instanceId,
          baseUrl: endpointConfig.baseUrl,
          environment,
          ...(profile.apiKeyEnvironmentVariable === undefined
            ? {}
            : { apiKeyEnvironmentVariable: profile.apiKeyEnvironmentVariable }),
        });
        const transport = yield* makeOpenAiCompatibleTransport({
          baseUrl: credentialStore.baseUrl,
          protocol: endpointConfig.protocol,
          profile,
          resolveApiKey: credentialStore.resolve.pipe(
            Effect.map(Option.map((credential) => credential.apiKey)),
            Effect.mapError(
              () =>
                new OpenAiCompatibleAuthenticationError({
                  message: "The endpoint API key could not be read from secure storage.",
                }),
            ),
          ),
        });
        const processRunner = yield* makeProcessRunner();
        const mcpTools = yield* makeNativeProviderMcpToolBridge({
          instanceId,
          environment: toolEnvironment,
          resolveActiveServers: mcpConfigEngine.resolveActiveServers,
        });
        const harness = yield* makeNativeProviderHarness(processRunner, {
          extensionForThread: mcpTools.extensionForThread,
          releaseThread: mcpTools.releaseThread,
        });
        const adapter = yield* makeOpenAiCompatibleAdapter(effectiveConfig, {
          driverKind: profile.driverKind,
          instanceId,
          environment: toolEnvironment,
          transport,
          harness,
          admission: makeSharedNativeProviderTurnAdmission({
            provider: driverKind,
            governor: resourceGovernor,
          }),
          resolveMcpServers: ({ cwd }) =>
            mcpConfigEngine
              .resolveActiveServers({ cwd, providerInstanceId: instanceId })
              .pipe(Effect.mapError((cause) => ({ detail: cause.detail }))),
        });
        const continuationIdentity = defaultProviderContinuationIdentity({
          driverKind,
          instanceId,
        });
        const stampIdentity = withInstanceIdentity({
          instanceId,
          driverKind,
          displayName,
          accentColor,
          continuationGroupKey: continuationIdentity.continuationKey,
        });
        const checkStatus = checkOpenAiCompatibleProviderStatus(effectiveConfig, {
          displayName: profile.displayName,
          profile,
          resolveCredential: credentialStore.resolve,
          listModels: transport.listModels,
        });
        const checkUsageLimits =
          profile.planUsage === undefined || !enabled
            ? undefined
            : yield* makeFireworksUsageLimitsReader({
                resolveApiKey: credentialStore.resolve.pipe(
                  Effect.map(Option.map((credential) => credential.apiKey)),
                ),
              });
        const snapshot = yield* makeManagedServerProvider({
          resolveMaintenance: () => Effect.succeed(maintenance),
          getSettings: Effect.succeed(effectiveConfig),
          streamSettings: Stream.empty,
          haveSettingsChanged: () => false,
          initialSnapshot: (settings) =>
            makePendingOpenAiCompatibleProvider(settings, profile.displayName, profile).pipe(
              Effect.map(stampIdentity),
            ),
          checkProvider: (checkUsageLimits === undefined
            ? checkStatus
            : Effect.all([checkStatus, checkUsageLimits], { concurrency: "unbounded" }).pipe(
                // A key the service rejected has no plan to read, and its bars would outlive it.
                Effect.map(([provider, usageLimits]) =>
                  provider.auth.status === "unauthenticated"
                    ? provider
                    : { ...provider, usageLimits },
                ),
              )
          ).pipe(Effect.map(stampIdentity)),
          ...(checkUsageLimits === undefined
            ? {}
            : { checkUsageLimits, recoverUsageOnInterval: true }),
        });
        const authentication = makeOpenAiCompatibleAuthentication({
          scope: yield* Scope.Scope,
          instanceId,
          credentialStore,
          profile,
          validateCredential: (apiKey) =>
            makeOpenAiCompatibleTransport({
              baseUrl: credentialStore.baseUrl,
              profile,
              resolveApiKey: Effect.succeedSome(apiKey),
            }).pipe(
              Effect.flatMap((candidate) => candidate.listModels),
              Effect.provideService(HttpClient.HttpClient, httpClient),
            ),
          stopAll: adapter.stopAll(),
          refreshSnapshot: snapshot.refresh,
        });

        return {
          instanceId,
          driverKind,
          continuationIdentity,
          displayName,
          accentColor,
          enabled,
          snapshot,
          refreshModels: () => snapshot.refresh.pipe(Effect.asVoid),
          orchestrationAdapter: adapter,
          historySync: makeAlreadyLocalProviderHistorySync({
            source: makeInstanceHistorySyncSource({
              driverKind: driverKind,
              instanceId,
              continuationKey: continuationIdentity.continuationKey,
              displayName: displayName ?? profile.displayName,
              capabilities: NO_PROVIDER_HISTORY_SYNC_CAPABILITIES,
            }),
            reason: "Conversation history is already stored by T3 Code.",
          }),
          textGeneration: makeOpenAiCompatibleTextGeneration(effectiveConfig, {
            driverKind: profile.driverKind,
            instanceId,
            transport,
          }),
          authentication,
        } satisfies ProviderInstance;
      },
      (effect, { instanceId }) =>
        effect.pipe(
          Effect.mapError(
            (cause) =>
              new ProviderDriverError({
                driver: driverKind,
                instanceId,
                detail: `Failed to build ${profile.displayName} provider instance.`,
                cause,
              }),
          ),
        ),
    ),
  };
}

export const OpenAiCompatibleDriver = makeOpenAiCompatibleDriver({
  profile: OPENAI_COMPATIBLE_PROFILES.openaiCompatible,
  configSchema: OpenAiCompatibleSettings,
});

export const LmStudioDriver = makeOpenAiCompatibleDriver({
  profile: OPENAI_COMPATIBLE_PROFILES.lmstudio,
  configSchema: LmStudioSettings,
});

export const FireworksDriver = makeOpenAiCompatibleDriver({
  profile: OPENAI_COMPATIBLE_PROFILES.fireworks,
  configSchema: FireworksSettings,
});
