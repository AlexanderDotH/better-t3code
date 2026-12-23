import type {
  McpNativeServer,
  McpRuntimeServer,
  McpRuntimeSnapshot,
  McpServerDefinition,
  ProviderInstanceId,
  ServerProvider,
  ServerSettings,
} from "@t3tools/contracts";
import { msg, part, plural } from "gt-react";

import { m, type MessageResolver } from "../../betterT3/messages";
import { deriveMcpProviderTabs } from "../mcp-management/providerPresentation";

export type McpWorkspaceState =
  | "live"
  | "ended"
  | "idle"
  | "unreported"
  | "configuration-only"
  | "upgrade-required";

export type McpServerRowState =
  | "connected"
  | "connecting"
  | "needs-login"
  | "failed"
  | "disabled"
  | "not-started"
  | "unreported";

/** Where the session gets a server from: T3 Code's settings, the provider's own configuration, or only its run-time report. */
export type McpServerRowOrigin = "t3" | "provider-config" | "provider-runtime";

export interface McpServerRow {
  readonly key: string;
  readonly name: string;
  readonly origin: McpServerRowOrigin;
  readonly state: McpServerRowState;
  readonly reason?: string;
  readonly loginCommand?: string;
  readonly toolCount?: number;
  readonly canAuthorize: boolean;
}

export interface McpWorkspaceSummary {
  readonly attentionCount: number;
  readonly freshnessLabel: string;
  readonly rows: readonly McpServerRow[];
  readonly state: McpWorkspaceState;
  readonly statusLabel: string;
}

export interface McpWorkspaceProviderOption {
  readonly id: string;
  readonly label: string;
  readonly accentColor?: string;
}

export function deriveMcpWorkspaceProviderOptions(
  providers: readonly ServerProvider[],
  settings?: ServerSettings,
): readonly McpWorkspaceProviderOption[] {
  return deriveMcpProviderTabs(providers, settings).map((provider) => ({
    id: provider.instanceId,
    label: provider.label,
    ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
  }));
}

function enabledForProvider(
  server: McpServerDefinition,
  providerInstanceId: ProviderInstanceId | string | null,
): boolean {
  if (!server.enabled) return false;
  if (server.providerRouting.mode === "all") return true;
  if (providerInstanceId === null) return false;
  return server.providerRouting.instanceIds.some(
    (instanceId) => String(instanceId) === String(providerInstanceId),
  );
}

function appliesToProject(server: McpServerDefinition, projectCwd: string | null): boolean {
  if (server.scope === "global") return true;
  const normalizePath = (value: string | null | undefined) =>
    value?.trim().replaceAll("\\", "/").replace(/\/+$/u, "") || null;
  const serverCwd = normalizePath(server.projectCwd);
  const currentCwd = normalizePath(projectCwd);
  return serverCwd !== null && currentCwd !== null && serverCwd === currentCwd;
}

function applicableMcpServerDefinitions(input: {
  readonly configuredServers: readonly McpServerDefinition[];
  readonly projectCwd: string | null;
  readonly providerInstanceId: ProviderInstanceId | string | null;
}): readonly McpServerDefinition[] {
  return input.configuredServers.filter(
    (server) =>
      enabledForProvider(server, input.providerInstanceId) &&
      appliesToProject(server, input.projectCwd),
  );
}

// Endpoint providers run T3's MCP servers inside T3 Code; Cursor, Grok and the ACP agents report nothing.
const RUNTIME_STATUS_DRIVERS: ReadonlySet<string> = new Set([
  "codex",
  "claudeAgent",
  "opencode",
  "chatgpt",
  "openai",
  "openrouter",
]);

function mcpProviderReportsRuntimeStatus(driver: string | null): boolean {
  return driver !== null && RUNTIME_STATUS_DRIVERS.has(driver);
}

