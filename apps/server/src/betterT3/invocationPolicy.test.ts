import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpInvocationPolicy from "../mcp/McpInvocationPolicy.ts";

it("limits Chat and Fetch to known reads even as new upstream tools arrive", () => {
  const invocation: McpInvocationContext.McpThreadInvocationScope = {
    environmentId: EnvironmentId.make("environment-1"),
    requestNamespace: "provider-session-1",
    thread: {
      threadId: ThreadId.make("thread-1"),
      providerSessionId: "provider-session-1",
      providerInstanceId: ProviderInstanceId.make("codex"),
      interactionMode: "chat",
    },
    client: undefined,
    capabilities: new Set(["orchestration", "workspace"]),
    issuedAt: 1,
  };
  expect(McpInvocationPolicy.denial(invocation, "t3_thread_read")).toBeUndefined();
  expect(McpInvocationPolicy.denial(invocation, "preview_snapshot", { save: true })).toContain(
    "Chat mode",
  );
  expect(McpInvocationPolicy.denial(invocation, "workflow_run")).toContain("Chat mode");
  expect(McpInvocationPolicy.blocksExternalMcp(invocation)).toBe(true);

  const explorer: McpInvocationContext.McpThreadInvocationScope = {
    ...invocation,
    thread: { ...invocation.thread, interactionMode: "default" },
    capabilities: new Set(["workspace", "deep-plan-chat-read"]),
  };
  expect(McpInvocationPolicy.denial(explorer, "workspace_read")).toBeUndefined();
  expect(McpInvocationPolicy.denial(explorer, "preview_snapshot")).toContain("Deep Plan explorers");
  expect(McpInvocationPolicy.blocksExternalMcp(explorer)).toBe(true);

  const fetchWorker: McpInvocationContext.McpThreadInvocationScope = {
    ...explorer,
    workspaceOnly: true,
    capabilities: new Set(["workspace"]),
  };
  expect(McpInvocationPolicy.denial(fetchWorker, "workspace_read")).toBeUndefined();
  expect(McpInvocationPolicy.denial(fetchWorker, "t3_thread_read")).toContain("Fetch workers");
  expect(McpInvocationPolicy.blocksExternalMcp(fetchWorker)).toBe(true);
});
