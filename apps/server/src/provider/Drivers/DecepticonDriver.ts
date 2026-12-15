import {
  ProviderDriverKind,
  type ResolvedProviderInstanceEnvironment,
  type ServerProvider,
  DecepticonSettings,
} from "@t3tools/contracts";
import type { AcpRegistrySettings } from "@t3tools/provider-acp-registry/settings";
import {
  AcpRegistryDriver,
  type AcpRegistryDriverEnv,
} from "@t3tools/provider-acp-registry/server";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

// Deliberate dedicated driverKind, approved per docs/internals/03_providers.md "Choose the
// integration shape": Decepticon is strictly ACP-conformant, so this driver adds no bespoke ACP
// behavior. It reuses the shared ACP runtime by delegating to the generic ACP Registry driver's
// local-command path, only renaming identity to "decepticon" and fixing the launch command.
const DRIVER_KIND = ProviderDriverKind.make("decepticon");
const DEFAULT_COMMAND_PATH = "decepticon-acp";
const LANGGRAPH_URL_ENV = "DECEPTICON_API_URL";
const decodeSettings = Schema.decodeSync(DecepticonSettings);

export type DecepticonDriverEnv = AcpRegistryDriverEnv;

export const DecepticonDriver: ProviderDriver<DecepticonSettings, DecepticonDriverEnv> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Decepticon",
    supportsMultipleInstances: true,
  },
  configSchema: DecepticonSettings,
  defaultConfig: () => decodeSettings({}),
  create: Effect.fn("DecepticonDriver.create")(function* (input) {
    const config = input.config;
    const langgraphUrl = config.langgraphUrl.trim();
    // The bridge reads the LangGraph endpoint from DECEPTICON_API_URL; expose it as an instance
    // environment variable so it reaches the spawned command and provider readiness checks alike.
    const environment: ResolvedProviderInstanceEnvironment =
      langgraphUrl.length === 0
        ? input.environment
        : [
            ...input.environment.filter((variable) => variable.name !== LANGGRAPH_URL_ENV),
            { name: LANGGRAPH_URL_ENV, value: langgraphUrl, sensitive: false },
          ];
    const registryConfig = {
      ...AcpRegistryDriver.defaultConfig(),
      source: "local" as const,
      enabled: input.enabled,
      commandPath: config.commandPath.trim() || DEFAULT_COMMAND_PATH,
      commandArgs: config.commandArgs,
      customModels: config.customModels,
    } satisfies AcpRegistrySettings;
    const instance = yield* AcpRegistryDriver.create({
      ...input,
      environment,
      config: registryConfig,
    });
    // The delegate stamps every snapshot with the acpRegistry driver kind; the registry rejects a
    // snapshot whose driver differs from the instance's, so rename it to match this driverKind.
    const withDriver = (provider: ServerProvider): ServerProvider => ({
      ...provider,
      driver: DRIVER_KIND,
    });
    return {
      ...instance,
      driverKind: DRIVER_KIND,
      continuationIdentity: defaultProviderContinuationIdentity({
        driverKind: DRIVER_KIND,
        instanceId: input.instanceId,
      }),
      snapshot: {
        ...instance.snapshot,
        getSnapshot: Effect.map(instance.snapshot.getSnapshot, withDriver),
        refresh: Effect.map(instance.snapshot.refresh, withDriver),
        streamChanges: Stream.map(instance.snapshot.streamChanges, withDriver),
      },
    } satisfies ProviderInstance;
  }),
};
