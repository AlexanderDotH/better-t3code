import type { McpRuntimeServer, McpRuntimeState } from "@t3tools/contracts";

export type McpAggregateTone = "green" | "orange" | "red" | "gray";

export interface McpRuntimeAggregatePresentation {
  readonly tone: McpAggregateTone;
  readonly connectedCount: number;
  readonly expectedCount: number;
}

const TERMINAL_PROBLEM_STATES = new Set<McpRuntimeState>([
  "auth-required",
  "setup-required",
  "failed",
]);

const UNOBSERVED_STATES = new Set<McpRuntimeState>(["not-started", "unknown", "unsupported"]);

const SERVER_SOURCE_ORDER: Record<McpRuntimeServer["source"], number> = {
  "t3-managed": 0,
  "provider-native": 1,
  "t3-built-in": 2,
};

export function mcpRuntimeServerNeedsAttention(server: McpRuntimeServer): boolean {
  if (server.state === "disabled" || server.state === "unsupported") return false;
  return (
    TERMINAL_PROBLEM_STATES.has(server.state) ||
    server.state === "stale" ||
    server.configDrift !== "none"
  );
}

export function orderMcpRuntimeServers(
  servers: ReadonlyArray<McpRuntimeServer>,
): McpRuntimeServer[] {
  return [...servers].sort((left, right) => {
    const sourceOrder = SERVER_SOURCE_ORDER[left.source] - SERVER_SOURCE_ORDER[right.source];
    if (sourceOrder !== 0) return sourceOrder;
    const attentionOrder =
      Number(mcpRuntimeServerNeedsAttention(right)) - Number(mcpRuntimeServerNeedsAttention(left));
    const problemOrder =
      Number(TERMINAL_PROBLEM_STATES.has(right.state)) -
      Number(TERMINAL_PROBLEM_STATES.has(left.state));
    return problemOrder || attentionOrder || left.name.localeCompare(right.name);
  });
}

function isExpectedUserServer(server: McpRuntimeServer): boolean {
  return (
    server.source !== "t3-built-in" && server.state !== "disabled" && server.state !== "unsupported"
  );
}

export function aggregateMcpRuntimeStatus(
  servers: ReadonlyArray<McpRuntimeServer>,
): McpRuntimeAggregatePresentation {
  const expected = servers.filter(isExpectedUserServer);
  const expectedCount = expected.length;
  const connectedCount = expected.filter((server) => server.state === "connected").length;
  const hasConfigDrift = expected.some((server) => server.configDrift !== "none");

  if (expectedCount === 0) {
    return { tone: "gray", connectedCount, expectedCount };
  }

  if (connectedCount === expectedCount && !hasConfigDrift) {
    return { tone: "green", connectedCount, expectedCount };
  }

  const allTerminalProblems = expected.every((server) => TERMINAL_PROBLEM_STATES.has(server.state));
  if (connectedCount === 0 && allTerminalProblems) {
    return { tone: "red", connectedCount, expectedCount };
  }

  const allUnobserved = expected.every((server) => UNOBSERVED_STATES.has(server.state));
  if (allUnobserved && !hasConfigDrift) {
    return { tone: "gray", connectedCount, expectedCount };
  }

  return { tone: "orange", connectedCount, expectedCount };
}
