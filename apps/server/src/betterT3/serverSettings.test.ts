import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type ManagedPolicyDocument,
  McpServerId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveBetterT3FeatureFlag,
  resolveChatVisualModeRecord,
  resolveProviderInstanceEnabled,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { sourceControlHostSecretName } from "../sourceControl/sourceControlHostSecrets.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { openRouterApiKeySecretName } from "../provider/openrouter/auth/OpenRouterCredentialStore.ts";
import { openAiCompatibleApiKeySecretName } from "../provider/openaiCompatible/OpenAiCompatibleCredentialStore.ts";
import { redactServerSettingsForClient, ServerSettingsService } from "../serverSettings.ts";

const decodeServerSettings = Schema.decodeUnknownEffect(ServerSettings);
const decodeServerSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings));
const decodeServerSettingsPatch = Schema.decodeUnknownEffect(ServerSettingsPatch);

const layerServerSettings = (policy?: ManagedPolicyDocument) =>
  ServerSettingsModule.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ManagedPolicy.layerTest(policy)),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "t3code-server-settings-test-",
        }),
      ),
    ),
  );

const layerServerSettingsWithSecrets = () =>
  ServerSettingsModule.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ManagedPolicy.layerTest()),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "t3code-server-settings-test-",
        }),
      ),
    ),
  );

const layerFailingSecretStore = (cause: ServerSecretStore.SecretStoreError) =>
  Layer.succeed(
    ServerSecretStore.ServerSecretStore,
    ServerSecretStore.ServerSecretStore.of({
      get: () => Effect.fail(cause),
      set: () => Effect.void,
      create: () => Effect.void,
      getOrCreateRandom: () => Effect.succeed(new Uint8Array()),
      remove: () => Effect.void,
    }),
  );

const makeCreateFailingSecretStoreLayer = (cause: ServerSecretStore.SecretStoreError) =>
  Layer.succeed(
    ServerSecretStore.ServerSecretStore,
    ServerSecretStore.ServerSecretStore.of({
      get: () => Effect.succeedNone,
      set: () => Effect.void,
      create: () => Effect.fail(cause),
      getOrCreateRandom: () => Effect.succeed(new Uint8Array()),
      remove: () => Effect.void,
    }),
  );

function driverEnabled(settings: ServerSettings, driver: string): boolean {
  return resolveProviderInstanceEnabled(
    settings.providerInstances[ProviderInstanceId.make(driver)] ?? {
      driver: ProviderDriverKind.make(driver),
      config: {},
    },
  );
}

