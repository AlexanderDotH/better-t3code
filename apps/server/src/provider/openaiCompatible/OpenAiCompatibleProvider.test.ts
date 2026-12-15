import { describe, expect, it } from "@effect/vitest";
import type { OpenAiCompatibleSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import {
  OpenAiCompatibleCredentialStoreError,
  type OpenAiCompatibleResolvedCredential,
} from "./OpenAiCompatibleCredentialStore.ts";
import {
  decodeOpenAiCompatibleModelCatalog,
  OpenAiCompatibleModelCatalogError,
} from "./OpenAiCompatibleModelCatalog.ts";
import { FIREWORKS_BASE_URL, OPENAI_COMPATIBLE_PROFILES } from "./OpenAiCompatibleProfile.ts";
import { checkOpenAiCompatibleProviderStatus } from "./OpenAiCompatibleProvider.ts";
import {
  OpenAiCompatibleAuthenticationError,
  OpenAiCompatibleHttpError,
} from "./OpenAiCompatibleTransport.ts";

const SETTINGS = {
  enabled: true,
  protocol: "chat-completions",
  baseUrl: "http://localhost:1234/v1",
  defaultModel: "local/Model-Q4_K_M",
  customModels: [],
} as const satisfies OpenAiCompatibleSettings;

const dependencies = {
  displayName: "LM Studio",
  resolveCredential: Effect.succeed(Option.none<OpenAiCompatibleResolvedCredential>()),
  listModels: decodeOpenAiCompatibleModelCatalog({ data: [{ id: SETTINGS.defaultModel }] }),
};

const FIREWORKS_SETTINGS = {
  ...SETTINGS,
  baseUrl: FIREWORKS_BASE_URL,
  defaultModel: "auto",
} as const satisfies OpenAiCompatibleSettings;

const fireworks = {
  displayName: "Fireworks",
  profile: OPENAI_COMPATIBLE_PROFILES.fireworks,
  resolveCredential: Effect.succeedSome<OpenAiCompatibleResolvedCredential>({
    apiKey: Redacted.make("fw_test_key"),
    source: "stored",
  }),
  listModels: Effect.succeed([
    {
      id: "auto",
      name: "FireRouter Auto",
      toolCapabilities: {},
      isCustom: false,
      isVerified: true,
    },
    {
      id: "glm-5p3",
      name: "GLM 5.3",
      toolCapabilities: { tools: true },
      isCustom: false,
      isVerified: true,
    },
  ]),
};

describe("OpenAI-compatible provider status", () => {
  it.effect("keeps disabled and unconfigured instances free of credential and network probes", () =>
    Effect.gen(function* () {
      for (const settings of [
        { ...SETTINGS, enabled: false },
        { ...SETTINGS, baseUrl: "" },
      ]) {
        const snapshot = yield* checkOpenAiCompatibleProviderStatus(settings, {
          ...dependencies,
          resolveCredential: Effect.die("Unconfigured providers must not read credentials"),
          listModels: Effect.die("Unconfigured providers must not probe endpoints"),
        });
        expect(snapshot.status).toBe(settings.enabled ? "warning" : "disabled");
        expect(snapshot.models).toEqual([]);
      }
    }),
  );

  it.effect("makes a saved keyless endpoint ready without claiming unsupported capabilities", () =>
    Effect.gen(function* () {
      const snapshot = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, dependencies);
      expect(snapshot).toMatchObject({
        status: "ready",
        auth: {
          status: "unknown",
          type: "api-key-optional",
          capabilities: { canDisconnect: false },
        },
        nativeSubagents: { toolName: "spawn_agent" },
        models: [
          { slug: SETTINGS.defaultModel, isDefault: true, isSelectable: true, isVerified: true },
        ],
      });
      expect(snapshot.models[0]?.capabilities?.inputModalities).toEqual(["text"]);
      expect(snapshot.models[0]?.capabilities?.outputModalities).toEqual(["text"]);
      expect(snapshot.models[0]?.capabilities?.optionDescriptors).toEqual([]);
    }),
  );

  it.effect("keeps exact manual IDs usable when the catalog is missing or empty", () =>
    Effect.gen(function* () {
      for (const listModels of [
        Effect.fail(
          new OpenAiCompatibleHttpError({
            operation: "models",
            category: "catalog-not-found",
            status: 404,
            message: "No catalog",
          }),
        ),
        Effect.succeed([]),
      ]) {
        const snapshot = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, {
          ...dependencies,
          listModels,
        });
        expect(snapshot).toMatchObject({
          status: "ready",
          models: [
            {
              slug: SETTINGS.defaultModel,
              isCustom: true,
              isVerified: false,
              isSelectable: true,
              isDefault: true,
            },
          ],
        });
        expect(snapshot.message).toMatch(/unverified|not been verified/);
      }

      const settings = { ...SETTINGS, defaultModel: "" };
      const missing = yield* checkOpenAiCompatibleProviderStatus(settings, {
        ...dependencies,
        listModels: Effect.fail(
          new OpenAiCompatibleHttpError({
            operation: "models",
            category: "catalog-not-found",
            status: 405,
            message: "No catalog",
          }),
        ),
      });
      const empty = yield* checkOpenAiCompatibleProviderStatus(settings, {
        ...dependencies,
        listModels: Effect.succeed([]),
      });
      expect(missing).toMatchObject({
        status: "warning",
        message: expect.stringContaining("does not provide a model list"),
      });
      expect(empty).toMatchObject({
        status: "warning",
        message: expect.stringContaining("returned no models"),
      });
    }),
  );

  it.effect(
    "keeps manual models visible while distinguishing network, auth, and catalog failures",
    () =>
      Effect.gen(function* () {
        const failures = [
          [
            new OpenAiCompatibleHttpError({
              operation: "models",
              category: "network",
              message: "private-error",
            }),
            "could not be reached",
          ],
          [
            new OpenAiCompatibleHttpError({
              operation: "models",
              category: "timeout",
              message: "private-error",
            }),
            "timed out",
          ],
          [
            new OpenAiCompatibleHttpError({
              operation: "models",
              category: "rate-limit",
              status: 429,
              message: "private-error",
            }),
            "rate limited",
          ],
          [
            new OpenAiCompatibleHttpError({
              operation: "models",
              category: "service-unavailable",
              status: 503,
              message: "private-error",
            }),
            "temporarily unavailable",
          ],
          [
            new OpenAiCompatibleAuthenticationError({ status: 401, message: "private-error" }),
            "requires an API key",
          ],
          [
            new OpenAiCompatibleModelCatalogError({ message: "private-error" }),
            "invalid or unsupported model response",
          ],
        ] as const;
        for (const [error, message] of failures) {
          const snapshot = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, {
            ...dependencies,
            listModels: Effect.fail(error),
          });
          expect(snapshot).toMatchObject({
            status: "error",
            message: expect.stringContaining(message),
          });
          expect(snapshot.models).toMatchObject([
            { slug: SETTINGS.defaultModel, isVerified: false },
          ]);
          expect(snapshot.nativeSubagents).toBeUndefined();
          expect(snapshot.fetchWorkers).toBeUndefined();
          expect(snapshot.message).not.toContain("private-error");
        }

        const rejected = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, {
          ...dependencies,
          resolveCredential: Effect.succeedSome<OpenAiCompatibleResolvedCredential>({
            apiKey: Redacted.make("saved-secret"),
            source: "stored",
          }),
          listModels: Effect.fail(
            new OpenAiCompatibleAuthenticationError({ status: 403, message: "saved-secret" }),
          ),
        });
        expect(rejected).toMatchObject({
          auth: { status: "unauthenticated", capabilities: { canDisconnect: true } },
          message: expect.stringContaining("rejected the saved API key"),
        });
        expect(rejected.message).not.toContain("saved-secret");
      }),
  );

  it.effect("asks for a Fireworks key without probing while still listing Nexus Auto", () =>
    Effect.gen(function* () {
      const snapshot = yield* checkOpenAiCompatibleProviderStatus(FIREWORKS_SETTINGS, {
        ...fireworks,
        resolveCredential: Effect.succeedNone,
        listModels: Effect.die("Fireworks must not be probed without an API key"),
      });
      expect(snapshot).toMatchObject({
        status: "warning",
        message: "Add your Fireworks API key in provider settings.",
        auth: {
          status: "unauthenticated",
          type: "api-key",
          capabilities: { canDisconnect: false, credential: { placeholder: "fw_…" } },
        },
        models: [{ slug: "auto", name: "Nexus Auto", isDefault: true, isSelectable: true }],
      });
    }),
  );

  it.effect("lists Nexus Auto first with reasoning efforts and keeps it on plan errors", () =>
    Effect.gen(function* () {
      const ready = yield* checkOpenAiCompatibleProviderStatus(FIREWORKS_SETTINGS, fireworks);
      expect(ready).toMatchObject({
        status: "ready",
        auth: { status: "authenticated", type: "api-key", label: "API key saved" },
        models: [
          { slug: "auto", name: "Nexus Auto", isDefault: true, isVerified: true },
          { slug: "glm-5p3", name: "GLM 5.3" },
        ],
      });
      expect(ready.models).toHaveLength(2);
      expect(ready.models[0]?.capabilities?.contextWindow?.maxTokens).toBe(1_048_575);
      for (const model of ready.models) {
        expect(model.capabilities?.optionDescriptors).toEqual([
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select",
            options: OPENAI_COMPATIBLE_PROFILES.fireworks.reasoningEfforts,
          },
        ]);
      }

      const forbiddenCatalog = yield* checkOpenAiCompatibleProviderStatus(FIREWORKS_SETTINGS, {
        ...fireworks,
        listModels: Effect.fail(
          new OpenAiCompatibleHttpError({
            operation: "models",
            category: "catalog-not-found",
            status: 403,
            message: "Forbidden",
          }),
        ),
      });
      expect(forbiddenCatalog).toMatchObject({
        status: "ready",
        auth: { status: "authenticated" },
        message: "Fireworks did not return a model list for this key. Nexus Auto is available.",
        models: [{ slug: "auto", isDefault: true }],
      });

      const unpaid = yield* checkOpenAiCompatibleProviderStatus(FIREWORKS_SETTINGS, {
        ...fireworks,
        listModels: Effect.fail(
          new OpenAiCompatibleHttpError({
            operation: "models",
            category: "payment-required",
            status: 402,
            message: "Fireworks needs credits or an active plan for this API key.",
          }),
        ),
      });
      expect(unpaid).toMatchObject({
        status: "error",
        message: "Fireworks needs credits or an active plan for this API key.",
        models: [{ slug: "auto" }],
      });

      const rejectedEnvironmentKey = yield* checkOpenAiCompatibleProviderStatus(
        FIREWORKS_SETTINGS,
        {
          ...fireworks,
          resolveCredential: Effect.succeedSome<OpenAiCompatibleResolvedCredential>({
            apiKey: Redacted.make("fw_test_key"),
            source: "environment",
          }),
          listModels: Effect.fail(
            new OpenAiCompatibleAuthenticationError({ status: 401, message: "fw_test_key" }),
          ),
        },
      );
      expect(rejectedEnvironmentKey).toMatchObject({
        status: "error",
        auth: { status: "unauthenticated", capabilities: { canDisconnect: false } },
        message: "Fireworks rejected the API key from FIREWORKS_API_KEY.",
      });
    }),
  );

  it.effect("does not probe when secure credential storage fails", () =>
    Effect.gen(function* () {
      const snapshot = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, {
        ...dependencies,
        resolveCredential: Effect.fail(
          new OpenAiCompatibleCredentialStoreError({ operation: "read", message: "private-error" }),
        ),
        listModels: Effect.die("Credentials must be resolved before a network request"),
      });
      expect(snapshot).toMatchObject({
        status: "error",
        auth: { status: "error" },
        message: expect.stringContaining("secure storage"),
      });
    }),
  );

  it.effect(
    "keeps incompatible catalog models visible and prevents them becoming the default",
    () =>
      Effect.gen(function* () {
        const snapshot = yield* checkOpenAiCompatibleProviderStatus(SETTINGS, {
          ...dependencies,
          listModels: decodeOpenAiCompatibleModelCatalog({
            data: [
              { id: SETTINGS.defaultModel, capabilities: { trained_for_tool_use: false } },
              { id: "selectable", supported_parameters: ["tools"] },
            ],
          }),
        });
        expect(snapshot.status).toBe("warning");
        expect(snapshot.models).toMatchObject([
          {
            slug: SETTINGS.defaultModel,
            isSelectable: false,
            unavailableReason: expect.stringContaining("tool calling"),
          },
          { slug: "selectable", isSelectable: true },
        ]);
        expect(snapshot.models[0]?.isDefault).toBeUndefined();
        expect(snapshot.nativeSubagents).toBeUndefined();
      }),
  );
});
