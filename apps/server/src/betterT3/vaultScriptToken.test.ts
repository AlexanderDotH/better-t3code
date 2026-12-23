import { NodeHttpServer } from "@effect/platform-node";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  OnePasswordVaultError,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import { HttpBody, HttpClient, HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as OnePasswordVault from "../secrets/OnePasswordVault.ts";
import * as ServerSettings from "../serverSettings.ts";

const threadId = ThreadId.make("thread-vault");
const layerRegistry = McpSessionRegistry.layer.pipe(
  Layer.provide(
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getEnvironmentId: Effect.succeed(EnvironmentId.make("environment-vault-script")),
    }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.effect("gives vault threads a script token that only reaches the vault read route", () =>
  Effect.gen(function* () {
    const registry = yield* McpSessionRegistry.McpSessionRegistry;
    const withoutVault = yield* registry.issue({
      threadId: ThreadId.make("thread-no-vault"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(),
    });
    expect(withoutVault.config.agentEnvironment).toBeUndefined();

    const threadId = ThreadId.make("thread-vault");
    const issued = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["vault"]),
    });
    expect(issued.config.agentEnvironment?.T3_VAULT_URL).toBe(
      "http://127.0.0.1:43123/internal/vault/read",
    );
    const scriptToken = issued.config.agentEnvironment?.T3_VAULT_TOKEN ?? "";
    expect(yield* registry.resolve(scriptToken)).toBeUndefined();
    const mcpToken = issued.config.authorizationHeader.slice("Bearer ".length);
    expect(yield* registry.resolve(mcpToken, "vault-script")).toBeUndefined();
    const script = yield* registry.resolve(scriptToken, "vault-script");
    expect(script?.thread).toEqual({
      threadId,
      providerSessionId: issued.config.providerSessionId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      subagent: false,
    });
    expect(script?.capabilities).toEqual(new Set(["vault-script"]));

    yield* registry.bindDeepPlan(threadId, undefined, { workspaceWriteEnabled: true });
    expect((yield* registry.resolve(scriptToken, "vault-script"))?.capabilities).toEqual(
      new Set(["vault-script"]),
    );

    yield* registry.bindDeepPlan(threadId, undefined, { interactionMode: "chat" });
    expect(yield* registry.resolve(scriptToken, "vault-script")).toBeUndefined();
    yield* registry.bindDeepPlan(threadId, undefined, { interactionMode: "default" });
    expect(yield* registry.resolve(scriptToken, "vault-script")).toBeDefined();

    yield* registry.revokeProviderSession(issued.config.providerSessionId);
    expect(yield* registry.resolve(scriptToken, "vault-script")).toBeUndefined();
  }).pipe(
    Effect.provide(
      layerRegistry.pipe(
        Layer.provide(
          Layer.mock(HttpServer.HttpServer)({
            address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 43123),
          }),
        ),
      ),
    ),
  ),
);

