import {
  DEFAULT_SERVER_SETTINGS,
  defaultInstanceIdForDriver,
  isProviderDriverKind,
  LM_STUDIO_BASE_URL,
  LmStudioSettings,
  normalizeAiEndpointBaseUrl,
  OpenAiCompatibleSettings,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  resolveProviderInstanceEnabled,
  type ServerSettings,
  ServerSettingsError,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  type LegacyOpenRouterCredential,
  prepareLegacyOpenRouterSettingsMigration,
} from "../openRouterLegacySettingsMigration.ts";
import { openAiCompatibleApiKeySecretName } from "../provider/openaiCompatible/OpenAiCompatibleCredentialStore.ts";
import { openRouterApiKeySecretName } from "../provider/openrouter/auth/OpenRouterCredentialStore.ts";
import {
  normalizePersistedSettingsCompatibility,
  persistedSettingsNeedsCompatibilityWrite,
} from "../serverSettingsCompatibility.ts";
import { mapSettingsSecrets } from "../settingsSecrets.ts";

export const BETTER_T3_ATOMIC_SETTINGS_KEYS: ReadonlyArray<string> = [
  "betterT3Environment",
  "projectChatSettings",
  "parallelPlanReviewModelSelection",
  "voice",
];

const decodeSettingsJson = Schema.decodeUnknownExit(fromLenientJson(Schema.Unknown));
const encodeSettingsJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

export interface SettingsFileUpgrade {
  /** The file as upstream's decoder should read it. */
  readonly text: string;
  readonly changed: boolean;
  readonly credentials: ReadonlyArray<LegacyOpenRouterCredential>;
}

export const NO_SETTINGS_FILE: SettingsFileUpgrade = { text: "", changed: false, credentials: [] };

/** Moves settings that older Better T3 builds wrote to their current keys. */
export function upgradeSettingsFile(text: string): SettingsFileUpgrade {
  const parsed = decodeSettingsJson(text);
  if (Exit.isFailure(parsed)) return { ...NO_SETTINGS_FILE, text };
  const openRouter = prepareLegacyOpenRouterSettingsMigration(parsed.value);
  return {
    text: encodeSettingsJson(normalizePersistedSettingsCompatibility(openRouter.settings)),
    changed: openRouter.changed || persistedSettingsNeedsCompatibilityWrite(parsed.value),
    credentials: openRouter.credentials,
  };
}

/** A value the secret store refused, or an environment variable, which only a save moves there. */
export function hasInlineSecrets(settings: ServerSettings): boolean {
  let found = false;
  mapSettingsSecrets(settings, (secret) => {
    if (secret.sensitive && !secret.redacted && secret.value.length > 0) found = true;
    return secret;
  });
  return found;
}

/** Legacy fields are never written again. The Better T3 switches are written even at their defaults. */
export function toStoredSettings(
  settings: ServerSettings,
  stripDefaults: (settings: ServerSettings) => unknown,
): object {
  const stripped = stripDefaults({
    ...settings,
    providers: DEFAULT_SERVER_SETTINGS.providers,
    bitbucket: DEFAULT_SERVER_SETTINGS.bitbucket,
  });
  return {
    ...(typeof stripped === "object" ? stripped : {}),
    betterT3Environment: settings.betterT3Environment,
  };
}

/** Older clients still write `providers` and `bitbucket`; their changes go to the current fields. */
export function projectLegacySettingsWrites(
  settings: ServerSettings,
  patch: ServerSettingsPatch,
): ServerSettings {
  const providerInstances = { ...settings.providerInstances };
  for (const [driver, change] of Object.entries(patch.providers ?? {})) {
    if (change === undefined || !isProviderDriverKind(driver)) continue;
    const instanceId = defaultInstanceIdForDriver(driver);
    const existing = providerInstances[instanceId];
    if (existing !== undefined && existing.driver !== driver) continue;
    const legacy = Object.entries(settings.providers).find(([key]) => key === driver)?.[1];
    if (legacy === undefined) continue;
    const config = existing?.config;
    const previous =
      config !== null && typeof config === "object" && !Array.isArray(config) ? config : {};
    const updates = Object.fromEntries(
      Object.entries(legacy).filter(([key]) => key !== "enabled" && Object.hasOwn(change, key)),
    );
    providerInstances[instanceId] = {
      ...existing,
      driver,
      ...(change.enabled === undefined ? {} : { enabled: change.enabled }),
      config: { ...previous, ...updates },
    };
  }
  return {
    ...settings,
    providerInstances,
    ...(patch.bitbucket === undefined
      ? {}
      : {
          sourceControlHosts: {
            ...settings.sourceControlHosts,
            bitbucket: { ...settings.sourceControlHosts.bitbucket, ...patch.bitbucket },
          },
        }),
  };
}

const decodeOpenAiCompatibleSettings = Schema.decodeUnknownEffect(OpenAiCompatibleSettings);
const decodeLmStudioSettings = Schema.decodeUnknownEffect(LmStudioSettings);
const decodeEndpointBaseUrl = Schema.decodeUnknownOption(
  Schema.Struct({ baseUrl: Schema.optionalKey(Schema.String) }),
);

function endpointBaseUrl(instance: ProviderInstanceConfig): string | undefined {
  const config = decodeEndpointBaseUrl(instance.config ?? {});
  if (Option.isNone(config)) return undefined;
  try {
    return normalizeAiEndpointBaseUrl(
      config.value.baseUrl ?? (instance.driver === "lmstudio" ? LM_STUDIO_BASE_URL : ""),
    );
  } catch {
    return undefined;
  }
}