const LOGIN_COMMAND = /`([^`]*\bmcp login\b[^`]*)`/u;

function runtimeRowState(server: McpRuntimeServer): McpServerRowState {
  switch (server.state) {
    case "connected":
      return "connected";
    case "starting":
      return "connecting";
    case "auth-required":
      return "needs-login";
    case "setup-required":
    case "failed":
    case "stale":
      return "failed";
    case "disabled":
      return "disabled";
    default:
      // An ended session resets every server, but a missing sign-in outlives it.
      return server.authState === "required" ? "needs-login" : "not-started";
  }
}

function runtimeRow(server: McpRuntimeServer, origin: McpServerRowOrigin, name: string) {
  const state = runtimeRowState(server);
  const reason = state === "failed" || state === "needs-login" ? server.issue?.message : undefined;
  const loginCommand = reason?.match(LOGIN_COMMAND)?.[1];
  return {
    key: `${origin}:${server.providerKey}`,
    name,
    origin,
    state,
    ...(reason ? { reason } : {}),
    ...(loginCommand ? { loginCommand } : {}),
    ...(state === "connected" && server.toolCount !== undefined
      ? { toolCount: server.toolCount }
      : {}),
    canAuthorize: state === "needs-login" && server.availableActions.includes("authorize"),
  } satisfies McpServerRow;
}

const ROW_ORDER: Record<McpServerRowState, number> = {
  "needs-login": 0,
  failed: 1,
  connecting: 2,
  connected: 3,
  "not-started": 4,
  unreported: 5,
  disabled: 6,
};

/**
 * One row per server the session has or will have. Run-time reports win over configuration,
 * matched by T3 server id, then provider key, then name; T3 Code's own system server is left out.
 */
function mergeMcpServerRows(input: {
  readonly configuredServers: readonly { id: string; name: string }[];
  readonly nativeServers: readonly McpNativeServer[];
  readonly runtimeSnapshot: McpRuntimeSnapshot | null;
  readonly reportsRuntimeStatus: boolean;
}): readonly McpServerRow[] {
  const idle: McpServerRowState = input.reportsRuntimeStatus ? "not-started" : "unreported";
  const rows = new Map<string, McpServerRow>();
  const t3ById = new Map<string, string>();
  for (const server of input.configuredServers) {
    const key = `t3:${server.id}`;
    t3ById.set(String(server.id), key);
    rows.set(key, { key, name: server.name, origin: "t3", state: idle, canAuthorize: false });
  }
  const t3Names = new Set(input.configuredServers.map((server) => server.name));
  const nativeByName = new Map<string, string>();
  for (const server of input.nativeServers) {
    if (t3Names.has(server.name) || nativeByName.has(server.name)) continue;
    const key = `provider-config:${server.name}`;
    nativeByName.set(server.name, key);
    rows.set(key, {
      key,
      name: server.name,
      origin: "provider-config",
      state: server.enabled ? idle : "disabled",
      canAuthorize: false,
    });
  }
  for (const server of input.runtimeSnapshot?.servers ?? []) {
    if (server.source === "t3-built-in") continue;
    const existingKey =
      (server.serverId === undefined ? undefined : t3ById.get(String(server.serverId))) ??
      t3ById.get(server.providerKey) ??
      t3ById.get(server.name) ??
      nativeByName.get(server.providerKey) ??
      nativeByName.get(server.name);
    const existing = existingKey === undefined ? undefined : rows.get(existingKey);
    const origin = existing?.origin ?? (server.source === "t3-managed" ? "t3" : "provider-runtime");
    const row = runtimeRow(server, origin, existing?.name ?? server.name);
    rows.set(existingKey ?? row.key, existingKey ? { ...row, key: existingKey } : row);
  }
  return [...rows.values()].sort(
    (left, right) =>
      ROW_ORDER[left.state] - ROW_ORDER[right.state] || left.name.localeCompare(right.name),
  );
}

function countRows(rows: readonly McpServerRow[], state: McpServerRowState): number {
  return rows.filter((row) => row.state === state).length;
}

function liveStatusLabel(rows: readonly McpServerRow[], resolve: MessageResolver): string {
  const connected = countRows(rows, "connected");
  const connecting = countRows(rows, "connecting");
  const login = countRows(rows, "needs-login");
  const failed = countRows(rows, "failed");
  const notStarted = countRows(rows, "not-started");
  const parts = [
    connected > 0 ? resolve(msg`${{ count: connected }} connected`) : null,
    connecting > 0 ? resolve(msg`${{ count: connecting }} connecting`) : null,
    login > 0
      ? resolve(
          msg`${plural(
            { count: login },
            {
              one: part`${{ count: login }} needs login`,
              other: part`${{ count: login }} need login`,
            },
          )}`,
        )
      : null,
    failed > 0 ? resolve(msg`${{ count: failed }} failed`) : null,
    notStarted > 0 ? resolve(msg`${{ count: notStarted }} not started`) : null,
  ].filter((value): value is string => value !== null);
  return parts.length > 0 ? parts.join(" · ") : resolve(msg("No MCP servers"));
}

export function deriveMcpWorkspaceSummary(
  input: {
    readonly configuredServers: readonly McpServerDefinition[];
    readonly settings?: Pick<ServerSettings, "mcpServers" | "mcpServerProviders"> | undefined;
    readonly nativeServers?: readonly McpNativeServer[];
    readonly projectCwd: string | null;
    readonly providerDriver?: string | null;
    readonly providerInstanceId: ProviderInstanceId | string | null;
    readonly runtimeSnapshot: McpRuntimeSnapshot | null;
    readonly workspaceSupported: boolean;
  },
  resolve: MessageResolver = m,
): McpWorkspaceSummary {
  const snapshot = input.workspaceSupported ? input.runtimeSnapshot : null;
  const reportsRuntimeStatus =
    snapshot !== null || mcpProviderReportsRuntimeStatus(input.providerDriver ?? null);
  const environmentServers = Object.entries(input.settings?.mcpServers ?? {}).flatMap(
    ([name, config]) => {
      const routes = input.settings?.mcpServerProviders;
      const route = routes && Object.hasOwn(routes, name) ? routes[name] : undefined;
      return config.enabled && (!route || route.some((id) => id === input.providerInstanceId))
        ? [{ id: name, name }]
        : [];
    },
  );
  const rows = mergeMcpServerRows({
    configuredServers: [...applicableMcpServerDefinitions(input), ...environmentServers],
    nativeServers: input.nativeServers ?? [],
    runtimeSnapshot: snapshot,
    reportsRuntimeStatus,
  });
  const enabledCount = rows.filter((row) => row.state !== "disabled").length;
  const attentionCount = rows.filter(
    (row) => row.state === "needs-login" || row.state === "failed",
  ).length;
  const live = snapshot?.context.state === "active";
  const state: McpWorkspaceState = !input.workspaceSupported
    ? "upgrade-required"
    : input.providerInstanceId === null
      ? "configuration-only"
      : live
        ? "live"
        : !reportsRuntimeStatus
          ? "unreported"
          : snapshot !== null
            ? "ended"
            : "idle";
  const configured = resolve(msg`${{ count: enabledCount }} configured`);
  const login = countRows(rows, "needs-login");
  const statusLabel =
    state === "live"
      ? liveStatusLabel(rows, resolve)
      : enabledCount === 0
        ? resolve(msg("No MCP servers configured"))
        : state === "unreported"
          ? resolve(msg`${{ count: enabledCount }} configured · status not reported`)
          : state === "upgrade-required"
            ? resolve(msg`${{ count: enabledCount }} configured · upgrade required`)
            : login > 0
              ? `${configured} · ${liveStatusLabel(
                  rows.filter((row) => row.state === "needs-login"),
                  resolve,
                )}`
              : resolve(msg`${{ count: enabledCount }} configured · starts with the session`);
  const freshnessLabel =
    state === "upgrade-required"
      ? resolve(msg("Runtime status requires a server upgrade"))
      : state === "configuration-only"
        ? resolve(msg("Select a provider account for live status"))
        : state === "live"
          ? resolve(msg("Live session"))
          : state === "unreported"
            ? resolve(msg("This provider does not report MCP status"))
            : state === "ended"
              ? resolve(msg("Session ended · servers start with the next turn"))
              : resolve(msg("Servers start with the next turn"));
  return { attentionCount, freshnessLabel, rows, state, statusLabel };
}