const recordProviderUsage = (provider: string, instanceId: string | null = provider) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_thread_sessions (
        thread_id,
        status,
        provider_name,
        provider_instance_id,
        updated_at
      )
      VALUES (
        ${`thread-${instanceId ?? provider}`},
        ${"ready"},
        ${provider},
        ${instanceId},
        ${"2026-08-25T00:00:00.000Z"}
      )
    `;
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("server settings", (it) => {
  it.effect("preserves context when reading a provider environment secret fails", () => {
    const platformCause = PlatformError.systemError({
      _tag: "PermissionDenied",
      module: "FileSystem",
      method: "readFile",
      pathOrDescriptor: "provider environment secret",
      description: "Secret backend unavailable.",
    });
    const cause = new ServerSecretStore.SecretStoreReadError({
      resource: "provider environment secret",
      cause: platformCause,
    });
    const configLayer = Layer.fresh(
      ServerConfig.layerTest(process.cwd(), {
        prefix: "t3code-server-settings-secret-failure-test-",
      }),
    );
    const settingsLayer = ServerSettingsModule.layer.pipe(
      Layer.provideMerge(ManagedPolicy.layerTest()),
      Layer.provide(layerFailingSecretStore(cause)),
      Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
      Layer.provideMerge(configLayer),
    );

    return Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"providerInstances":{"codex_personal":{"driver":"codex","environment":[{"name":"OPENROUTER_API_KEY","value":"","sensitive":true,"valueRedacted":true}],"config":{}}}}',
      );

      const error = yield* Effect.flip(serverSettings.getSettings);

      assert.deepInclude(error, {
        _tag: "ServerSettingsError",
        operation: "read-secret",
        providerInstanceId: "codex_personal",
        environmentVariable: "OPENROUTER_API_KEY",
      });
      assert.strictEqual(error.cause, cause);
      assert.notInclude(error.message, cause.message);
    }).pipe(Effect.provide(settingsLayer));
  });

  it.effect("identifies provider history query failures", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const sql = yield* SqlClient.SqlClient;
      yield* fileSystem.writeFileString(serverConfig.settingsPath, '{"providers":{}}');
      yield* sql`DROP TABLE projection_thread_sessions`;

      const error = yield* Effect.flip(serverSettings.getSettings);

      assert.deepInclude(error, {
        _tag: "ServerSettingsError",
        operation: "read-provider-history",
        settingsPath: serverConfig.settingsPath,
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("decodes nested settings patches", () =>
    Effect.gen(function* () {
      const legacySettings = yield* decodeServerSettings({});
      assert.deepEqual(
        legacySettings.speechTranscription,
        DEFAULT_SERVER_SETTINGS.speechTranscription,
      );
      assert.equal(legacySettings.voiceTranslationModelSelection, null);

      assert.deepEqual(
        yield* decodeServerSettingsPatch({ providers: { codex: { binaryPath: "/tmp/codex" } } }),
        {
          providers: { codex: { binaryPath: "/tmp/codex" } },
        },
      );

      assert.deepEqual(
        yield* decodeServerSettingsPatch({
          textGenerationModelSelection: {
            options: [{ id: "fastMode", value: false }],
          },
        }),
        {
          textGenerationModelSelection: {
            options: [{ id: "fastMode", value: false }],
          },
        },
      );

      assert.deepEqual(
        yield* decodeServerSettingsPatch({
          projectThreadPreviewSyncRecord: {
            count: 6,
            updatedAt: 1_777_000_001_000,
            updateId: "device-b:replacement",
          },
        }),
        {
          projectThreadPreviewSyncRecord: {
            count: 6,
            updatedAt: 1_777_000_001_000,
            updateId: "device-b:replacement",
          },
        },
      );
    }),
  );

  it.effect("maps the former persisted streaming key unless the current key is present", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;

      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"enableAssistantStreaming":true}',
      );
      const settings = yield* serverSettings.getSettings;
      assert.equal(settings.responseStreamingMode, "token");
      assert.isUndefined(settings.enableLegacyTokenStreaming);
      assert.isUndefined(settings.enableAssistantStreaming);
      assert.isTrue(
        redactServerSettingsForClient(settings, { secretReferences: true })
          .enableAssistantStreaming,
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("prefers the current persisted streaming key over the former key", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;

      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"enableAssistantStreaming":true,"enableLegacyTokenStreaming":false}',
      );
      assert.equal((yield* serverSettings.getSettings).responseStreamingMode, "turn");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("uses clean Better T3 defaults only when no settings file exists", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const settings = yield* serverSettings.getSettings;

      assert.equal(settings.betterT3Environment.initialization, "clean-install");
      assert.isFalse(
        resolveBetterT3FeatureFlag(settings.betterT3Environment, "resource.adaptiveAdmission"),
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("migrates an existing sparse settings file to its implicit Better T3 behavior", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      yield* fileSystem.writeFileString(serverConfig.settingsPath, "{}");

      const settings = yield* serverSettings.getSettings;

      assert.equal(settings.betterT3Environment.initialization, "existing-install-migration");
      assert.isTrue(
        resolveBetterT3FeatureFlag(settings.betterT3Environment, "resource.adaptiveAdmission"),
      );
      assert.isTrue(
        resolveBetterT3FeatureFlag(settings.betterT3Environment, "resource.processSuspension"),
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("drops retired Deep Thinking and Caveman settings from a stored file", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({
          betterT3Environment: {
            version: 1,
            initialization: "existing-install-migration",
            flags: { "agent.deepThinking": true, "agent.fetch": true },
          },
          agentEnhancement: {
            cavemanMode: "ultra",
            defaultReasoningEffort: "high",
            deepThinking: { enabled: true, stepCount: 1 },
          },
        }),
      );

      const settings = yield* serverSettings.getSettings;

      assert.deepEqual(settings.betterT3Environment.flags, { "agent.fetch": true });
      assert.deepEqual(settings.agentEnhancement, { defaultReasoningEffort: "high" });
      const rewritten = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(rewritten, "deepThinking");
      assert.notInclude(rewritten, "caveman");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves explicit Better T3 disables while patching individual flags", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({
          betterT3Environment: {
            version: 1,
            initialization: "existing-install-migration",
            flags: { "resource.processSuspension": false },
          },
        }),
      );

      const initial = yield* serverSettings.getSettings;
      const updated = yield* serverSettings.updateSettings({
        betterT3Environment: {
          flags: { "resource.adaptiveAdmission": false },
        },
      });

      assert.isFalse(
        resolveBetterT3FeatureFlag(initial.betterT3Environment, "resource.processSuspension"),
      );
      assert.isFalse(
        resolveBetterT3FeatureFlag(updated.betterT3Environment, "resource.processSuspension"),
      );
      assert.isFalse(
        resolveBetterT3FeatureFlag(updated.betterT3Environment, "resource.adaptiveAdmission"),
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("bridges legacy locale records without ever writing French into the legacy field", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      const legacy = {
        preference: "de" as const,
        updatedAt: 1_787_178_400_000,
        updateId: "legacy:de",
      };
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({ interfaceLanguageSyncRecord: legacy }),
      );

      const migrated = yield* serverSettings.getSettings;
      assert.deepEqual(migrated.interfaceLocaleSyncRecordV1, { version: 1, ...legacy });

      const french = yield* serverSettings.updateSettings({
        interfaceLocaleSyncRecordV1: {
          version: 1,
          preference: "fr",
          updatedAt: legacy.updatedAt + 1,
          updateId: "new:fr",
        },
      });
      assert.equal(french.interfaceLocaleSyncRecordV1?.preference, "fr");
      assert.deepEqual(french.interfaceLanguageSyncRecord, legacy);

      const english = yield* serverSettings.updateSettings({
        interfaceLocaleSyncRecordV1: {
          version: 1,
          preference: "en",
          updatedAt: legacy.updatedAt + 2,
          updateId: "new:en",
        },
      });
      assert.deepEqual(english.interfaceLanguageSyncRecord, {
        preference: "en",
        updatedAt: legacy.updatedAt + 2,
        updateId: "new:en",
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("migrates legacy single-instance OpenRouter settings and extracts its API key", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const serverSettings = yield* ServerSettingsService;
      const legacyApiKey = "sk-or-legacy-single";

      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({
          providers: {
            openrouter: {
              enabled: true,
              apiKey: legacyApiKey,
              baseUrl: "https://openrouter.ai/api/v1",
              preferredMaxCatalogContextTokens: "200000",
              contextCompression: true,
              customModels: ["anthropic/claude-custom"],
            },
          },
        }),
      );

      const settings = yield* serverSettings.getSettings;
      const instanceId = ProviderInstanceId.make("openrouter");
      assert.deepEqual(settings.providerInstances[instanceId], {
        driver: ProviderDriverKind.make("openrouter"),
        enabled: true,
        config: {
          defaultModel: "",
          contextCompression: true,
          customModels: ["anthropic/claude-custom"],
        },
      });

      const stored = yield* secretStore.get(openRouterApiKeySecretName(instanceId));
      assert.isTrue(Option.isSome(stored));
      if (Option.isSome(stored)) {
        assert.equal(new TextDecoder().decode(stored.value), legacyApiKey);
      }

      const persisted = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(persisted, legacyApiKey);
      assert.notInclude(persisted, "apiKey");
      assert.notInclude(persisted, "preferredMaxCatalogContextTokens");
      assert.notInclude(persisted, "baseUrl");
      assert.isUndefined(JSON.parse(persisted).providers?.openrouter);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "extracts and redacts a legacy OpenRouter key submitted through the opaque instance map",
    () =>
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const serverSettings = yield* ServerSettingsService;
        const instanceId = ProviderInstanceId.make("openrouter_legacy_client");
        const legacyApiKey = "sk-or-legacy-client-plaintext";

        const clientProjection = redactServerSettingsForClient(
          {
            ...DEFAULT_SERVER_SETTINGS,
            providerInstances: {
              [instanceId]: {
                driver: ProviderDriverKind.make("openrouter"),
                config: { apiKey: legacyApiKey, defaultModel: "" },
              },
            },
          },
          { secretReferences: true },
        );
        assert.notInclude(JSON.stringify(clientProjection), legacyApiKey);
        assert.notProperty(clientProjection.providerInstances[instanceId]?.config ?? {}, "apiKey");

        const saved = yield* serverSettings.updateSettings({
          providerInstances: {
            [instanceId]: {
              driver: ProviderDriverKind.make("openrouter"),
              enabled: true,
              config: {
                apiKey: legacyApiKey,
                contextCompression: false,
                customModels: ["@preset/legacy-client"],
              },
            },
          },
        });

        assert.deepEqual(saved.providerInstances[instanceId]?.config, {
          defaultModel: "",
          contextCompression: false,
          customModels: ["@preset/legacy-client"],
        });
        assert.notInclude(
          JSON.stringify(redactServerSettingsForClient(saved, { secretReferences: true })),
          legacyApiKey,
        );

        const stored = yield* secretStore.get(openRouterApiKeySecretName(instanceId));
        assert.isTrue(Option.isSome(stored));
        if (Option.isSome(stored)) {
          assert.equal(new TextDecoder().decode(stored.value), legacyApiKey);
        }

        const persisted = yield* fileSystem.readFileString(serverConfig.settingsPath);
        assert.notInclude(persisted, legacyApiKey);
        assert.notInclude(persisted, '"apiKey"');
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "sanitizes explicit OpenRouter instances without replacing a newer stored credential",
    () =>
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const secretStore = yield* ServerSecretStore.ServerSecretStore;
        const serverSettings = yield* ServerSettingsService;
        const instanceId = ProviderInstanceId.make("openrouter_work");
        const storedApiKey = "sk-or-newer-stored";
        const legacyApiKey = "sk-or-stale-settings";

        yield* secretStore.set(
          openRouterApiKeySecretName(instanceId),
          new TextEncoder().encode(storedApiKey),
        );
        yield* fileSystem.writeFileString(
          serverConfig.settingsPath,
          JSON.stringify({
            providerInstances: {
              [instanceId]: {
                driver: "openrouter",
                enabled: true,
                config: {
                  enabled: false,
                  apiKey: legacyApiKey,
                  baseUrl: "https://gateway.example.test/v1",
                  preferredMaxCatalogContextTokens: "100000",
                  contextCompression: false,
                  customModels: ["@preset/work"],
                },
              },
            },
          }),
        );

        const settings = yield* serverSettings.getSettings;
        assert.deepEqual(settings.providerInstances[instanceId], {
          driver: ProviderDriverKind.make("openrouter"),
          enabled: false,
          config: {
            defaultModel: "",
            contextCompression: false,
            customModels: ["@preset/work"],
            legacyBaseUrlIncompatible: true,
          },
        });

        const stored = yield* secretStore.get(openRouterApiKeySecretName(instanceId));
        assert.isTrue(Option.isSome(stored));
        if (Option.isSome(stored)) {
          assert.equal(new TextDecoder().decode(stored.value), storedApiKey);
        }

        const persisted = yield* fileSystem.readFileString(serverConfig.settingsPath);
        assert.notInclude(persisted, legacyApiKey);
        assert.notInclude(persisted, "gateway.example.test");
        assert.notInclude(persisted, "preferredMaxCatalogContextTokens");
        assert.include(persisted, '"legacyBaseUrlIncompatible": true');
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("does not synthesize a default OpenRouter instance when an explicit one exists", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const secretStore = yield* ServerSecretStore.ServerSecretStore;
      const serverSettings = yield* ServerSettingsService;
      const instanceId = ProviderInstanceId.make("openrouter_personal");

      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({
          providers: {
            openrouter: {
              enabled: true,
              apiKey: "sk-or-legacy-mirror",
              contextCompression: true,
              customModels: ["legacy/model"],
            },
          },
          providerInstances: {
            [instanceId]: {
              driver: "openrouter",
              config: { defaultModel: "openai/gpt-explicit" },
            },
          },
        }),
      );

      const settings = yield* serverSettings.getSettings;
      assert.isUndefined(settings.providerInstances[ProviderInstanceId.make("openrouter")]);
      assert.deepEqual(settings.providerInstances[instanceId]?.config, {
        defaultModel: "openai/gpt-explicit",
      });
      const stored = yield* secretStore.get(openRouterApiKeySecretName(instanceId));
      assert.isTrue(Option.isSome(stored));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("leaves plaintext settings intact when legacy credential extraction fails", () => {
    const platformCause = PlatformError.systemError({
      _tag: "PermissionDenied",
      module: "FileSystem",
      method: "open",
      pathOrDescriptor: "OpenRouter credential secret",
      description: "Secret backend unavailable.",
    });
    const cause = new ServerSecretStore.SecretStorePersistError({
      resource: "OpenRouter credential secret",
      cause: platformCause,
    });
    const configLayer = Layer.fresh(
      ServerConfig.layerTest(process.cwd(), {
        prefix: "t3code-openrouter-migration-failure-test-",
      }),
    );
    const settingsLayer = ServerSettingsModule.layer.pipe(
      Layer.provideMerge(ManagedPolicy.layerTest()),
      Layer.provide(makeCreateFailingSecretStoreLayer(cause)),
      Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
      Layer.provideMerge(configLayer),
    );

    return Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      const legacyApiKey = "sk-or-must-stay-on-disk";
      const original = JSON.stringify({
        providerInstances: {
          openrouter: {
            driver: "openrouter",
            config: { apiKey: legacyApiKey },
          },
        },
      });
      yield* fileSystem.writeFileString(serverConfig.settingsPath, original);

      const error = yield* Effect.flip(serverSettings.getSettings);

      assert.deepInclude(error, {
        _tag: "ServerSettingsError",
        operation: "write-secret",
        providerInstanceId: "openrouter",
      });
      assert.strictEqual(error.cause, cause);
      assert.notInclude(error.message, legacyApiKey);
      assert.notInclude(JSON.stringify(error), legacyApiKey);
      assert.equal(yield* fileSystem.readFileString(serverConfig.settingsPath), original);
    }).pipe(Effect.provide(settingsLayer));
  });

  it.effect("persists and broadcasts project chat choices across settings service instances", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const serverSettings = yield* ServerSettingsService;
        const first = ProjectId.make("chat-persisted");
        const second = ProjectId.make("chat-other");
        const selection = createModelSelection(ProviderInstanceId.make("codex-work"), "gpt-5.4", [
          { id: "reasoningEffort", value: "high" },
          { id: "fastMode", value: true },
        ]);
        yield* serverSettings.updateSettings({
          projectChatSettings: {
            [first]: { modelSelection: selection, runtimeMode: "auto", composerMode: "deep-plan" },
            [second]: {},
          },
        });
        const changes = yield* serverSettings.subscribeChanges;
        const replacement = {
          modelSelection: createModelSelection(ProviderInstanceId.make("codex-work"), "gpt-5.4"),
          runtimeMode: "approval-required" as const,
          composerMode: "plan" as const,
        };
        const next = yield* serverSettings.updateSettings({
          projectChatSettings: { [first]: replacement },
        });
        const change = Option.getOrUndefined(yield* Stream.runHead(changes));
        const persisted = yield* decodeServerSettingsJson(
          yield* fileSystem.readFileString(serverConfig.settingsPath),
        );
        const reloaded = yield* ServerSettingsService.pipe(
          Effect.provide(Layer.fresh(ServerSettingsModule.layer)),
        );

        assert.deepEqual(next.projectChatSettings, { [first]: replacement, [second]: {} });
        assert.deepEqual(change?.projectChatSettings, next.projectChatSettings);
        assert.deepEqual(persisted.projectChatSettings, next.projectChatSettings);
        assert.deepEqual(
          (yield* reloaded.getSettings).projectChatSettings,
          next.projectChatSettings,
        );
        assert.isUndefined(next.projectChatSettings[first]?.modelSelection?.options);
      }),
    ).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves project default resets through settings-file reload", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsService;
      const first = ProjectId.make("chat-model-reset");
      const second = ProjectId.make("chat-permission-reset");
      const modelSelection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.4");
      yield* serverSettings.updateSettings({
        projectSettingsOverrides: {
          [first]: { defaultModelSelection: modelSelection },
          [second]: { defaultRuntimeMode: "full-access" },
        },
        projectChatSettings: {
          [first]: { modelSelection },
          [second]: { modelSelection, runtimeMode: "auto", composerMode: "deep-plan" },
        },
      });
      const reset = yield* serverSettings.updateSettings({
        projectSettingsOverrides: { [first]: null, [second]: {} },
      });
      assert.deepEqual(reset.projectChatSettings, {
        [first]: {},
        [second]: { modelSelection, composerMode: "deep-plan" },
      });
      const persisted = yield* decodeServerSettingsJson(
        yield* fileSystem.readFileString(serverConfig.settingsPath),
      );
      const reloaded = yield* ServerSettingsService.pipe(
        Effect.provide(Layer.fresh(ServerSettingsModule.layer)),
      );
      assert.deepEqual(persisted.projectChatSettings, reset.projectChatSettings);
      assert.deepEqual(
        (yield* reloaded.getSettings).projectChatSettings,
        reset.projectChatSettings,
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists custom usage prices and removes them from the settings file", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const prices = {
          inputCostPerMillionTokens: 2,
          outputCostPerMillionTokens: 8,
          cacheReadCostPerMillionTokens: 0,
        };
        const readPersisted = fileSystem
          .readFileString(serverConfig.settingsPath)
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings))));

        yield* serverSettings.updateSettings({ usagePriceOverrides: { "example-model": prices } });
        const persisted = yield* readPersisted;
        assert.deepStrictEqual(persisted.usagePriceOverrides, { "example-model": prices });

        yield* serverSettings.updateSettings({ usagePriceOverrides: { "example-model": null } });
        const restored = yield* readPersisted;
        assert.deepStrictEqual(restored.usagePriceOverrides, {});
      }),
    ).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists and broadcasts thread settlement settings", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const changes = yield* serverSettings.subscribeChanges;

        const next = yield* serverSettings.updateSettings({
          sidebarAutoSettleAfterDays: null,
          sidebarAutoSettleOnMerge: false,
        });
        const change = Option.getOrUndefined(yield* Stream.runHead(changes));
        const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
        // Inspect raw persisted JSON before schema decoding can apply defaults.
        const persisted = JSON.parse(raw) as Record<string, unknown>;

        assert.strictEqual(next.sidebarAutoSettleAfterDays, null);
        assert.isFalse(next.sidebarAutoSettleOnMerge);
        assert.strictEqual(change?.sidebarAutoSettleAfterDays, null);
        assert.isFalse(change?.sidebarAutoSettleOnMerge);
        assert.strictEqual(persisted.sidebarAutoSettleAfterDays, null);
        assert.isFalse(persisted.sidebarAutoSettleOnMerge);
      }),
    ).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves custom provider instance text generation selections", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      const next = yield* serverSettings.updateSettings({
        providerInstances: {
          [ProviderInstanceId.make("claude_openrouter")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: true,
            config: { customModels: ["openai/gpt-5.5"] },
          },
        },
        textGenerationModelSelection: {
          instanceId: ProviderInstanceId.make("claude_openrouter"),
          model: "openai/gpt-5.5",
        },
      });

      assert.deepEqual(next.textGenerationModelSelection, {
        instanceId: ProviderInstanceId.make("claude_openrouter"),
        model: "openai/gpt-5.5",
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "uses explicit provider instance enabled state over legacy provider enabled state",
    () =>
      Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const instanceId = ProviderInstanceId.make("claude_openrouter");

        const next = yield* serverSettings.updateSettings({
          providers: {
            claudeAgent: {
              enabled: false,
            },
          },
          providerInstances: {
            [instanceId]: {
              driver: ProviderDriverKind.make("claudeAgent"),
              enabled: true,
              config: { customModels: ["openai/gpt-5.5"] },
            },
          },
          textGenerationModelSelection: {
            instanceId,
            model: "openai/gpt-5.5",
          },
        });

        assert.deepEqual(next.textGenerationModelSelection, {
          instanceId,
          model: "openai/gpt-5.5",
        });
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves enabled text generation selections for non-built-in drivers", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const instanceId = ProviderInstanceId.make("openrouter_text");

      const next = yield* serverSettings.updateSettings({
        providerInstances: {
          [instanceId]: {
            driver: ProviderDriverKind.make("openrouter"),
            enabled: true,
            config: { customModels: ["openai/gpt-5.5"] },
          },
        },
        textGenerationModelSelection: {
          instanceId,
          model: "openai/gpt-5.5",
        },
      });

      assert.deepEqual(next.textGenerationModelSelection, {
        instanceId,
        model: "openai/gpt-5.5",
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("drops stale text generation options when resetting model selection", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      yield* serverSettings.updateSettings({
        textGenerationModelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.model,
          options: createModelSelection(
            ProviderInstanceId.make("codex"),
            DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.model,
            [
              { id: "reasoningEffort", value: "high" },
              { id: "fastMode", value: true },
            ],
          ).options!,
        },
      });

      const next = yield* serverSettings.updateSettings({
        textGenerationModelSelection: {
          instanceId: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.instanceId,
          model: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.model,
        },
      });

      assert.deepEqual(next.textGenerationModelSelection, {
        instanceId: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.instanceId,
        model: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.model,
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("replaces provider instance maps when clearing optional fields", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const codexId = ProviderInstanceId.make("codex");

      yield* serverSettings.updateSettings({
        providerInstances: {
          [codexId]: {
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex Work",
            accentColor: "#7c3aed",
            enabled: true,
            config: { homePath: "~/.codex" },
          },
        },
      });

      const next = yield* serverSettings.updateSettings({
        providerInstances: {
          [codexId]: {
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex Work",
            enabled: true,
            config: { homePath: "~/.codex" },
          },
        },
      });

      assert.deepEqual(next.providerInstances[codexId], {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex Work",
        enabled: true,
        config: { homePath: "~/.codex" },
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("enables previously used providers from sparse settings files", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"providers":{"opencode":{"serverUrl":"http://127.0.0.1:4096"}}}',
      );
      yield* recordProviderUsage("opencode");

      const settings = yield* serverSettings.getSettings;

      assert.isFalse(driverEnabled(settings, "grok"));
      assert.isTrue(driverEnabled(settings, "opencode"));
      assert.isFalse(driverEnabled(settings, "cursor"));
      assert.equal(settings.providers.opencode.serverUrl, "http://127.0.0.1:4096");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves existing provider instances without explicit enabled flags", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"providers":{},"providerInstances":{"cursor_work":{"driver":"cursor","config":{}},"grok":{"driver":"grok","config":{}},"opencode_work":{"driver":"opencode","config":{"serverUrl":"http://127.0.0.1:4096"}},"opencode_unused":{"driver":"opencode","config":{}}}}',
      );
      yield* recordProviderUsage("cursor", "cursor_work");
      yield* recordProviderUsage("grok", null);
      yield* recordProviderUsage("opencode", "opencode_work");

      const settings = yield* serverSettings.getSettings;

      assert.isTrue(driverEnabled(settings, "cursor"));
      assert.isTrue(settings.providerInstances[ProviderInstanceId.make("cursor_work")]?.enabled);
      assert.isFalse(driverEnabled(settings, "grok"));
      assert.isTrue(settings.providerInstances[ProviderInstanceId.make("opencode_work")]?.enabled);
      const unused = settings.providerInstances[ProviderInstanceId.make("opencode_unused")];
      assert.isDefined(unused);
      assert.isFalse(resolveProviderInstanceEnabled(unused));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves explicit provider disables in existing settings files", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"providers":{"grok":{"enabled":false},"opencode":{"enabled":false},"cursor":{"enabled":false}},"providerInstances":{"grok":{"driver":"grok","enabled":false,"config":{}},"opencode":{"driver":"opencode","config":{"enabled":false}},"cursor":{"driver":"cursor","enabled":false,"config":{}}}}',
      );
      yield* recordProviderUsage("grok");
      yield* recordProviderUsage("opencode");
      yield* recordProviderUsage("cursor");

      const settings = yield* serverSettings.getSettings;

      assert.isFalse(driverEnabled(settings, "grok"));
      assert.isFalse(driverEnabled(settings, "opencode"));
      assert.isFalse(driverEnabled(settings, "cursor"));
      assert.isFalse(settings.providerInstances[ProviderInstanceId.make("grok")]?.enabled);
      assert.isFalse(settings.providerInstances[ProviderInstanceId.make("opencode")]?.enabled);
      assert.isFalse(settings.providerInstances[ProviderInstanceId.make("cursor")]?.enabled);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("keeps unused providers disabled in existing sparse settings files", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(serverConfig.settingsPath, "{}");

      const settings = yield* serverSettings.getSettings;

      assert.isFalse(driverEnabled(settings, "grok"));
      assert.isFalse(driverEnabled(settings, "opencode"));
      assert.isFalse(driverEnabled(settings, "cursor"));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "does not overwrite a decodable settings document when compatibility decoding fails",
    () =>
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const persisted = JSON.stringify({
          addProjectBaseDirectory: 42,
          interfaceLanguageSyncRecord: {
            preference: "de",
            updatedAt: 10,
            updateId: "legacy:de",
          },
        });
        yield* fileSystem.writeFileString(serverConfig.settingsPath, persisted);

        yield* serverSettings.getSettings;

        assert.equal(yield* fileSystem.readFileString(serverConfig.settingsPath), persisted);
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves valid provider flags when another settings field is invalid", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"addProjectBaseDirectory":42,"providers":{"cursor":{"enabled":false},"opencode":{"enabled":true}}}',
      );
      yield* recordProviderUsage("cursor");

      const settings = yield* serverSettings.getSettings;

      assert.isFalse(driverEnabled(settings, "cursor"));
      assert.isTrue(driverEnabled(settings, "opencode"));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("restores providers from persisted runtime sessions", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const sql = yield* SqlClient.SqlClient;
      yield* fileSystem.writeFileString(serverConfig.settingsPath, '{"providers":{}}');
      yield* sql`
        INSERT INTO provider_session_runtime (
          thread_id,
          provider_name,
          provider_instance_id,
          adapter_key,
          status,
          last_seen_at
        )
        VALUES (
          ${"thread-opencode-runtime"},
          ${"opencode"},
          ${"opencode"},
          ${"opencode"},
          ${"ready"},
          ${"2026-08-25T00:00:00.000Z"}
        )
      `;

      const settings = yield* serverSettings.getSettings;

      assert.isFalse(driverEnabled(settings, "grok"));
      assert.isTrue(driverEnabled(settings, "opencode"));
      assert.isFalse(driverEnabled(settings, "cursor"));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists explicit disables after a provider has been used", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(serverConfig.settingsPath, '{"providers":{}}');
      yield* recordProviderUsage("opencode");

      assert.isTrue(driverEnabled(yield* serverSettings.getSettings, "opencode"));

      const settings = yield* serverSettings.updateSettings({
        providers: { opencode: { enabled: false } },
      });
      assert.isFalse(driverEnabled(settings, "opencode"));

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.isFalse(JSON.parse(raw).providerInstances.opencode.enabled);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists explicit provider enables before their first use", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      yield* serverSettings.updateSettings({
        providers: {
          cursor: { enabled: true },
          opencode: { enabled: true },
        },
      });
      yield* serverSettings.updateSettings({ addProjectBaseDirectory: "~/Development" });

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = JSON.parse(raw);
      assert.isTrue(driverEnabled(persisted, "cursor"));
      assert.isTrue(driverEnabled(persisted, "opencode"));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("keeps optional providers disabled after a new installation writes settings", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      const initial = yield* serverSettings.getSettings;
      assert.isFalse(driverEnabled(initial, "grok"));
      assert.isFalse(driverEnabled(initial, "opencode"));
      assert.isFalse(driverEnabled(initial, "cursor"));

      const next = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "~/Development",
        providerInstances: {
          [ProviderInstanceId.make("grok")]: {
            driver: ProviderDriverKind.make("grok"),
            config: {},
          },
        },
      });

      assert.isFalse(driverEnabled(next, "grok"));
      assert.isFalse(driverEnabled(next, "opencode"));
      assert.isFalse(driverEnabled(next, "cursor"));
      const grok = next.providerInstances[ProviderInstanceId.make("grok")];
      assert.isDefined(grok);
      assert.isFalse(resolveProviderInstanceEnabled(grok));

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = yield* decodeServerSettingsJson(raw);
      assert.isFalse(driverEnabled(persisted, "cursor"));
      assert.isFalse(driverEnabled(persisted, "grok"));
      assert.isFalse(driverEnabled(persisted, "opencode"));
      assert.isUndefined(persisted.providerInstances[ProviderInstanceId.make("grok")]?.enabled);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("skips a disabled provider instance when picking the text generation fallback", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      // The Providers UI writes providerInstances only, so the legacy providers
      // map decodes to defaults where codex is enabled and listed first.
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"providerInstances":{"codex":{"driver":"codex","enabled":false,"config":{}}}}',
      );

      const settings = yield* serverSettings.getSettings;

      assert.equal(settings.textGenerationModelSelection.instanceId, "claudeAgent");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("folds in-config enabled flags arriving through updates", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const grokId = ProviderInstanceId.make("grok");

      const next = yield* serverSettings.updateSettings({
        providerInstances: {
          [grokId]: {
            driver: ProviderDriverKind.make("grok"),
            enabled: true,
            config: { enabled: false, binaryPath: "/opt/grok" },
          },
        },
      });

      assert.deepEqual(next.providerInstances[grokId], {
        driver: ProviderDriverKind.make("grok"),
        enabled: false,
        config: { binaryPath: "/opt/grok" },
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("trims provider path settings when updates are applied", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      const next = yield* serverSettings.updateSettings({
        providers: {
          codex: {
            binaryPath: "  /opt/homebrew/bin/codex  ",
            homePath: "   ",
          },
          claudeAgent: {
            binaryPath: "  /opt/homebrew/bin/claude  ",
          },
          opencode: {
            binaryPath: "  /opt/homebrew/bin/opencode  ",
            serverUrl: "  http://127.0.0.1:4096  ",
            serverPassword: "  secret-password  ",
          },
        },
      });

      assert.deepEqual(next.providers.codex, {
        enabled: true,
        binaryPath: "/opt/homebrew/bin/codex",
        homePath: "",
        shadowHomePath: "",
        launchArgs: "",
        customModels: [],
      });
      assert.deepEqual(next.providers.claudeAgent, {
        enabled: true,
        binaryPath: "/opt/homebrew/bin/claude",
        homePath: "",
        customModels: [],
        launchArgs: "",
        autoCompactWindow: "",
        idleCompaction: "default",
      });
      assert.deepEqual(next.providers.opencode, {
        // OpenCode remains opt-in; this update only touches paths.
        enabled: false,
        binaryPath: "/opt/homebrew/bin/opencode",
        serverUrl: "http://127.0.0.1:4096",
        serverPassword: "secret-password",
        customModels: [],
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("trims observability settings when updates are applied", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      const next = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "  ~/Development  ",
        observability: {
          otlpTracesUrl: "  http://localhost:4318/v1/traces  ",
          otlpMetricsUrl: "  http://localhost:4318/v1/metrics  ",
          otlpLogsUrl: "  http://localhost:4318/v1/logs  ",
        },
      });

      assert.equal(next.addProjectBaseDirectory, "~/Development");
      assert.deepEqual(next.observability, {
        otlpTracesUrl: "http://localhost:4318/v1/traces",
        otlpMetricsUrl: "http://localhost:4318/v1/metrics",
        otlpLogsUrl: "http://localhost:4318/v1/logs",
      });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("defaults blank binary paths to provider executables", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;

      const next = yield* serverSettings.updateSettings({
        providers: {
          codex: {
            binaryPath: "   ",
          },
          claudeAgent: {
            binaryPath: "",
          },
        },
      });

      assert.equal(next.providers.codex.binaryPath, "codex");
      assert.equal(next.providers.claudeAgent.binaryPath, "claude");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("writes non-default settings and explicit optional provider defaults to disk", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const next = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "~/Development",
        observability: {
          otlpTracesUrl: "http://localhost:4318/v1/traces",
          otlpMetricsUrl: "http://localhost:4318/v1/metrics",
        },
        providers: {
          codex: {
            binaryPath: "/opt/homebrew/bin/codex",
          },
          opencode: {
            serverUrl: "http://127.0.0.1:4096",
            serverPassword: "secret-password",
          },
        },
        automaticGitFetchInterval: Duration.seconds(10),
      });

      assert.equal(next.providers.codex.binaryPath, "/opt/homebrew/bin/codex");

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = yield* decodeServerSettingsJson(raw);
      assert.equal(persisted.addProjectBaseDirectory, "~/Development");
      assert.deepEqual(persisted.observability, next.observability);
      assert.deepEqual(persisted.providerInstances[ProviderInstanceId.make("codex")], {
        driver: ProviderDriverKind.make("codex"),
        config: { binaryPath: "/opt/homebrew/bin/codex" },
      });
      assert.deepEqual(persisted.providerInstances[ProviderInstanceId.make("opencode")]?.config, {
        serverUrl: "http://127.0.0.1:4096",
        serverPassword: "••••••",
      });
      assert.isFalse(driverEnabled(persisted, "opencode"));
      assert.equal(Duration.toMillis(persisted.automaticGitFetchInterval), 10_000);
      assert.notInclude(raw, "secret-password");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists the plan review model selection as one atomic value", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const selection = {
        instanceId: DEFAULT_SERVER_SETTINGS.parallelPlanReviewModelSelection.instanceId,
        model: DEFAULT_SERVER_SETTINGS.parallelPlanReviewModelSelection.model,
        options: [{ id: "reasoningEffort", value: "medium" as const }],
      };

      yield* serverSettings.updateSettings({ parallelPlanReviewModelSelection: selection });

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = JSON.parse(raw);
      assert.deepEqual(persisted.parallelPlanReviewModelSelection, selection);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists and clears the Auto Reasoning evaluation model", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const selection = createModelSelection(
        ProviderInstanceId.make("openai_work"),
        "gpt-5.6-luna",
        [{ id: "reasoningEffort", value: "low" }],
      );

      const saved = yield* serverSettings.updateSettings({
        autoReasoningModelSelection: selection,
      });
      assert.deepEqual(saved.autoReasoningModelSelection, selection);
      const savedRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.deepEqual(JSON.parse(savedRaw).autoReasoningModelSelection, selection);

      const reset = yield* serverSettings.updateSettings({ autoReasoningModelSelection: null });
      assert.equal(reset.autoReasoningModelSelection, null);
      const resetRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.equal(JSON.parse(resetRaw).autoReasoningModelSelection, undefined);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("reads a settings file that still carries removed project index settings", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const selection = { instanceId: "codex", model: "gpt-5.4" };
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        JSON.stringify({
          defaultRuntimeMode: "approval-required",
          projectIndexingEnabled: true,
          projectIndexingDefaultModelSelection: selection,
          projectIndexingDecisionModelSelection: selection,
          knowledgeGraphModelSelection: selection,
          betterT3Environment: {
            version: 1,
            initialization: "clean-install",
            flags: { "knowledge.graph": false, "knowledge.projectIndexingMaster": true },
          },
        }),
      );

      const settings = yield* serverSettings.getSettings;

      assert.equal(settings.defaultRuntimeMode, "approval-required");
      assert.notProperty(settings, "projectIndexingEnabled");
      assert.notProperty(settings, "projectIndexingDecisionModelSelection");
      assert.deepEqual(settings.betterT3Environment.flags, { "knowledge.graph": false });
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists and replaces the project thread preview sync record", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const initial = {
        count: 3,
        updatedAt: 1_777_000_000_000,
        updateId: "device-a:initial",
      };
      const replacement = {
        count: 6,
        updatedAt: 1_777_000_001_000,
        updateId: "device-b:replacement",
      };

      const saved = yield* serverSettings.updateSettings({
        projectThreadPreviewSyncRecord: initial,
      });
      const afterUnrelatedPatch = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "~/Development",
      });
      const replaced = yield* serverSettings.updateSettings({
        projectThreadPreviewSyncRecord: replacement,
      });

      assert.deepEqual(saved.projectThreadPreviewSyncRecord, initial);
      assert.deepEqual(
        redactServerSettingsForClient(saved, { secretReferences: true })
          .projectThreadPreviewSyncRecord,
        initial,
      );
      assert.deepEqual(afterUnrelatedPatch.projectThreadPreviewSyncRecord, initial);
      assert.deepEqual(replaced.projectThreadPreviewSyncRecord, replacement);

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = JSON.parse(raw);
      assert.deepEqual(persisted.projectThreadPreviewSyncRecord, replacement);
      assert.deepEqual(
        (yield* decodeServerSettings(persisted)).projectThreadPreviewSyncRecord,
        replacement,
      );
      assert.equal(persisted.addProjectBaseDirectory, "~/Development");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists, replaces, and exposes the chat visual mode sync record", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const initial = {
        mode: "current" as const,
        updatedAt: 1_777_000_000_000,
        updateId: "device-a:current",
      };
      const replacement = {
        mode: "classic" as const,
        updatedAt: 1_777_000_001_000,
        updateId: "device-b:classic",
      };

      const saved = yield* serverSettings.updateSettings({ chatVisualModeSyncRecord: initial });
      const afterUnrelatedPatch = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "~/Development",
      });
      const replaced = yield* serverSettings.updateSettings({
        chatVisualModeSyncRecord: replacement,
      });

      assert.deepEqual(saved.chatVisualModeSyncRecord, initial);
      assert.deepEqual(
        redactServerSettingsForClient(saved, { secretReferences: true }).chatVisualModeSyncRecord,
        initial,
      );
      assert.deepEqual(afterUnrelatedPatch.chatVisualModeSyncRecord, initial);
      assert.deepEqual(replaced.chatVisualModeSyncRecord, replacement);

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      const persisted = JSON.parse(raw);
      assert.deepEqual(persisted.chatVisualModeSyncRecord, replacement);
      assert.deepEqual(
        (yield* decodeServerSettings(persisted)).chatVisualModeSyncRecord,
        replacement,
      );
      assert.equal(persisted.addProjectBaseDirectory, "~/Development");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists a V2 chat mode and its legacy mirror in the same settings write", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const record = { mode: "better-t3", updatedAt: 30, updateId: "device-b:30" } as const;
      const mirror = { ...record, mode: "current" } as const;

      yield* serverSettings.updateSettings({ chatVisualModeSyncRecord: mirror });
      const saved = yield* serverSettings.updateSettings({ chatVisualModeSyncRecordV2: record });
      const afterUnrelatedPatch = yield* serverSettings.updateSettings({
        addProjectBaseDirectory: "~/Development",
      });
      for (const settings of [
        saved,
        afterUnrelatedPatch,
        redactServerSettingsForClient(saved, { secretReferences: true }),
      ]) {
        assert.deepEqual(settings.chatVisualModeSyncRecordV2, record);
        assert.deepEqual(settings.chatVisualModeSyncRecord, mirror);
      }

      const persisted = yield* fileSystem
        .readFileString(serverConfig.settingsPath)
        .pipe(Effect.flatMap(decodeServerSettingsJson));
      assert.deepEqual(persisted.chatVisualModeSyncRecordV2, record);
      assert.deepEqual(persisted.chatVisualModeSyncRecord, mirror);
      assert.equal(persisted.addProjectBaseDirectory, "~/Development");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("preserves newer legacy choices through concurrent V2 and legacy writes", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const v2 = { mode: "better-t3", updatedAt: 30, updateId: "device-b:30" } as const;
      const legacy = { mode: "classic", updatedAt: 30, updateId: "device-c:30" } as const;

      yield* Effect.all(
        [
          serverSettings.updateSettings({ chatVisualModeSyncRecordV2: v2 }),
          serverSettings.updateSettings({ chatVisualModeSyncRecord: legacy }),
          serverSettings.updateSettings({ defaultAutoPull: true }),
        ],
        { concurrency: "unbounded" },
      );
      const saved = yield* serverSettings.getSettings;
      const persisted = yield* fileSystem
        .readFileString(serverConfig.settingsPath)
        .pipe(Effect.flatMap(decodeServerSettingsJson));
      for (const settings of [saved, persisted]) {
        assert.deepEqual(settings.chatVisualModeSyncRecordV2, v2);
        assert.deepEqual(settings.chatVisualModeSyncRecord, legacy);
        assert.deepEqual(
          resolveChatVisualModeRecord(
            settings.chatVisualModeSyncRecord,
            settings.chatVisualModeSyncRecordV2,
          ),
          legacy,
        );
        assert.equal(settings.defaultAutoPull, true);
      }
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("removes endpoint credentials only when their instance is removed or replaced", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const first = ProviderInstanceId.make("local_endpoint");
      const second = ProviderInstanceId.make("studio_endpoint");
      const hosted = ProviderInstanceId.make("fireworks_endpoint");
      const fireworks = ProviderDriverKind.make("fireworks");
      yield* serverSettings.updateSettings({
        providerInstances: {
          [first]: {
            driver: ProviderDriverKind.make("openaiCompatible"),
            enabled: true,
            config: {},
          },
          [second]: { driver: ProviderDriverKind.make("lmstudio"), enabled: true, config: {} },
          [hosted]: { driver: fireworks, enabled: true, config: {} },
        },
      });
      for (const instanceId of [first, second, hosted]) {
        yield* secrets.set(
          openAiCompatibleApiKeySecretName(instanceId),
          new TextEncoder().encode("instance-secret"),
        );
      }
      yield* serverSettings.updateSettings({
        providerInstances: {
          ...(yield* serverSettings.getSettings).providerInstances,
          [first]: {
            driver: ProviderDriverKind.make("openaiCompatible"),
            enabled: false,
            config: {},
          },
          [hosted]: { driver: fireworks, enabled: true, config: { defaultModel: "glm-5p3" } },
        },
      });
      assert.isTrue(Option.isSome(yield* secrets.get(openAiCompatibleApiKeySecretName(first))));
      assert.isTrue(Option.isSome(yield* secrets.get(openAiCompatibleApiKeySecretName(hosted))));

      yield* serverSettings.modifySettings((settings) => {
        const { [first]: _removed, ...providerInstances } = settings.providerInstances;
        return Effect.succeed({ ...settings, providerInstances });
      });
      assert.isTrue(Option.isNone(yield* secrets.get(openAiCompatibleApiKeySecretName(first))));
      assert.isTrue(Option.isSome(yield* secrets.get(openAiCompatibleApiKeySecretName(second))));

      yield* serverSettings.updateSettings({
        providerInstances: {
          [second]: { driver: ProviderDriverKind.make("openaiCompatible") },
          [hosted]: { driver: ProviderDriverKind.make("openrouter") },
        },
      });
      assert.isTrue(Option.isNone(yield* secrets.get(openAiCompatibleApiKeySecretName(second))));
      assert.isTrue(Option.isNone(yield* secrets.get(openAiCompatibleApiKeySecretName(hosted))));
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "normalizes endpoint targets and clears keys across URL changes without reviving them",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsModule.ServerSettingsService;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const instanceId = ProviderInstanceId.make("local_endpoint");
        const secretName = openAiCompatibleApiKeySecretName(instanceId);
        const driver = ProviderDriverKind.make("lmstudio");
        const initial = yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: {
              driver,
              enabled: true,
              config: {},
            },
          },
        });
        assert.isTrue(initial.providerInstances[instanceId]?.enabled);
        assert.deepEqual(initial.providerInstances[instanceId]?.config, {
          baseUrl: "http://127.0.0.1:1234/v1",
          protocol: "chat-completions",
          defaultModel: "",
          customModels: [],
        });
        yield* secrets.set(secretName, new TextEncoder().encode("bound-key"));
        yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: { driver, enabled: true, config: { baseUrl: "http://127.0.0.1:1234/" } },
          },
        });
        assert.isTrue(Option.isSome(yield* secrets.get(secretName)));
        yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: {
              driver,
              enabled: true,
              config: { baseUrl: "https://example.test/proxy/v1/" },
            },
          },
        });
        assert.isTrue(Option.isNone(yield* secrets.get(secretName)));
        assert.deepEqual((yield* settings.getSettings).providerInstances[instanceId]?.config, {
          baseUrl: "https://example.test/proxy/v1",
          protocol: "chat-completions",
          defaultModel: "",
          customModels: [],
        });
        yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: { driver, enabled: true, config: { baseUrl: "http://127.0.0.1:1234" } },
          },
        });
        assert.isTrue(Option.isNone(yield* secrets.get(secretName)));
        yield* secrets.set(secretName, new TextEncoder().encode("replacement-key"));
        for (const baseUrl of ["file:///tmp/models", "https://user:password@example.test/v1"]) {
          const result = yield* settings
            .updateSettings({
              providerInstances: { [instanceId]: { driver, enabled: true, config: { baseUrl } } },
            })
            .pipe(Effect.result);
          assert.strictEqual(result._tag, "Failure");
          assert.isTrue(Option.isSome(yield* secrets.get(secretName)));
        }
        assert.deepEqual((yield* settings.getSettings).providerInstances[instanceId]?.config, {
          baseUrl: "http://127.0.0.1:1234/v1",
          protocol: "chat-completions",
          defaultModel: "",
          customModels: [],
        });
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("keeps endpoint credentials when the settings file cannot be replaced", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let blockedPath = "";
      const failingFs = FileSystem.FileSystem.of({
        ...fs,
        rename: (from, to) =>
          to === blockedPath
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "rename",
                  pathOrDescriptor: to,
                  description: "Test settings write failure",
                }),
              )
            : fs.rename(from, to),
      });
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettingsModule.ServerSettingsService;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const config = yield* ServerConfig.ServerConfig;
        const instanceId = ProviderInstanceId.make("endpoint");
        const driver = ProviderDriverKind.make("openaiCompatible");
        const initial = yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: { driver, enabled: true, config: { baseUrl: "http://first.test/v1" } },
          },
        });
        const key = openAiCompatibleApiKeySecretName(instanceId);
        yield* secrets.set(key, new TextEncoder().encode("retained-key"));
        const originalFile = yield* fs.readFileString(config.settingsPath);
        blockedPath = config.settingsPath;
        const result = yield* settings
          .updateSettings({
            providerInstances: {
              [instanceId]: { driver, enabled: true, config: { baseUrl: "http://second.test/v1" } },
            },
          })
          .pipe(Effect.result);
        assert.strictEqual(result._tag, "Failure");
        assert.isTrue(Option.isSome(yield* secrets.get(key)));
        assert.deepEqual(
          (yield* settings.getSettings).providerInstances,
          initial.providerInstances,
        );
        assert.strictEqual(yield* fs.readFileString(config.settingsPath), originalFile);
      }).pipe(
        Effect.provide(
          layerServerSettings().pipe(
            Layer.provide(Layer.succeed(FileSystem.FileSystem, failingFs)),
          ),
        ),
      );
    }),
  );

  it.effect(
    "does not publish a new endpoint when its previous credential cannot be removed",
    () => {
      const instanceId = ProviderInstanceId.make("endpoint");
      const key = openAiCompatibleApiKeySecretName(instanceId);
      const previous = new TextEncoder().encode("existing-key");
      const stored = new Map<string, Uint8Array>();
      const secrets = Layer.succeed(
        ServerSecretStore.ServerSecretStore,
        ServerSecretStore.ServerSecretStore.of({
          get: (name) => Effect.sync(() => Option.fromUndefinedOr(stored.get(name))),
          set: (name, value) =>
            Effect.sync(() => {
              stored.set(name, value);
            }),
          create: (name, value) =>
            Effect.sync(() => {
              stored.set(name, value);
            }),
          getOrCreateRandom: () => Effect.succeed(new Uint8Array()),
          remove: (name) =>
            name === key && stored.has(name)
              ? Effect.fail(
                  new ServerSecretStore.SecretStoreRemoveError({
                    resource: "endpoint credential",
                    cause: new Error("Test removal failure"),
                  }),
                )
              : Effect.sync(() => {
                  stored.delete(name);
                }),
        }),
      );
      const settingsLayer = ServerSettingsModule.layer.pipe(
        Layer.provideMerge(secrets),
        Layer.provideMerge(ManagedPolicy.layerTest()),
        Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "endpoint-secret-removal-" }),
        ),
      );
      return Effect.gen(function* () {
        const settings = yield* ServerSettingsModule.ServerSettingsService;
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const driver = ProviderDriverKind.make("openaiCompatible");
        const original = yield* settings.updateSettings({
          providerInstances: {
            [instanceId]: { driver, enabled: true, config: { baseUrl: "https://first.test/v1" } },
          },
        });
        stored.set(key, previous);
        const originalFile = yield* fs.readFileString(config.settingsPath);
        const result = yield* settings
          .updateSettings({
            providerInstances: {
              [instanceId]: {
                driver,
                enabled: true,
                config: { baseUrl: "https://second.test/v1" },
              },
            },
          })
          .pipe(Effect.result);
        assert.strictEqual(result._tag, "Failure");
        assert.deepEqual(stored.get(key), previous);
        assert.deepEqual(
          (yield* settings.getSettings).providerInstances,
          original.providerInstances,
        );
        assert.strictEqual(yield* fs.readFileString(config.settingsPath), originalFile);
      }).pipe(Effect.provide(settingsLayer));
    },
  );

  it.effect("stores sensitive provider instance environment values outside settings.json", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const instanceId = ProviderInstanceId.make("codex_personal");

      const next = yield* serverSettings.updateSettings({
        providerInstances: {
          [instanceId]: {
            driver: ProviderDriverKind.make("codex"),
            environment: [
              { name: "OPENROUTER_API_KEY", value: "sk-or-secret", sensitive: true },
              { name: "ANTHROPIC_BASE_URL", value: "https://openrouter.ai/api", sensitive: false },
            ],
            config: {},
          },
        },
      });

      assert.deepEqual(next.providerInstances[instanceId]?.environment, [
        {
          name: "OPENROUTER_API_KEY",
          value: "sk-or-secret",
          sensitive: true,
          valueRedacted: true,
        },
        { name: "ANTHROPIC_BASE_URL", value: "https://openrouter.ai/api", sensitive: false },
      ]);

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(raw, "sk-or-secret");
      assert.deepEqual(JSON.parse(raw).providerInstances.codex_personal.environment, [
        {
          name: "OPENROUTER_API_KEY",
          value: "",
          sensitive: true,
          valueRedacted: true,
        },
        { name: "ANTHROPIC_BASE_URL", value: "https://openrouter.ai/api", sensitive: false },
      ]);

      const roundTripped = yield* serverSettings.updateSettings({
        providerInstances: {
          [instanceId]: {
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex Personal",
            environment: [
              { name: "OPENROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true },
              { name: "ANTHROPIC_BASE_URL", value: "https://openrouter.ai/api", sensitive: false },
            ],
            config: {},
          },
        },
      });

      assert.equal(
        roundTripped.providerInstances[instanceId]?.environment?.[0]?.value,
        "sk-or-secret",
      );
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "keeps Bitbucket tokens in the secret store and tells clients only that one is set",
    () =>
      Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;

        const saved = yield* serverSettings.updateSettings({
          bitbucket: { email: "me@example.com", accessToken: "bb-access", apiToken: "bb-api" },
        });
        assert.deepEqual(saved.bitbucket, {
          email: "me@example.com",
          accessToken: "bb-access",
          apiToken: "bb-api",
        });

        const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
        assert.notInclude(raw, "bb-access");
        assert.notInclude(raw, "bb-api");
        assert.include(raw, "me@example.com");

        const forClient = ServerSettingsModule.redactServerSettingsForClient(saved, {
          secretReferences: true,
        }).bitbucket;
        assert.equal(forClient.email, "me@example.com");
        assert.notInclude(forClient.accessToken, "bb-access");
        assert.notInclude(forClient.apiToken, "bb-api");
        assert.isAbove(forClient.accessToken.length, 0);
        assert.isAbove(forClient.apiToken.length, 0);

        // A client echoing the redacted values back, or omitting them, keeps the saved tokens.
        yield* serverSettings.updateSettings({ bitbucket: forClient });
        yield* serverSettings.updateSettings({ bitbucket: { email: "other@example.com" } });
        assert.deepEqual((yield* serverSettings.getSettings).bitbucket, {
          email: "other@example.com",
          accessToken: "bb-access",
          apiToken: "bb-api",
        });

        const cleared = yield* serverSettings.updateSettings({ bitbucket: { accessToken: "" } });
        assert.equal(cleared.bitbucket.accessToken, "");
        assert.equal(cleared.bitbucket.apiToken, "bb-api");
        assert.isTrue(Option.isNone(yield* secrets.get("bitbucket-access-token")));
        assert.equal(
          ServerSettingsModule.redactServerSettingsForClient(cleared, { secretReferences: true })
            .bitbucket.accessToken,
          "",
        );
      }).pipe(Effect.provide(layerServerSettingsWithSecrets())),
  );

  it.effect("removes a Bitbucket secret once its token is cleared by hand in settings.json", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      // A token was saved, then the user deleted it from settings.json directly.
      yield* secrets.set("bitbucket-access-token", new TextEncoder().encode("stale-token"));
      yield* fileSystem.writeFileString(serverConfig.settingsPath, "{}");

      yield* serverSettings.updateSettings({ cursorKeychainUsageEnabled: true });

      assert.isTrue(Option.isNone(yield* secrets.get("bitbucket-access-token")));
    }).pipe(Effect.provide(layerServerSettingsWithSecrets())),
  );

  it.effect("moves a hand-edited Bitbucket token into the secret store when settings load", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* fileSystem.writeFileString(
        serverConfig.settingsPath,
        '{"bitbucket":{"accessToken":"hand-edited-token"}}',
      );

      // Loading alone moves it: no settings update is needed.
      const loaded = yield* serverSettings.getSettings;

      assert.equal(loaded.bitbucket.accessToken, "hand-edited-token");
      assert.notInclude(
        yield* fileSystem.readFileString(serverConfig.settingsPath),
        "hand-edited-token",
      );
      const stored = yield* secrets.get(
        sourceControlHostSecretName({ kind: "bitbucket", field: "accessToken", serverHost: null }),
      );
      assert.equal(
        Option.isSome(stored) ? new TextDecoder().decode(stored.value) : null,
        "hand-edited-token",
      );
    }).pipe(Effect.provide(layerServerSettingsWithSecrets())),
  );

  it.effect(
    "moves a hand-edited Bitbucket token into the secret store when a client echoes the marker",
    () =>
      Effect.gen(function* () {
        const serverConfig = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* fileSystem.writeFileString(
          serverConfig.settingsPath,
          '{"bitbucket":{"email":"me@example.com","apiToken":"hand-edited-token"}}',
        );

        // The form resends the redacted token when only the email changes.
        const forClient = ServerSettingsModule.redactServerSettingsForClient(
          yield* serverSettings.getSettings,
          { secretReferences: true },
        ).bitbucket;
        const updated = yield* serverSettings.updateSettings({
          bitbucket: { email: "new@example.com", apiToken: forClient.apiToken },
        });

        assert.equal(updated.bitbucket.apiToken, "hand-edited-token");
        assert.equal((yield* serverSettings.getSettings).bitbucket.apiToken, "hand-edited-token");
        assert.notInclude(
          yield* fileSystem.readFileString(serverConfig.settingsPath),
          "hand-edited-token",
        );
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("stores sensitive MCP env and header values outside settings.json", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;

      const next = yield* serverSettings.updateSettings({
        mcp: {
          servers: [
            {
              id: McpServerId.make("github"),
              name: "GitHub",
              enabled: true,
              scope: "global",
              providerRouting: { mode: "all" },
              transport: "stdio",
              command: "npx",
              args: ["-y", "@modelcontextprotocol/server-github"],
              env: {
                GITHUB_TOKEN: {
                  value: "ghp-secret",
                  sensitive: true,
                },
              },
            },
            {
              id: McpServerId.make("remote_docs"),
              name: "Remote Docs",
              enabled: true,
              scope: "global",
              providerRouting: { mode: "all" },
              transport: "http",
              url: "https://example.com/mcp",
              headers: {
                Authorization: {
                  value: "Bearer secret",
                  sensitive: true,
                },
              },
            },
          ],
        },
      });

      const github = next.mcp.servers[0];
      const remoteDocs = next.mcp.servers[1];
      assert.equal(github?.transport, "stdio");
      assert.equal(remoteDocs?.transport, "http");
      if (github?.transport !== "stdio" || remoteDocs?.transport !== "http") {
        return;
      }
      assert.deepEqual(github.env.GITHUB_TOKEN, {
        value: "ghp-secret",
        sensitive: true,
        valueRedacted: true,
      });
      assert.deepEqual(remoteDocs.headers.Authorization, {
        value: "Bearer secret",
        sensitive: true,
        valueRedacted: true,
      });

      const raw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(raw, "ghp-secret");
      assert.notInclude(raw, "Bearer secret");
      const persisted = JSON.parse(raw);
      assert.equal(persisted.mcp.servers[0].env.GITHUB_TOKEN.value, "");
      assert.equal(persisted.mcp.servers[1].headers.Authorization.value, "");

      const roundTripped = yield* serverSettings.updateSettings({
        mcp: {
          servers: [
            {
              ...github,
              env: {
                GITHUB_TOKEN: {
                  value: "",
                  sensitive: true,
                  valueRedacted: true,
                },
              },
            },
            {
              ...remoteDocs,
              headers: {
                Authorization: {
                  value: "",
                  sensitive: true,
                  valueRedacted: true,
                },
              },
            },
          ],
        },
      });

      const roundTrippedGithub = roundTripped.mcp.servers[0];
      const roundTrippedRemoteDocs = roundTripped.mcp.servers[1];
      assert.equal(roundTrippedGithub?.transport, "stdio");
      assert.equal(roundTrippedRemoteDocs?.transport, "http");
      if (
        roundTrippedGithub?.transport !== "stdio" ||
        roundTrippedRemoteDocs?.transport !== "http"
      ) {
        return;
      }
      assert.equal(roundTrippedGithub.env.GITHUB_TOKEN?.value, "ghp-secret");
      assert.equal(roundTrippedRemoteDocs.headers.Authorization?.value, "Bearer secret");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect(
    "persists voice options with coupled defaults and keeps project overrides independent",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const projectId = ProjectId.make("voice-project");
        const voice = {
          ...DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS,
          advancedMode: true,
          interpretationModelSelection: createModelSelection(
            ProviderInstanceId.make("codex"),
            "gpt-6-luna",
          ),
          cleanupModelSelection: createModelSelection(
            ProviderInstanceId.make("codex"),
            "gpt-6-luna",
          ),
          languageCodes: ["de", "en"],
        };
        const saved = yield* settings.updateSettings({
          speechTranscription: { assemblyAi: { voice } },
        });
        assert.deepEqual(saved.speechTranscription.assemblyAi.voice, voice);
        const persisted = yield* decodeServerSettingsJson(
          yield* fs.readFileString(config.settingsPath),
        );
        assert.deepEqual(persisted.speechTranscription.assemblyAi.voice, voice);

        const override = { ...voice, minTurnSilence: 600, automaticFileReferences: false };
        yield* settings.updateSettings({
          speechTranscription: { assemblyAi: { projectOverrides: { [projectId]: override } } },
        });
        const reset = yield* settings.updateSettings({
          speechTranscription: { assemblyAi: { voice: DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS } },
        });
        assert.deepEqual(
          reset.speechTranscription.assemblyAi.voice,
          DEFAULT_ASSEMBLY_AI_VOICE_SETTINGS,
        );
        assert.deepEqual(
          reset.speechTranscription.assemblyAi.projectOverrides[projectId],
          override,
        );
        const cleared = yield* settings.updateSettings({
          speechTranscription: { assemblyAi: { projectOverrides: { [projectId]: null } } },
        });
        assert.deepEqual(cleared.speechTranscription.assemblyAi.projectOverrides, {});
        const beforeInvalidSave = yield* fs.readFileString(config.settingsPath);
        yield* Effect.flip(
          settings.updateSettings({
            speechTranscription: { assemblyAi: { voice: { ...voice, minTurnSilence: 2_000 } } },
          }),
        );
        assert.equal(yield* fs.readFileString(config.settingsPath), beforeInvalidSave);
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("stores, preserves, replaces, redacts, and removes the AssemblyAI API key", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;

      const saved = yield* serverSettings.updateSettings({
        speechTranscription: {
          assemblyAi: { apiKey: { value: "assembly-secret-one", valueRedacted: false } },
        },
      });
      assert.deepEqual(saved.speechTranscription.assemblyAi.apiKey, {
        value: "assembly-secret-one",
        valueRedacted: true,
      });
      assert.deepEqual(
        redactServerSettingsForClient(saved, { secretReferences: true }).speechTranscription
          .assemblyAi.apiKey,
        {
          value: "",
          valueRedacted: true,
        },
      );

      const firstRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(firstRaw, "assembly-secret-one");

      const preserved = yield* serverSettings.updateSettings({
        speechTranscription: {
          assemblyAi: { apiKey: { value: "", valueRedacted: true } },
        },
      });
      assert.equal(preserved.speechTranscription.assemblyAi.apiKey.value, "assembly-secret-one");

      const replaced = yield* serverSettings.updateSettings({
        speechTranscription: {
          assemblyAi: { apiKey: { value: "assembly-secret-two", valueRedacted: false } },
        },
      });
      assert.equal(replaced.speechTranscription.assemblyAi.apiKey.value, "assembly-secret-two");
      const replacedRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.notInclude(replacedRaw, "assembly-secret-one");
      assert.notInclude(replacedRaw, "assembly-secret-two");

      const reset = yield* serverSettings.updateSettings({
        speechTranscription: {
          assemblyAi: { apiKey: { value: "", valueRedacted: false } },
        },
      });
      assert.deepEqual(reset.speechTranscription.assemblyAi.apiKey, { value: "" });

      const afterResetRoundTrip = yield* serverSettings.updateSettings({
        speechTranscription: {
          assemblyAi: { apiKey: { value: "", valueRedacted: true } },
        },
      });
      assert.equal(afterResetRoundTrip.speechTranscription.assemblyAi.apiKey.value, "");
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("persists and clears the atomic Fetch model selection", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const selection = createModelSelection(
        ProviderInstanceId.make("claude_work"),
        "claude-opus-4-6",
        [
          { id: "effort", value: "high" },
          { id: "serviceTier", value: "priority" },
        ],
      );

      const saved = yield* serverSettings.updateSettings({ fetchModelSelection: selection });
      assert.deepEqual(saved.fetchModelSelection, selection);
      const savedRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.deepEqual(JSON.parse(savedRaw).fetchModelSelection, selection);

      const reset = yield* serverSettings.updateSettings({ fetchModelSelection: null });
      assert.equal(reset.fetchModelSelection, null);
      const resetRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.equal(JSON.parse(resetRaw).fetchModelSelection, undefined);
    }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("stores and clears the dedicated voice translation model", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsService;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const selection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.6-luna", [
        { id: "reasoningEffort", value: "low" },
      ]);

      const saved = yield* serverSettings.updateSettings({
        voiceTranslationModelSelection: selection,
      });
      assert.deepEqual(saved.voiceTranslationModelSelection, selection);
      const savedRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.deepEqual(JSON.parse(savedRaw).voiceTranslationModelSelection, selection);

      const reset = yield* serverSettings.updateSettings({ voiceTranslationModelSelection: null });
      assert.equal(reset.voiceTranslationModelSelection, null);
      const resetRaw = yield* fileSystem.readFileString(serverConfig.settingsPath);
      assert.equal(JSON.parse(resetRaw).voiceTranslationModelSelection, undefined);
    }).pipe(Effect.provide(layerServerSettings())),
  );
});
