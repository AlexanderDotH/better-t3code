import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  ProviderInstanceId,
  ProviderInteractionMode,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

const planThreadId = ThreadId.make("thread:plan");
const chatThreadId = ThreadId.make("thread:chat");
const fullAccessThreadId = ThreadId.make("thread:full-access");

const shells = new Map([
  [
    planThreadId,
    liveThreadShell(planThreadId, { runtimeMode: "approval-required", interactionMode: "plan" }),
  ],
  [
    chatThreadId,
    liveThreadShell(chatThreadId, { runtimeMode: "approval-required", interactionMode: "chat" }),
  ],
  [fullAccessThreadId, liveThreadShell(fullAccessThreadId)],
]);

const threadCaller = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: `provider:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
});
const plan = threadCaller(planThreadId);
const chat = threadCaller(chatThreadId);
const fullAccess = threadCaller(fullAccessThreadId);

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const probe = {
  success: Schema.Struct({ ran: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagement.ThreadManagementService,
  ],
};
const threadOnly = <T extends Tool.Any>(tool: T) =>
  tool.annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients) as T;
const ProbeToolkit = Toolkit.make(
  Tool.make("reads", probe),
  threadOnly(Tool.make("reads_as_caller", probe)),
  threadOnly(Tool.make("acts_as_caller", probe)),
  threadOnly(Tool.make("acts_in_chat", probe)),
  Tool.make("writes", probe),
  Tool.make("writes_with_capability", probe),
  Tool.make("writes_threads", {
    ...probe,
    parameters: Schema.Struct({ threadId: Schema.optional(ThreadId) }),
  }),
  Tool.make("starts_threads", {
    ...probe,
    parameters: Schema.Struct({ interactionMode: Schema.optional(ProviderInteractionMode) }),
  }),
  Tool.make("writes_environment", probe),
);
const ran = Effect.succeed({ ran: "ran" });

const probeServer = McpHttpServer.toolkitRegistration(
  ProbeToolkit,
  McpToolAccess.toLayer(ProbeToolkit, {
    reads: McpToolAccess.reads(() => ran),
    reads_as_caller: McpToolAccess.readsAsCaller(() => ran),
    acts_as_caller: McpToolAccess.actsAsCaller(() => ran),
    acts_in_chat: McpToolAccess.actsInChat(() => ran),
    writes: McpToolAccess.writes(() => ran),
    writes_with_capability: McpToolAccess.writesWithCapability(() => ran),
    writes_threads: McpToolAccess.writesThreads(
      (input) => [input.threadId],
      () => ran,
    ),
    starts_threads: McpToolAccess.startsThreads(
      (input) => input,
      (_, modes) => Effect.succeed({ ran: `${modes.runtimeMode}/${modes.interactionMode}` }),
      "stamped",
    ),
    writes_environment: McpToolAccess.writesEnvironment(() => ran),
  }),
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) => Effect.succeed(shells.get(threadId) ?? null),
    }),
  ),
);

const decodeOutcome = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([Schema.Struct({ ran: Schema.String }), Schema.Struct({ code: Schema.String })]),
  ),
);

it.effect.each([
  ["reads", chat, {}, "ran"],
  ["reads_as_caller", chat, {}, "ran"],
  ["acts_as_caller", chat, {}, "capability_denied"],
  ["acts_in_chat", chat, {}, "ran"],
  ["writes", chat, {}, "capability_denied"],
  [
    "writes",
    { ...fullAccess, thread: { ...fullAccess.thread!, interactionMode: "chat" } },
    {},
    "capability_denied",
  ],
  ["writes", { ...chat, thread: { ...chat.thread!, interactionMode: "default" } }, {}, "ran"],
  ["writes_with_capability", chat, {}, "capability_denied"],
  ["writes_threads", chat, {}, "capability_denied"],
  ["starts_threads", chat, {}, "capability_denied"],
  ["writes_environment", chat, {}, "capability_denied"],
  ["starts_threads", plan, { interactionMode: "chat" }, "approval-required/chat"],
  ["writes_threads", plan, { threadId: chatThreadId }, "ran"],
] as const)("%s from %o with %o: %s", ([tool, scope, args, expected]) =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name: tool, arguments: args })),
    Effect.flatMap(({ content }) =>
      decodeOutcome(content.map((part) => (part.type === "text" ? part.text : "")).join("")),
    ),
    Effect.map((outcome) => expect("code" in outcome ? outcome.code : outcome.ran).toBe(expected)),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
    Effect.provide(probeServer),
  ),
);
