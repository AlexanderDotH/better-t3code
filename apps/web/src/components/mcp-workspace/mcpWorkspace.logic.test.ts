import type {
  McpNativeServer,
  McpRuntimeServer,
  McpRuntimeSnapshot,
  McpServerDefinition,
  ServerProvider,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveMcpWorkspaceProviderOptions, deriveMcpWorkspaceSummary } from "./mcpWorkspace.logic";

const definitions = [
  {
    id: "global_docs",
    name: "Global docs",
    enabled: true,
    providerRouting: { mode: "all" },
    scope: "global",
    transport: "http",
    url: "https://example.com/mcp",
    headers: {},
  },
  {
    id: "project_tools",
    name: "Project tools",
    enabled: true,
    providerRouting: { mode: "selected", instanceIds: ["codex_work"] },
    scope: "project",
    projectCwd: "/repo",
    transport: "stdio",
    command: "project-mcp",
    args: [],
    env: {},
  },
  {
    id: "personal_only",
    name: "Personal only",
    enabled: true,
    providerRouting: { mode: "selected", instanceIds: ["codex_personal"] },
    scope: "global",
    transport: "stdio",
    command: "personal-mcp",
    args: [],
    env: {},
  },
] as unknown as readonly McpServerDefinition[];

function runtimeServer(
  providerKey: string,
  state: McpRuntimeServer["state"],
  input: Partial<McpRuntimeServer> = {},
): McpRuntimeServer {
  return {
    providerKey,
    name: providerKey,
    source: "provider-native",
    state,
    authState: "unknown",
    configDrift: "none",
    availableActions: ["refresh", "reconnect"],
    reportsTools: true,
    ...input,
  } as McpRuntimeServer;
}

function runtimeSnapshot(
  servers: readonly McpRuntimeServer[],
  contextState: "active" | "inactive" = "active",
): McpRuntimeSnapshot {
  return {
    context: { state: contextState },
    revision: 1,
    observedAt: "2026-08-03T12:00:00.000Z",
    servers,
  } as unknown as McpRuntimeSnapshot;
}

const native = (name: string, enabled = true) =>
  ({
    name,
    transport: "http",
    enabled,
    scope: "global",
    configPath: "/home/.codex/config.toml",
  }) as McpNativeServer;

const codexInput = {
  configuredServers: definitions,
  projectCwd: "/repo",
  providerDriver: "codex",
  providerInstanceId: "codex_work",
  workspaceSupported: true,
};

