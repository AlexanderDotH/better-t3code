import {
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeSessionId,
  ThreadId,
  type McpRuntimeContext,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { selectThreadMcpContext, threadMcpStatus } from "./threadMcpStatus";

it("counts tools only for confirmed user connections and keeps unknown inventories distinct from zero", () => {
  expect(
    threadMcpStatus([
      { source: "provider-native", state: "connected", authState: "none", toolCount: 0 },
      { source: "t3-managed", state: "failed", authState: "required", toolCount: undefined },
      { source: "t3-managed", state: "setup-required", authState: "none", toolCount: 2 },
    ]),
  ).toEqual({ connected: 1, attention: 2, tools: 0 });
  expect(
    threadMcpStatus([
      { source: "t3-managed", state: "disabled", authState: "none", toolCount: 99 },
      { source: "t3-built-in", state: "connected", authState: "none", toolCount: 200 },
      { source: "provider-native", state: "connected", authState: "authenticated", toolCount: 3 },
    ]),
  ).toEqual({ connected: 1, attention: 0, tools: 3 });
  expect(
    threadMcpStatus([
      { source: "provider-native", state: "unknown", authState: "unknown", toolCount: 430 },
      { source: "t3-managed", state: "stale", authState: "unknown", toolCount: 0 },
    ]),
  ).toEqual({ connected: 0, attention: 1, tools: null });
  expect(
    threadMcpStatus([
      { source: "t3-managed", state: "connected", authState: "unknown" },
      { source: "provider-native", state: "connected", authState: "required", toolCount: 12 },
    ]),
  ).toEqual({ connected: 1, attention: 1, tools: null });
});

it("selects only this thread's current session and falls back to its latest ended session", () => {
  const threadId = ThreadId.make("this-thread");
  const context: McpRuntimeContext = {
    providerInstanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    threadId,
    runtimeSessionId: RuntimeSessionId.make("active"),
    state: "active",
    updatedAt: "2026-11-10T10:00:00Z",
  };
  const ended = {
    ...context,
    state: "inactive" as const,
    runtimeSessionId: RuntimeSessionId.make("ended"),
    updatedAt: "2026-11-11T10:00:00Z",
  };
  const other = { ...ended, threadId: ThreadId.make("other-thread"), state: "active" as const };
  expect(selectThreadMcpContext([ended, other, context], threadId)?.runtimeSessionId).toBe(
    "active",
  );
  expect(selectThreadMcpContext([ended, other], threadId)?.runtimeSessionId).toBe("ended");
  expect(selectThreadMcpContext([other], threadId)).toBeNull();
});
