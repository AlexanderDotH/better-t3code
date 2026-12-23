import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  OnePasswordVaultError,
  ProviderInstanceId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as VaultHandlers from "../mcp/toolkits/vault/handlers.ts";
import { VaultToolkit } from "../mcp/toolkits/vault/tools.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import * as PlanModeTool from "./planModeTool.ts";

const declaredFailure = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text" ? JSON.parse(text.text) : undefined;
};

const threadId = ThreadId.make("better-t3-toolkits-thread");
const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("better-t3-toolkits-environment"),
  requestNamespace: "better-t3-toolkits-session",
  thread: {
    threadId,
    providerSessionId: "better-t3-toolkits-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "better-t3-toolkits", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "better-t3-toolkits", version: "1" },
  },
  getClient: Effect.die("unused"),
});

it.effect("only allows Plan Mode entry with the calling Build turn's grant", () => {
  const grant = { runId: RunId.make("active-run"), attemptId: RunAttemptId.make("active-attempt") };
  return Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const call = (thread: McpInvocationContext.McpInvocationScope["thread"]) =>
      server
        .callTool({ name: "t3_enter_plan_mode", arguments: {} })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, { ...scope, thread }),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
    const chat = yield* call({
      ...scope.thread!,
      interactionMode: "chat",
      planModeEntry: grant,
    }).pipe(Effect.flip);
    expect(chat).toMatchObject({ _tag: "InvalidParams" });
    const unbound = yield* call({ ...scope.thread!, interactionMode: "default" });
    expect(declaredFailure(unbound)).toMatchObject({ code: "capability_denied" });
    const outsideThread = yield* call(undefined).pipe(Effect.flip);
    expect(outsideThread).toMatchObject({ _tag: "InvalidParams" });
    const build = yield* call({
      ...scope.thread!,
      interactionMode: "default",
      planModeEntry: grant,
    });
    expect(build.isError, JSON.stringify(build.content)).toBe(false);
    expect(build.structuredContent).toMatchObject({ sequence: 42, interactionMode: "plan" });
  }).pipe(
    Effect.provide(
      McpHttpServer.toolkitRegistration(PlanModeTool.PlanModeToolkit, PlanModeTool.layer).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
            dispatch: (command) =>
              Effect.sync(() => {
                expect(command).toMatchObject({
                  type: "thread.plan-mode.enter",
                  threadId,
                  ...grant,
                });
                return { sequence: 42, storedEvents: [] };
              }),
          }),
        ),
      ),
    ),
  );
});

it.effect("lists 1Password tools only to a vault credential and returns live refusals", () => {
  const vaultScope = { ...scope, capabilities: new Set(["orchestration", "vault"] as const) };
  return Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const listed = (invocation: McpInvocationContext.McpInvocationScope) =>
      Effect.sync(() =>
        server.tools
          .filter(
            ({ tool, annotations }) =>
              tool.name.startsWith("t3_vault_") &&
              Context.getOrUndefined(
                annotations,
                McpSchema.EnabledWhen,
              )?.(client.initializePayload),
          )
          .map(({ tool }) => tool.name),
      ).pipe(Effect.provideService(McpInvocationContext.McpInvocationContext, invocation));
    expect(yield* listed(vaultScope)).toEqual([
      "t3_vault_search",
      "t3_vault_use",
      "t3_vault_change",
    ]);
    expect(yield* listed(scope)).toEqual([]);

    const search = (invocation: McpInvocationContext.McpInvocationScope) =>
      server
        .callTool({ name: "t3_vault_search", arguments: { query: "github" } })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
    // A provider that listed the tools before the credential lost `vault` still gets refused.
    expect((yield* search(scope).pipe(Effect.flip)).message).toBe(
      "Tool 't3_vault_search' not found",
    );
    // The credential still holds `vault`, but the user turned agent access off since it was issued.
    const refused = yield* search(vaultScope);
    expect(declaredFailure(refused)).toEqual({
      _tag: "VaultMcpFailure",
      code: "agent_access_disabled",
      message: new OnePasswordVaultError({ reason: "agent_access_disabled" }).message,
    });
  }).pipe(
    Effect.provide(
      McpHttpServer.toolkitRegistration(VaultToolkit, VaultHandlers.layer).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
        Layer.provide(
          Layer.mock(OnePasswordVault.OnePasswordVault)({
            agentSearch: () =>
              Effect.fail(new OnePasswordVaultError({ reason: "agent_access_disabled" })),
          }),
        ),
      ),
    ),
  );
});
