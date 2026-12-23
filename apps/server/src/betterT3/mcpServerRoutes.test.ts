import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  McpServerName,
  ProjectId,
  ProviderInstanceId,
  type ServerSettings,
  type ServerSettingsPatch,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as Environment from "../environment/ServerEnvironment.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpSignInNotices from "../mcp/McpSignInNotices.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as EnvironmentHandlers from "../mcp/toolkits/environment/handlers.ts";
import { EnvironmentToolkit } from "../mcp/toolkits/environment/tools.ts";
import * as McpSignIn from "../mcpApps/McpSignIn.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Projects from "../project/ProjectService.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as Settings from "../serverSettings.ts";

const environmentId = EnvironmentId.make("environment:preferences");
const threadId = ThreadId.make("thread:preferences");
const projectId = ProjectId.make("project:preferences");

const layerToolkit = (
  settings: ServerSettings,
  updateSettings: (patch: ServerSettingsPatch) => ServerSettings,
) =>
  McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ThreadCommandExecutor.layer,
        Layer.mock(McpSignIn.McpSignIn)({
          saveServer: ({ name, config, providers }) =>
            Effect.sync(() =>
              updateSettings({
                mcpServers: { [name]: config },
                ...(providers === undefined ? {} : { mcpServerProviders: { [name]: providers } }),
              }),
            ),
        }),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId,
          requestNamespace: "provider:preferences",
          thread: {
            threadId,
            providerSessionId: "provider:preferences",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
        }),
        Layer.mock(Settings.ServerSettingsService)({
          getSettings: Effect.succeed(settings),
          updateSettings: (patch) => Effect.sync(() => updateSettings(patch)),
        }),
        Layer.mock(Environment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId,
            label: "Test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(Projects.ProjectService)({}),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(HostResources.HostResources)({}),
      ),
    ),
  );

it.effect("saves a server together with the providers it goes to", () => {
  const providers = [ProviderInstanceId.make("codex-work")];
  let saved: ServerSettingsPatch | undefined;
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const result = yield* toolkit
      .handle("t3_mcp_server_update", {
        name: "linear",
        server: { providers, url: "https://mcp.linear.app/mcp" },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(saved?.mcpServerProviders).toEqual({ linear: providers });
    expect(result.at(-1)?.result).toMatchObject({
      servers: { linear: { providers, enabled: true, url: "https://mcp.linear.app/mcp" } },
    });
  }).pipe(
    Effect.provide(
      layerToolkit(DEFAULT_SERVER_SETTINGS, (patch) => {
        saved = patch;
        return {
          ...DEFAULT_SERVER_SETTINGS,
          mcpServers: { linear: patch.mcpServers!.linear! },
          mcpServerProviders: { linear: patch.mcpServerProviders!.linear! },
        };
      }),
    ),
  );
});

it.effect("changing only providers preserves stored values and rejects project routing", () => {
  const providers = [ProviderInstanceId.make("codex-work")];
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    mcpServers: {
      notes: {
        enabled: true,
        transport: {
          type: "stdio" as const,
          command: "notes",
          args: [],
          env: [{ name: "KEY", value: "private", sensitive: true }],
        },
      },
    },
    mcpServerProviders: { notes: providers },
  };
  return Effect.gen(function* () {
    const toolkit = yield* EnvironmentToolkit;
    const listed = yield* toolkit
      .handle("t3_mcp_servers_read", {})
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(listed.at(-1)?.result).toMatchObject({
      servers: { notes: { providers, env: { KEY: { stored: true } } } },
    });
    const rejected = yield* toolkit
      .handle("t3_mcp_server_update", { name: "notes", projectId, server: { providers: "all" } })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(rejected.at(-1)?.result).toMatchObject({ code: "invalid_request" });
    const result = yield* toolkit
      .handle("t3_mcp_server_update", { name: "notes", server: { providers: "all" } })
      .pipe(Stream.unwrap, Stream.runCollect);
    expect(result.at(-1)?.result).toMatchObject({
      servers: { notes: { providers: "all", env: { KEY: { stored: true } } } },
    });
  }).pipe(
    Effect.provide(
      layerToolkit(settings, (patch) => {
        expect(patch).toEqual({ mcpServerProviders: { notes: null } });
        return { ...settings, mcpServerProviders: {} };
      }),
    ),
  );
});

it.effect("asks a thread to sign in only to a server its provider gets", () => {
  const notices: Array<string> = [];
  const layerSignIn = McpSignIn.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(McpSignInNotices.McpSignInNotices)({
          announce: (_thread, server) => Effect.sync(() => void notices.push(server)),
        }),
        Layer.mock(McpGateway.McpGateway)({
          serverChanged: () => Effect.void,
          threadsOffering: () => Effect.succeed([]),
        }),
        Layer.mock(McpClientOAuth.McpClientOAuth)({
          status: () => Effect.succeed("signedOut"),
          holdsToken: () => Effect.succeed(false),
        }),
        Settings.layerTest({ mcpGatewayEnabled: true }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: () =>
            Effect.succeed({
              ...liveThreadShell(threadId),
              providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            }),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({}),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
      ),
    ),
  );
  return Effect.gen(function* () {
    const service = yield* McpSignIn.McpSignIn;
    const added = {
      threadId,
      name: McpServerName.make("added"),
      config: {
        enabled: true,
        transport: { type: "http" as const, url: "https://added.example/mcp", headers: [] },
      },
    };
    const providers = [ProviderInstanceId.make("codex")];
    const restricted = yield* service.saveServer({ ...added, providers });
    expect(restricted.mcpServerProviders[added.name]).toEqual(providers);
    expect(notices).toEqual([]);

    const open = yield* service.saveServer({ ...added, providers: null });
    expect(open.mcpServerProviders).not.toHaveProperty(added.name);
    expect(notices).toEqual(["added"]);
  }).pipe(Effect.provide(layerSignIn));
});
