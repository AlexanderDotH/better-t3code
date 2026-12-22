// @effect-diagnostics nodeBuiltinImport:off -- synchronous comparison fingerprints must not retain secret values.
import * as NodeCrypto from "node:crypto";
import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  type McpServerDefinition,
  McpServerName,
  mcpServerTransportSummary,
  type ProjectId,
  type ProviderInstanceId,
  type ResolvedMcpServer,
  type ServerProvider,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import * as Schema from "effect/Schema";
import { skillAssignments } from "../skills/skillLinkTargets.ts";
import { legacyMcpServerConfig } from "./legacyMcpServer.ts";
import type { ResolveActiveMcpServersInput } from "./McpConfigService.ts";
import { resolveActiveMcpServers } from "./McpServerResolution.ts";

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

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers dropped. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  threadOverrides?: ThreadToolOverrides,
  context?: Pick<ResolveActiveMcpServersInput, "cwd" | "projectCwd"> & {
    readonly providerInstanceId: ProviderInstanceId;
  },
): McpProviderSessionTools {
  const effective = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    threadOverrides,
  );
  const hidden = providerOverrides(settings, effective.mcpServers, context?.providerInstanceId);
  const disabledServers: string[] = [];
  const servers: ResolvedMcpServer[] = [];
  for (const [name, server] of Object.entries(effective.mcpServers)) {
    const assigned = assignedToProvider(settings, name, context?.providerInstanceId);
    if (!server.enabled || (!assigned && settings.mcpServers[name]?.enabled === false)) {
      disabledServers.push(name);
    } else if (assigned && !hidden.has(name)) {
      servers.push({ name, transport: server.transport });
    }
  }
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
  const assignments = skillAssignments(settings.skills, context?.providerInstanceId);
  return agentTools(
    servers.toSorted((left, right) => left.name.localeCompare(right.name)),
    [...effective.disabledSkills, ...assignments.disabled],
    legacyServers.toSorted((left, right) => left.name.localeCompare(right.name)),
    disabledServers.toSorted(),
  );
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
  legacyServers: ReadonlyArray<McpServerDefinition> = [],
  disabledServers: ReadonlyArray<string> = [],
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const switches = disabledServers.length === 0 ? {} : { disabledServers };
  const fingerprint =
    servers.length === 0 &&
    disabledSkills.length === 0 &&
    legacyServers.length === 0 &&
    disabledServers.length === 0
      ? ""
      : NodeCrypto.createHash("sha256")
          .update(JSON.stringify({ servers, disabledSkills, legacyServers, ...switches }))
          .digest("hex");
  return {
    servers,
    ...switches,
    disabledSkills,
    fingerprint,
    ...(legacyServers.length === 0 ? {} : { legacyServers }),
  };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since T3 can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const hidden = providerOverrides(input.settings, effective.mcpServers, input.providerInstanceId);
  const mcpServers = Object.entries(project.mcpServers)
    .filter(
      ([name]) =>
        !hidden.has(name) && assignedToProvider(input.settings, name, input.providerInstanceId),
    )
    .map(([name, server]): AgentToolsMcpServer => {
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerTransportSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled,
      };
    })
    .toSorted(byName);
  const skills = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const provider of input.providers) {
    const { disabled } = skillAssignments(input.settings.skills, provider.instanceId);
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled || disabled.has(skill.name)) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
      }))
      .toSorted(byName),
  };
}
