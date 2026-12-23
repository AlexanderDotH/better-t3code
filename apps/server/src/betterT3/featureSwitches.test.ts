import { NodeHttpServer } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { HttpBody, HttpClient, HttpRouter } from "effect/http";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as ServerSettings from "../serverSettings.ts";

it.effect("lists the tools of a switched feature only while its switch is on", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const token = "switchesToken";
      const scope: McpInvocationContext.McpThreadInvocationScope = {
        environmentId: EnvironmentId.make("environment-switches"),
        requestNamespace: token,
        thread: {
          threadId: ThreadId.make("thread-switches"),
          providerSessionId: token,
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration", "coordination"]),
        issuedAt: 1,
      };
      const SwitchedToolkit = Toolkit.make(
        Tool.make("always", { description: "Has no switch.", success: Schema.Void }),
        Tool.make("general", {
          description: "General delegation availability.",
          success: Schema.Void,
        }).annotate(
          McpSchema.EnabledWhen,
          McpInvocationContext.hasThreadCapability("coordination", "agent.generalSubagents"),
        ),
        Tool.make("project_agents", {
          description: "Project coordination availability.",
          success: Schema.Void,
        }).annotate(
          McpSchema.EnabledWhen,
          McpInvocationContext.hasThreadCapability("coordination", "agent.projectCoordination"),
        ),
      );
      const settingsContext = yield* Layer.build(
        ServerSettings.layerTest({
          betterT3Environment: {
            version: 1,
            initialization: "clean-install",
            flags: { "agent.generalSubagents": false, "agent.projectCoordination": false },
          },
        }),
      );
      const settings = Context.get(settingsContext, ServerSettings.ServerSettingsService);
      const serverLayer = McpHttpServer.layerMcpTransport(
        McpHttpServer.toolkitRegistration(
          SwitchedToolkit,
          McpToolAccess.toLayer(SwitchedToolkit, {
            always: McpToolAccess.reads(() => Effect.void),
            general: McpToolAccess.reads(() => Effect.void),
            project_agents: McpToolAccess.reads(() => Effect.void),
          }),
        ),
      ).pipe(
        Layer.provide(Layer.succeedContext(settingsContext)),
        Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
        Layer.provide(
          Layer.mock(McpSessionRegistry.McpSessionRegistry)({
            resolve: (presented) => Effect.succeed(presented === token ? scope : undefined),
          }),
        ),
      );
      yield* HttpRouter.serve(serverLayer, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.build,
      );
      const httpClient = yield* HttpClient.HttpClient;
      const headers = {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      };
      const initialize = yield* httpClient.post("/mcp", {
        headers,
        body: HttpBody.text(
          `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"switches-test","version":"1.0.0"}}}`,
          "application/json",
        ),
      });
      const listed = httpClient
        .post("/mcp", {
          headers: {
            ...headers,
            "mcp-session-id": initialize.headers["mcp-session-id"]!,
            "mcp-protocol-version": "2025-06-18",
          },
          body: HttpBody.text(
            `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`,
            "application/json",
          ),
        })
        .pipe(
          Effect.flatMap((response) => response.json),
          Effect.map((body) =>
            (body as { result: { tools: ReadonlyArray<{ name: string }> } }).result.tools.map(
              (tool) => tool.name,
            ),
          ),
        );

      expect(yield* listed).toEqual(["always"]);
      for (const flags of [
        { "agent.generalSubagents": true, "agent.projectCoordination": false },
        { "agent.generalSubagents": false, "agent.projectCoordination": true },
        { "agent.generalSubagents": false, "agent.projectCoordination": false },
      ]) {
        yield* settings.updateSettings({ betterT3Environment: { version: 1, flags } });
        expect(yield* listed).toEqual([
          "always",
          ...(flags["agent.generalSubagents"] ? ["general"] : []),
          ...(flags["agent.projectCoordination"] ? ["project_agents"] : []),
        ]);
      }
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