it.effect("reads cached vault values only for a thread's script token on loopback", () => {
  const reads: Array<unknown> = [];
  let vaultFailure: OnePasswordVaultError | undefined;
  const layerVault = Layer.mock(OnePasswordVault.OnePasswordVault)({
    scriptRead: (input) => {
      reads.push(input);
      return vaultFailure === undefined
        ? Effect.succeed({ values: { "op://Dev/API/credential": "cached-secret" } })
        : Effect.fail(vaultFailure);
    },
  });
  return Effect.scoped(
    Effect.gen(function* () {
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      const issued = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
        capabilities: new Set(["vault"]),
      });
      const mcpToken = issued.config.authorizationHeader.slice("Bearer ".length);
      const scriptToken = issued.config.agentEnvironment?.T3_VAULT_TOKEN ?? "";
      expect(scriptToken).not.toBe("");
      yield* HttpRouter.serve(
        McpHttpServer.layerBetterT3Routes.pipe(
          Layer.provide(layerVault),
          Layer.provide(ServerSettings.layerTest()),
        ),
        { disableListenLog: true, disableLogger: true },
      ).pipe(Layer.build);
      const httpClient = yield* HttpClient.HttpClient;
      const read = (
        token: string | undefined,
        options: { readonly body?: string; readonly headers?: Record<string, string> } = {},
      ) =>
        httpClient
          .post("/internal/vault/read", {
            headers: {
              ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
              ...options.headers,
            },
            body: HttpBody.text(
              options.body ?? `{"refs":["op://Dev/API/credential","op://Dev/Missing/password"]}`,
              "application/json",
            ),
          })
          .pipe(
            Effect.flatMap((response) =>
              response.json.pipe(
                Effect.map((body) => ({
                  status: response.status,
                  cacheControl: response.headers["cache-control"],
                  body,
                })),
              ),
            ),
          );

      for (const token of [undefined, "unknown-token"]) {
        expect((yield* read(token)).status).toBe(401);
      }
      expect((yield* read(mcpToken)).status).toBe(401);
      expect(yield* read(scriptToken, { headers: { "x-forwarded-host": "t3.example" } })).toEqual({
        status: 403,
        cacheControl: "no-store",
        body: { error: "forwarded_request" },
      });
      for (const body of ["not json", `{"refs":[]}`, `{"refs":[""]}`]) {
        expect(yield* read(scriptToken, { body })).toEqual({
          status: 400,
          cacheControl: "no-store",
          body: { error: "invalid_request" },
        });
      }
      expect(reads).toEqual([]);

      expect(yield* read(scriptToken)).toEqual({
        status: 200,
        cacheControl: "no-store",
        body: { values: { "op://Dev/API/credential": "cached-secret" } },
      });
      expect(reads).toEqual([{ refs: ["op://Dev/API/credential", "op://Dev/Missing/password"] }]);

      vaultFailure = new OnePasswordVaultError({ reason: "agent_access_disabled" });
      expect(yield* read(scriptToken)).toEqual({
        status: 403,
        cacheControl: "no-store",
        body: { error: "vault_unavailable" },
      });

      yield* registry.revokeThread(threadId);
      expect((yield* read(scriptToken)).status).toBe(401);
    }),
  ).pipe(Effect.provide(layerRegistry.pipe(Layer.provideMerge(NodeHttpServer.layerTest))));
});

it.effect("refuses a script token at the MCP endpoint and ends it with its session", () => {
  const messages: Array<unknown> = [];
  const logger = Logger.make(({ message }) => messages.push(message));
  return Effect.scoped(
    Effect.gen(function* () {
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      const { config } = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
        capabilities: new Set(["vault"]),
      });
      yield* HttpRouter.serve(
        Layer.merge(
          McpHttpServer.layerMcpTransport(Layer.empty),
          McpHttpServer.layerBetterT3Routes,
        ).pipe(
          Layer.provide(
            Layer.mock(OnePasswordVault.OnePasswordVault)({
              scriptRead: () => Effect.succeed({ values: {} }),
            }),
          ),
          Layer.provide(ServerSettings.layerTest()),
        ),
        { disableListenLog: true, disableLogger: true },
      ).pipe(Layer.build);
      const httpClient = yield* HttpClient.HttpClient;
      const post = (path: string, authorization: string, body: string) =>
        httpClient.post(path, {
          headers: { accept: "application/json, text/event-stream", authorization },
          body: HttpBody.text(body, "application/json"),
        });
      const openMcp = (authorization: string) =>
        post(
          "/mcp",
          authorization,
          `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"vault-script-test","version":"1.0.0"}}}`,
        );
      const readVault = (authorization: string) =>
        post("/internal/vault/read", authorization, `{"refs":["op://Dev/API/credential"]}`);

      const scriptToken = config.agentEnvironment?.T3_VAULT_TOKEN ?? "";
      const script = `Bearer ${scriptToken}`;
      expect((yield* openMcp(config.authorizationHeader)).status).toBe(200);
      const refused = yield* openMcp(script);
      expect(refused.status).toBe(401);
      expect(messages.at(-1)).toEqual([
        "rejected MCP request with an unusable credential",
        { reason: "unknown_or_expired_token" },
      ]);
      expect(yield* refused.text).not.toContain(scriptToken);
      expect(JSON.stringify([refused.headers, messages])).not.toContain(scriptToken);
      expect((yield* readVault(script)).status).toBe(200);

      yield* registry.revokeProviderSession(config.providerSessionId);
      expect((yield* openMcp(config.authorizationHeader)).status).toBe(401);
      expect((yield* readVault(script)).status).toBe(401);
    }),
  ).pipe(
    Effect.provide(
      layerRegistry.pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provideMerge(Logger.layer([logger], { mergeWithExisting: false })),
      ),
    ),
  );
});
