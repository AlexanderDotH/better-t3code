import type {
  McpRuntimeContext,
  ProviderInstanceId,
  RuntimeSessionId,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { mcpRuntimeContextId, toMcpRuntimeContextView } from "./mcpManagementView";
const context: McpRuntimeContext = {
  providerInstanceId: "codex" as ProviderInstanceId,
  driver: "codex" as McpRuntimeContext["driver"],
  threadId: "thread-1" as ThreadId,
  runtimeSessionId: "runtime-1" as RuntimeSessionId,
  projectCwd: "/workspace/better-t3code",
  threadTitle: "MCP repair",
  state: "active",
  updatedAt: "2026-08-03T12:00:00.000Z",
};

it("uses the thread and exact runtime session as the context identity", () => {
  expect(mcpRuntimeContextId(context)).toBe("thread-1:runtime-1");
  expect(toMcpRuntimeContextView(context)).toMatchObject({
    id: "thread-1:runtime-1",
    label: "better-t3code · MCP repair",
    live: true,
  });
});