describe("deriveMcpWorkspaceSummary", () => {
  it("lists a live Codex session's servers from every source with one state each", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      configuredServers: [],
      nativeServers: [native("notion"), native("linear"), native("atlassian"), native("broken")],
      runtimeSnapshot: runtimeSnapshot([
        runtimeServer("notion", "connected", { name: "Notion", toolCount: 14 }),
        runtimeServer("linear", "connected", { toolCount: 23 }),
        // The shape CodexMcpRuntimeView gives Codex's "not logged in" startup notice.
        runtimeServer("atlassian", "auth-required", {
          authState: "required",
          availableActions: ["refresh", "reconnect", "authorize"],
          issue: {
            message: "The atlassian MCP server is not logged in. Run `codex mcp login atlassian`.",
          },
        }),
        runtimeServer("broken", "failed", {
          issue: { message: "MCP client for `broken` failed to start" },
        }),
        runtimeServer("t3-code", "connected", { source: "t3-built-in", toolCount: 90 }),
      ]),
    });

    expect(summary.state).toBe("live");
    expect(summary.statusLabel).toBe("2 connected · 1 needs login · 1 failed");
    expect(summary.attentionCount).toBe(2);
    expect(summary.rows.map((row) => [row.name, row.origin, row.state])).toEqual([
      ["atlassian", "provider-config", "needs-login"],
      ["broken", "provider-config", "failed"],
      ["linear", "provider-config", "connected"],
      ["notion", "provider-config", "connected"],
    ]);
    const atlassian = summary.rows[0]!;
    expect(atlassian.loginCommand).toBe("codex mcp login atlassian");
    expect(atlassian.canAuthorize).toBe(true);
    expect(summary.rows[1]!.reason).toBe("MCP client for `broken` failed to start");
    expect(summary.rows[3]!.toolCount).toBe(14);
  });

  it("adds servers first seen at run time and matches T3 servers by id", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      runtimeSnapshot: runtimeSnapshot([
        runtimeServer("t3_global_docs", "starting", {
          source: "t3-managed",
          name: "Global docs",
          ...({ serverId: "global_docs" } as Partial<McpRuntimeServer>),
        }),
        runtimeServer("claude.ai Gmail", "connected"),
      ]),
    });

    expect(summary.rows.map((row) => [row.name, row.origin, row.state])).toEqual([
      ["Global docs", "t3", "connecting"],
      ["claude.ai Gmail", "provider-runtime", "connected"],
      ["Project tools", "t3", "not-started"],
    ]);
    expect(summary.statusLabel).toBe("1 connected · 1 connecting · 1 not started");
  });

  it("merges environment servers with runtime reports only for the routed provider", () => {
    const server = {
      enabled: true,
      transport: { type: "stdio" as const, command: "test", args: [], env: [] },
    };
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      configuredServers: [],
      settings: {
        mcpServers: { shared: server, personal: server, work: server },
        mcpServerProviders: {
          work: [ProviderInstanceId.make("codex_work")],
          personal: [ProviderInstanceId.make("codex_personal")],
        },
      },
      runtimeSnapshot: runtimeSnapshot([runtimeServer("work", "connected")]),
    });
    expect(summary.rows.map((row) => [row.name, row.state])).toEqual([
      ["work", "connected"],
      ["shared", "not-started"],
    ]);
  });
  it("counts T3 and provider configuration before the first turn", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      nativeServers: [native("notion"), native("linear"), native("old", false)],
      runtimeSnapshot: null,
    });

    expect(summary.state).toBe("idle");
    expect(summary.statusLabel).toBe("4 configured · starts with the session");
    expect(summary.freshnessLabel).toBe("Servers start with the next turn");
    expect(summary.rows.find((row) => row.name === "old")?.state).toBe("disabled");
    expect(summary.rows.filter((row) => row.state === "not-started")).toHaveLength(4);
  });

  it("keeps a missing sign-in visible after the session ended", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      configuredServers: [],
      nativeServers: [native("atlassian"), native("notion")],
      runtimeSnapshot: runtimeSnapshot(
        [
          runtimeServer("atlassian", "not-started", { authState: "required" }),
          runtimeServer("notion", "not-started", { authState: "authenticated" }),
        ],
        "inactive",
      ),
    });

    expect(summary.state).toBe("ended");
    expect(summary.statusLabel).toBe("2 configured · 1 needs login");
    expect(summary.rows.map((row) => row.state)).toEqual(["needs-login", "not-started"]);
  });

  it("says when a provider reports no MCP status instead of counting zero", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      providerDriver: "cursor",
      nativeServers: [native("figma")],
      runtimeSnapshot: null,
    });

    expect(summary.state).toBe("unreported");
    expect(summary.statusLabel).toBe("3 configured · status not reported");
    expect(summary.freshnessLabel).toBe("This provider does not report MCP status");
    expect(summary.rows.every((row) => row.state === "unreported")).toBe(true);
  });

  it("normalizes project path separators and trailing slashes", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      projectCwd: "\\repo\\",
      runtimeSnapshot: null,
    });

    expect(summary.rows).toHaveLength(2);
  });

  it("keeps configuration visible but reports upgrade-required on old servers", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      runtimeSnapshot: null,
      workspaceSupported: false,
    });

    expect(summary.state).toBe("upgrade-required");
    expect(summary.statusLabel).toBe("2 configured · upgrade required");
  });

  it("reports configuration-only when no provider account is selected", () => {
    const summary = deriveMcpWorkspaceSummary({
      ...codexInput,
      providerInstanceId: null,
      runtimeSnapshot: null,
    });

    expect(summary.rows).toHaveLength(1);
    expect(summary.state).toBe("configuration-only");
    expect(summary.freshnessLabel).toBe("Select a provider account for live status");
  });
});

describe("deriveMcpWorkspaceProviderOptions", () => {
  it("disambiguates provider accounts that share a display name", () => {
    const providers = [
      {
        instanceId: "claude_work",
        driver: "claude",
        displayName: "Claude",
        enabled: true,
        installed: true,
        availability: "available",
        status: "ready",
      },
      {
        instanceId: "claude_personal",
        driver: "claude",
        displayName: "Claude",
        enabled: true,
        installed: true,
        availability: "available",
        status: "ready",
      },
    ] as unknown as readonly ServerProvider[];

    expect(deriveMcpWorkspaceProviderOptions(providers)).toEqual([
      { id: "claude_work", label: "Claude · claude_work" },
      { id: "claude_personal", label: "Claude · claude_personal" },
    ]);
  });
});