export const normalizeAiEndpointInstances = Effect.fn(
  "ServerSettings.normalizeAiEndpointInstances",
)(function* (settings: ServerSettings) {
  const providerInstances = { ...settings.providerInstances };
  for (const [rawId, instance] of Object.entries(providerInstances)) {
    if (instance.driver !== "openaiCompatible" && instance.driver !== "lmstudio") continue;
    const { enabled: _enabled, ...config } = yield* (
      instance.driver === "lmstudio" ? decodeLmStudioSettings : decodeOpenAiCompatibleSettings
    )(instance.config ?? {}).pipe(
      Effect.mapError(
        (cause) =>
          new ServerSettingsError({
            settingsPath: "<memory>",
            operation: "normalize",
            providerInstanceId: rawId,
            cause,
          }),
      ),
    );
    providerInstances[ProviderInstanceId.make(rawId)] = {
      ...instance,
      enabled: resolveProviderInstanceEnabled(instance),
      config: { ...config, baseUrl: normalizeAiEndpointBaseUrl(config.baseUrl) },
    };
  }
  return { ...settings, providerInstances };
});

/** A key belongs to one address: it goes when the endpoint is removed or points somewhere else. */
export function endpointKeyRemovals(current: ServerSettings, next: ServerSettings) {
  return Object.entries(current.providerInstances).flatMap(([instanceId, instance]) => {
    if (!["openaiCompatible", "lmstudio", "fireworks"].includes(instance.driver)) return [];
    const replacement = next.providerInstances[ProviderInstanceId.make(instanceId)];
    if (
      replacement?.driver === instance.driver &&
      endpointBaseUrl(replacement) === endpointBaseUrl(instance)
    ) {
      return [];
    }
    return [
      {
        kind: "remove" as const,
        operation: "remove-stale-secret" as const,
        secretName: openAiCompatibleApiKeySecretName(instanceId),
        providerInstanceId: instanceId,
      },
    ];
  });
}

/** Changes the latest settings in one step. The change may fail or need services of its own. */
export type ModifySettings = <E, R>(
  modify: (current: ServerSettings) => Effect.Effect<ServerSettings, E, R>,
) => Effect.Effect<ServerSettings, E | ServerSettingsError, R>;

/** Runs a change through upstream's `update`, which only knows settings errors and no services. */
export const makeModifySettings =
  (
    update: (
      change: (current: ServerSettings) => Effect.Effect<ServerSettings, ServerSettingsError>,
    ) => Effect.Effect<ServerSettings, ServerSettingsError>,
  ): ModifySettings =>
  <E, R>(modify: (current: ServerSettings) => Effect.Effect<ServerSettings, E, R>) =>
    Effect.contextWith((context: Context.Context<R>) => {
      const failures = new Map<ServerSettingsError, E>();
      return update((current) =>
        modify(current).pipe(
          Effect.mapError((failure) => {
            const carrier = new ServerSettingsError({
              settingsPath: "<memory>",
              operation: "normalize",
              cause: failure,
            });
            failures.set(carrier, failure);
            return carrier;
          }),
          Effect.provideContext(context),
        ),
      ).pipe(
        Effect.mapError((error): E | ServerSettingsError =>
          failures.has(error) ? (failures.get(error) as E) : error,
        ),
      );
    });

const textEncoder = new TextEncoder();

export const make = (
  secretStore: ServerSecretStore.ServerSecretStore["Service"],
  settingsPath: string,
) => {
  const storeOpenRouterCredentials = Effect.fn("ServerSettings.persistLegacyOpenRouterCredentials")(
    function* (credentials: ReadonlyArray<LegacyOpenRouterCredential>) {
      for (const credential of credentials) {
        yield* secretStore
          .create(
            openRouterApiKeySecretName(credential.instanceId),
            textEncoder.encode(credential.apiKey),
          )
          .pipe(
            Effect.catch((cause) => {
              if (ServerSecretStore.isSecretAlreadyExistsError(cause)) return Effect.void;
              return Effect.fail(
                new ServerSettingsError({
                  settingsPath,
                  operation: "write-secret",
                  providerInstanceId: credential.instanceId,
                  cause,
                }),
              );
            }),
          );
      }
    },
  );

  const sanitizeOpenRouterInstances = Effect.fn(
    "ServerSettings.sanitizeOpenRouterProviderInstances",
  )(function* (settings: ServerSettings) {
    const migration = prepareLegacyOpenRouterSettingsMigration({
      providerInstances: settings.providerInstances,
    });
    if (!migration.changed) return settings;
    yield* storeOpenRouterCredentials(migration.credentials);
    if (
      migration.settings === null ||
      typeof migration.settings !== "object" ||
      Array.isArray(migration.settings) ||
      !("providerInstances" in migration.settings)
    ) {
      return settings;
    }
    return {
      ...settings,
      providerInstances: migration.settings
        .providerInstances as ServerSettings["providerInstances"],
    };
  });

  return {
    storeOpenRouterCredentials,
    /** Endpoint addresses in their stored form, and OpenRouter keys in the secret store. */
    normalizeProviders: (settings: ServerSettings) =>
      normalizeAiEndpointInstances(settings).pipe(Effect.flatMap(sanitizeOpenRouterInstances)),
    forgetRetiredBitbucketSecrets: (
      saved: ServerSettings,
      secretNames: Readonly<Record<string, string>>,
    ) =>
      Effect.forEach(
        Object.entries(secretNames).filter(([field]) => {
          const value = saved.sourceControlHosts.bitbucket?.[field];
          return value === undefined || value === "";
        }),
        ([, name]) =>
          secretStore
            .remove(name)
            .pipe(
              Effect.catch(() =>
                Effect.logWarning("failed to remove a retired Bitbucket credential"),
              ),
            ),
        { discard: true },
      ),
  };
};
