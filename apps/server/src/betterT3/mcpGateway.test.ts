import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  type ResolvedMcpServer,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as McpGatewayHttp from "../mcp/McpGatewayHttp.ts";
import type { McpThreadInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as McpSignInNotices from "../mcp/McpSignInNotices.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";

const codex = ProviderInstanceId.make("codex");
const work = ProviderInstanceId.make("codex-work");
const threadId = ThreadId.make("thread-1");
const server = {
  name: "docs",
  // Nothing listens on the discard port, so a request that goes out ends as 502.
  transport: { type: "http", url: "http://127.0.0.1:9/mcp", headers: [] },
} satisfies ResolvedMcpServer;

const scopeOn = (providerInstanceId: ProviderInstanceId): McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("environment-1"),
  requestNamespace: "session-1",
  thread: { threadId, providerSessionId: "session-1", providerInstanceId },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 0,
});

/** Sends one call to the user's server through the gateway, from a thread that runs on `codex`. */
const callFrom = (
  scope: () => McpThreadInvocationScope,
  options: { readonly token?: string; readonly onToken?: () => void } = {},
) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        McpGatewayHttp.layer.pipe(
          Layer.provide(
            Layer.mock(McpSessionRegistry.McpSessionRegistry)({
              resolve: () => Effect.sync(scope),
            }),
          ),
          Layer.provide(
            Layer.mock(McpGateway.McpGateway)({
              upstream: () =>
                Effect.succeed({
                  upstream: server,
                  ended: Effect.never,
                  active: Effect.succeed(true),
                  ownsSession: () => true,
                  claimSession: () => undefined,
                  setSignInRequired: () => undefined,
                  dropSession: () => undefined,
                }),
            }),
          ),
          Layer.provide(
            Layer.mock(McpClientOAuth.McpClientOAuth)({
              accessToken: () =>
                Effect.sync(() => {
                  options.onToken?.();
                  return options.token;
                }),
            }),
          ),
          Layer.provide(
            Layer.mock(McpSignInNotices.McpSignInNotices)({ announce: () => Effect.void }),
          ),
          Layer.provide(
            Layer.mock(ProjectionStore.ProjectionStoreV2)({
              getThreadShell: () =>
                Effect.succeed({ projectId: null, providerInstanceId: codex } as never),
            }),
          ),
          Layer.provide(
            ServerSettings.layerTest({
              mcpGatewayEnabled: true,
              mcpServers: { docs: { enabled: true, transport: server.transport } },
              mcpServerProviders: { docs: [work] },
            }),
          ),
        ),
        { disableLogger: true },
      ),
    ),
    ({ handler }) =>
      Effect.promise(() =>
        handler(
          new Request("http://127.0.0.1/mcp/up/docs", {
            method: "POST",
            headers: { authorization: "Bearer session", "content-type": "application/json" },
            body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read"}}',
          }),
        ),
      ).pipe(Effect.map((response) => response.status)),
    ({ dispose }) => Effect.promise(dispose),
  );

/** T3 holds no sign-in in these tests, so an admitted call is answered with "sign in". */
const ADMITTED = 401;

it.live("offers a server to the session's provider, not to the one its thread is on", () =>
  Effect.gen(function* () {
    expect(yield* callFrom(() => scopeOn(work))).toBe(ADMITTED);
    expect(yield* callFrom(() => scopeOn(codex))).toBe(404);
  }),
);

it.live("keeps the user's servers from chats that only read, Fetch workers and plan drafts", () =>
  Effect.gen(function* () {
    const session = scopeOn(work);
    const blocked: ReadonlyArray<McpThreadInvocationScope> = [
      { ...session, thread: { ...session.thread, interactionMode: "chat" } },
      { ...session, workspaceOnly: true },
      { ...session, capabilities: new Set(["deep-plan-chat-read"]) },
    ];
    for (const scope of blocked) expect(yield* callFrom(() => scope)).toBe(403);

    // The mode is read again right before the request goes out.
    let current = session;
    const changed = yield* callFrom(() => current, {
      token: "token",
      onToken: () => (current = blocked[0]!),
    });
    expect(changed).toBe(404);
    expect(yield* callFrom(() => session, { token: "token" })).toBe(502);
  }),
);
