import type { McpRuntimeContext, McpRuntimeServer, ThreadId } from "@t3tools/contracts";

export function selectThreadMcpContext(
  contexts: ReadonlyArray<McpRuntimeContext>,
  threadId: ThreadId,
) {
  return (
    contexts
      .filter((context) => context.threadId === threadId)
      .sort(
        (left, right) =>
          Number(right.state === "active") - Number(left.state === "active") ||
          right.updatedAt.localeCompare(left.updatedAt),
      )[0] ?? null
  );
}

export function mcpServerConnectionState(server: Pick<McpRuntimeServer, "state" | "authState">) {
  return server.authState === "required" &&
    (server.state === "connected" || server.state === "unknown")
    ? "auth-required"
    : server.state;
}

export function threadMcpStatus(
  servers: ReadonlyArray<Pick<McpRuntimeServer, "source" | "state" | "authState" | "toolCount">>,
) {
  const enabled = servers.filter(
    (server) => server.source !== "t3-built-in" && server.state !== "disabled",
  );
  const connected = enabled.filter((server) => mcpServerConnectionState(server) === "connected");
  return {
    connected: connected.length,
    attention: enabled.filter(
      (server) =>
        server.state === "failed" ||
        server.state === "stale" ||
        server.state === "auth-required" ||
        server.state === "setup-required" ||
        server.authState === "required",
    ).length,
    tools:
      connected.length === 0 || connected.some((server) => server.toolCount === undefined)
        ? null
        : connected.reduce((count, server) => count + (server.toolCount ?? 0), 0),
  };
}
