// @effect-diagnostics nodeBuiltinImport:off -- synchronous comparison fingerprints must not retain secret values.
import * as NodeCrypto from "node:crypto";
import {
  type McpServerDefinition,
  McpServerName,
  type ProjectId,
  type ProviderInstanceId,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { legacyMcpServerConfig } from "../mcp/legacyMcpServer.ts";
import type { ResolveActiveMcpServersInput } from "../mcp/McpConfigService.ts";
import type { McpGateway } from "../mcp/McpGateway.ts";
import { resolveActiveMcpServers } from "../mcp/McpServerResolution.ts";
import { skillAssignments } from "../skills/skillLinkTargets.ts";

export type ProviderContext = Pick<ResolveActiveMcpServersInput, "cwd" | "projectCwd"> & {
  readonly providerInstanceId: ProviderInstanceId;
};

const validServerName = Schema.is(McpServerName);

function providerOverrides(
  settings: ServerSettings,
  effective: ServerSettings["mcpServers"],
  instance: ProviderInstanceId | undefined,
) {
  const hidden = new Set<string>();
  if (instance) {
    for (const [name, server] of Object.entries(settings.mcpServers)) {
      if (
        (server.enabled || effective[name]?.enabled) &&
        server.overrideOf &&
        !Object.hasOwn(settings.mcpServerProviders, server.overrideOf) &&
        Object.hasOwn(settings.mcpServerProviders, name) &&
        settings.mcpServerProviders[name]?.includes(instance)
      ) {
        // Two clients can move copies onto the same account before either sees the other change.
        hidden.add(hidden.has(server.overrideOf) ? name : server.overrideOf);
      }
    }
  }
  return hidden;
}

function assignedToProvider(
  settings: ServerSettings,
  name: string,
  providerInstanceId: ProviderInstanceId | undefined,
) {
  const routes = settings.mcpServerProviders;
  return (
    providerInstanceId === undefined ||
    !Object.hasOwn(routes, name) ||
    routes[name]!.includes(providerInstanceId)
  );
}

/** Whether a server goes to this provider: it is assigned, and no account copy takes its place. */
export function offeredTo(
  settings: ServerSettings,
  effective: ServerSettings["mcpServers"],
  providerInstanceId: ProviderInstanceId | undefined,
) {
  const hidden = providerOverrides(settings, effective, providerInstanceId);
  return (name: string) =>
    !hidden.has(name) && assignedToProvider(settings, name, providerInstanceId);
}

export function withServers(
  tools: McpProviderSessionTools,
  added: {
    readonly legacyServers?: ReadonlyArray<McpServerDefinition> | undefined;
    readonly disabledServers?: ReadonlyArray<string> | undefined;
  },
): McpProviderSessionTools {
  const { fingerprint: _plain, ...own } = tools;
  const { legacyServers = [], disabledServers = [] } = added;
  const switches = disabledServers.length === 0 ? {} : { disabledServers };
  const content = { ...own, legacyServers, ...switches };
  return {
    ...own,
    ...switches,
    ...(legacyServers.length === 0 ? {} : { legacyServers }),
    fingerprint: Object.values(content).every((entries) => entries.length === 0)
      ? ""
      : NodeCrypto.createHash("sha256").update(JSON.stringify(content)).digest("hex"),
  };
}

/** The gateway rebuilds a session's server list, which would drop the legacy servers and the switches. */
export const keepBetterT3Servers = (gateway: McpGateway["Service"]): McpGateway["Service"] => ({
  ...gateway,
  route: (input) =>
    gateway
      .route(input)
      .pipe(
        Effect.map((tools) => (tools === input.tools ? tools : withServers(tools, input.tools))),
      ),
});

/** Upstream's tools for a thread, narrowed to what one provider instance gets. */
export function forProvider(
  tools: McpProviderSessionTools,
  input: {
    readonly settings: ServerSettings;
    readonly effective: ServerSettings;
    readonly projectId: ProjectId | null;
    readonly threadOverrides: ThreadToolOverrides | undefined;
    readonly context: ProviderContext | undefined;
  },
): McpProviderSessionTools {
  const { settings, effective, projectId, threadOverrides, context } = input;
  const instance = context?.providerInstanceId;
  const hidden = providerOverrides(settings, effective.mcpServers, instance);
  const disabledServers = Object.entries(effective.mcpServers)
    .filter(
      ([name, server]) =>
        !server.enabled ||
        (!assignedToProvider(settings, name, instance) &&
          settings.mcpServers[name]?.enabled === false),
    )
    .map(([name]) => name);
  const servers = tools.servers.filter(
    ({ name }) => !hidden.has(name) && assignedToProvider(settings, name, instance),
  );
  const legacyServers: McpServerDefinition[] = [];
  if (context !== undefined) {
    const claimed = new Set(Object.keys(effective.mcpServers));
    const legacy = resolveActiveMcpServers(settings, { ...context, projectId }).toSorted(
      (left, right) => Number(right.scope === "project") - Number(left.scope === "project"),
    );
    for (const server of legacy) {
      if (
        claimed.has(server.name) ||
        (server.scope === "global" && hidden.has(server.name)) ||
        threadOverrides?.mcpServers?.[server.name] === false
      )
        continue;
      // A display name such as "GitHub" is no upstream server name; it keeps the id-keyed legacy path.
      const config = validServerName(server.name) ? legacyMcpServerConfig(server) : undefined;
      if (config === undefined) legacyServers.push(server);
      else servers.push({ name: server.name, transport: config.transport });
      claimed.add(server.name);
    }
  }
  const assignments = skillAssignments(settings.skills, instance);
  return withServers(
    {
      ...tools,
      servers: servers.toSorted((left, right) => left.name.localeCompare(right.name)),
      disabledSkills: [...new Set([...tools.disabledSkills, ...assignments.disabled])].toSorted(),
    },
    {
      legacyServers: legacyServers.toSorted((left, right) => left.name.localeCompare(right.name)),
      disabledServers: disabledServers.toSorted(),
    },
  );
}
