import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL,
  LM_STUDIO_BASE_URL,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as TestProviderHost from "@t3tools/provider-testing/TestProviderHost";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import { ServerConfig } from "../../config.ts";
import { NoOpMcpConfigEngineLayer } from "../../mcp/testUtils.ts";
import { SubagentResourceGovernor } from "../../resourceProtection/SubagentResourceGovernor.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as WorkspaceContext from "../../workspace/WorkspaceContext.ts";
import * as WorkspaceFileSystem from "../../workspace/WorkspaceFileSystem.ts";

import { FIREWORKS_SERVERLESS_MODELS_URL } from "../openaiCompatible/OpenAiCompatibleProfile.ts";
import {
  FireworksDriver,
  LmStudioDriver,
  OpenAiCompatibleDriver,
} from "./OpenAiCompatibleDriver.ts";

const decodeCompatibleSettings = Schema.decodeSync(OpenAiCompatibleDriver.configSchema);
const decodeStudioSettings = Schema.decodeSync(LmStudioDriver.configSchema);
const decodeFireworksSettings = Schema.decodeSync(FireworksDriver.configSchema);

const testLayer = Layer.mergeAll(
  IdAllocator.layer,
  TestProviderHost.layer(),
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-compatible-driver-test-" }),
  ServerSettingsService.layerTest(),
  NoOpMcpConfigEngineLayer,
  Layer.mock(ServerSecretStore.ServerSecretStore)({ get: () => Effect.succeedNone }),
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({ shouldRunScopeWork: () => Effect.succeed(true) }),
  Layer.mock(SubagentResourceGovernor)({}),
  Layer.mock(WorkspaceContext.WorkspaceContext)({}),
  Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

describe("OpenAI-compatible endpoint drivers", () => {
  it("keeps both provider identities independent with disabled multi-instance defaults", () => {
    for (const [driver, kind, displayName, baseUrl] of [
      [OpenAiCompatibleDriver, "openaiCompatible", "OpenAI Compatible", ""],
      [LmStudioDriver, "lmstudio", "LM Studio", LM_STUDIO_BASE_URL],
    ] as const) {
      expect(driver.driverKind).toBe(kind);
      expect(driver.metadata).toEqual({ displayName, supportsMultipleInstances: true });
      const defaults = {
        enabled: false,
        protocol: "chat-completions",
        baseUrl,
        defaultModel: "",
        customModels: [],
      };
      const decodeSettings =
        driver === LmStudioDriver ? decodeStudioSettings : decodeCompatibleSettings;
      expect(driver.defaultConfig()).toEqual(defaults);
      expect(decodeSettings({})).toEqual(defaults);
      expect(
        decodeSettings({
          enabled: true,
          baseUrl: "http://localhost:5432/proxy/v1",
          defaultModel: "Example/Model:Q4_K_M",
        }),
      ).toMatchObject({
        enabled: true,
        baseUrl: "http://localhost:5432/proxy/v1",
        defaultModel: "Example/Model:Q4_K_M",
      });
    }
    expect(FireworksDriver.driverKind).toBe("fireworks");
    expect(FireworksDriver.metadata).toEqual({
      displayName: "Fireworks",
      supportsMultipleInstances: true,
    });
    const fireworksDefaults = { enabled: false, defaultModel: "auto", customModels: [] };
    expect(FireworksDriver.defaultConfig()).toEqual(fireworksDefaults);
    expect(decodeFireworksSettings({})).toEqual(fireworksDefaults);
  });

  it.effect("checks the Fireworks plan catalog and usage with the instance environment key", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const requests: Array<{ url: string; authorization: string | undefined }> = [];
        const client = HttpClient.make((request) => {
          requests.push({ url: request.url, authorization: request.headers.authorization });
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                object: "list",
                data: [
                  {
                    id: "firerouter/auto",
                    kind: "router",
                    usage_identifier: "auto",
                    display_name: "FireRouter Auto",
                  },
                ],
              }),
            ),
          );
        });
        const instance = yield* FireworksDriver.create({
          instanceId: ProviderInstanceId.make("fireworks"),
          displayName: undefined,
          enabled: true,
          environment: [{ name: "FIREWORKS_API_KEY", value: "fw_test_key", sensitive: true }],
          config: FireworksDriver.defaultConfig(),
        }).pipe(Effect.provideService(HttpClient.HttpClient, client));
        expect(yield* instance.snapshot.refresh).toMatchObject({
          driver: "fireworks",
          status: "ready",
          auth: { status: "authenticated", capabilities: { canDisconnect: false } },
          // The key names no seat here, so it has no plan and shows no limits.
          usageLimits: { windows: [], unavailable: { reason: "unsupported" } },
        });
        expect(new Set(requests.map(({ url }) => url))).toEqual(
          new Set([FIREWORKS_SERVERLESS_MODELS_URL, "https://api.fireworks.ai/verifyApiKey"]),
        );
        expect(new Set(requests.map(({ authorization }) => authorization))).toEqual(
          new Set(["Bearer fw_test_key"]),
        );
      }),
    ).pipe(Effect.provide(testLayer)),
  );

  it.effect("periodically checks only enabled, saved endpoints", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const requests: Array<string> = [];
        const client = HttpClient.make((request) => {
          requests.push(request.url);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, Response.json({ data: [{ id: "local-coder" }] })),
          );
        });
        for (const driver of [OpenAiCompatibleDriver, LmStudioDriver]) {
          const baseUrl = `http://${driver.driverKind.toLowerCase()}.test/v1`;
          const instance = yield* driver
            .create({
              instanceId: ProviderInstanceId.make(`${driver.driverKind}-saved`),
              displayName: "Saved endpoint",
              enabled: true,
              environment: [],
              config: { ...driver.defaultConfig(), baseUrl, defaultModel: "local-coder" },
            })
            .pipe(Effect.provideService(HttpClient.HttpClient, client));
          expect(yield* instance.snapshot.refresh).toMatchObject({
            instanceId: instance.instanceId,
            driver: driver.driverKind,
            status: "ready",
          });
          const previousChecks = requests.filter((url) => url === `${baseUrl}/models`).length;
          yield* TestClock.adjust(DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL);
          expect(requests.filter((url) => url === `${baseUrl}/models`).length).toBeGreaterThan(
            previousChecks,
          );
          yield* driver
            .create({
              instanceId: ProviderInstanceId.make(`${driver.driverKind}-disabled`),
              displayName: undefined,
              enabled: false,
              environment: [],
              config: { ...driver.defaultConfig(), baseUrl: "http://disabled.test/v1" },
            })
            .pipe(Effect.provideService(HttpClient.HttpClient, client));
        }
        yield* TestClock.adjust(DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL);
        expect(new Set(requests)).toEqual(
          new Set(["http://openaicompatible.test/v1/models", "http://lmstudio.test/v1/models"]),
        );
      }),
    ).pipe(Effect.provide(testLayer)),
  );
});
