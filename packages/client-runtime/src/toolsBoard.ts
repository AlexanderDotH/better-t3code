import {
  type AdoptMcpServerInput,
  type AgentMcpServer,
  type AgentMcpServerSource,
  type McpServerConfig,
  type McpServerDefinition,
  type McpServerTransport,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
  type SkillDescriptor,
  type SkillShareInput,
  suggestMcpServerName,
  supportsSkillSharing,
} from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

export type ToolsBoardTarget = SkillShareInput["target"];
export type ToolsBoardBlockReason =
  | "same-lane"
  | "covered"
  | "sse"
  | "cwd"
  | "required-provider"
  | "unsupported-provider"
  | "read-only"
  | "unavailable"
  | "empty-target";

export function toolsBoardBlockMessage(reason: ToolsBoardBlockReason, resolve: M = mFallback) {
  switch (reason) {
    case "same-lane":
      return resolve(msg("This card is already here."));
    case "covered":
      return resolve(msg("T3 already has this server."));
    case "sse":
      return resolve(msg("T3 can’t import SSE servers."));
    case "cwd":
      return resolve(msg("T3 can’t import servers with a working directory."));
    case "required-provider":
      return resolve(
        msg("A provider reads the shared skill folder directly and can’t be excluded."),
      );
    case "unsupported-provider":
      return resolve(msg("This provider doesn’t support skill links."));
    case "read-only":
      return resolve(msg("This skill can’t be shared."));
    case "unavailable":
      return resolve(msg("This card can’t be moved here."));
    case "empty-target":
      return resolve(msg("Select at least one provider."));
  }
}

export type ToolsBoardCard = {
  readonly id: string;
  readonly name: string;
  readonly copyName?: string;
  readonly target: ToolsBoardTarget;
  readonly blocked?: ToolsBoardBlockReason;
} & (
  | { readonly kind: "server"; readonly config: McpServerConfig }
  | {
      readonly kind: "file";
      readonly targetName: string;
      readonly server: AgentMcpServer;
      readonly source: AgentMcpServerSource;
      readonly covered: boolean;
    }
  | { readonly kind: "legacy"; readonly targetName: string; readonly server: McpServerDefinition }
  | { readonly kind: "skill"; readonly skill: SkillDescriptor }
);

export interface ToolsBoardLane {
  readonly id: string;
  readonly provider?: ServerProvider;
  readonly cards: readonly ToolsBoardCard[];
}

export type ToolsBoardAction =
  | { readonly kind: "blocked"; readonly reason: ToolsBoardBlockReason }
  | { readonly kind: "settings"; readonly patch: ServerSettingsPatch }
  | { readonly kind: "adopt"; readonly input: AdoptMcpServerInput }
  | { readonly kind: "share"; readonly input: SkillShareInput };

const variablesOf = (transport: McpServerTransport) =>
  transport.type === "stdio" ? transport.env : transport.headers;

// Arguments compare one by one: `["a b"]` and `["a", "b"]` show the same command line.
function sameAddress(found: McpServerTransport, saved: McpServerTransport): boolean {
  if (found.type === "http" || saved.type === "http") {
    return found.type === "http" && saved.type === "http" && found.url === saved.url;
  }
  return (
    found.command === saved.command &&
    found.args.length === saved.args.length &&
    found.args.every((arg, index) => arg === saved.args[index])
  );
}

// The server redacts literal values, so only references can be compared by value.
function sameVariables(found: McpServerTransport, saved: McpServerTransport): boolean {
  const ours = variablesOf(saved);
  const theirs = variablesOf(found);
  return (
    ours.length === theirs.length &&
    theirs.every((variable) =>
      ours.some(
        (own) => own.name === variable.name && (variable.sensitive || own.value === variable.value),
      ),
    )
  );
}

export function isAgentMcpServerInT3(
  server: AgentMcpServer,
  configs: Readonly<Record<string, McpServerConfig>>,
): boolean {
  const transport = server.transport;
  if (transport === undefined) return false;
  const base = suggestMcpServerName(server.name, new Set());
  return Object.entries(configs).some(
    ([name, config]) =>
      (name === base ||
        (name.startsWith(`${base}-`) && /^\d+$/.test(name.slice(base.length + 1)))) &&
      sameAddress(transport, config.transport) &&
      sameVariables(transport, config.transport),
  );
}

export function buildToolsBoard(input: {
  readonly tab: "mcp" | "skills";
  readonly settings: Pick<ServerSettings, "mcpServers" | "mcpServerProviders" | "mcp">;
  readonly providers: readonly ServerProvider[];
  readonly agentServers?: readonly AgentMcpServer[];
  readonly skills?: readonly SkillDescriptor[];
  readonly version?: number;
}): readonly ToolsBoardLane[] {
  const active = input.providers.filter((provider) => provider.enabled);
  const copies = (input.version ?? 2) >= 2;
  const disabled: ToolsBoardCard[] = [];
  const all: ToolsBoardCard[] = [];
  const t3: ToolsBoardCard[] = [];
  const byProvider = new Map(active.map(({ instanceId }) => [instanceId, Array<ToolsBoardCard>()]));
  function add(card: ToolsBoardCard) {
    if (
      (card.kind === "server" && !card.config.enabled) ||
      (card.kind === "skill" && !card.skill.enabled && !card.skill.readOnly)
    ) {
      disabled.push(card);
    } else if (card.target === "all") {
      all.push(card);
    } else if (card.target.length === 0) {
      t3.push(card);
    } else {
      for (const id of new Set(card.target)) byProvider.get(id)?.push(card);
    }
  }

  if (input.tab === "skills") {
    const names = new Set(input.skills?.map((skill) => skill.name.toLowerCase()));
    for (const skill of input.skills ?? []) {
      if (skill.scope !== "global") continue;
      add({
        id: `skill:${skill.id}`,
        kind: "skill",
        name: skill.name,
        ...(copies && skill.sharing ? { copyName: nextSkillName(skill.name, names) } : {}),
        skill,
        target:
          skill.sharing?.target ?? (skill.providerInstanceId ? [skill.providerInstanceId] : []),
        ...(skill.sharing ? {} : { blocked: "read-only" }),
      });
    }
  } else {
    const { mcpServers, mcpServerProviders, mcp } = input.settings;
    const taken = new Set(Object.keys(mcpServers));
    for (const [name, config] of Object.entries(mcpServers)) {
      add({
        id: `server:${name}`,
        kind: "server",
        name,
        ...(copies ? { copyName: suggestMcpServerName(name, taken) } : {}),
        config,
        target: Object.hasOwn(mcpServerProviders, name) ? mcpServerProviders[name]! : "all",
      });
    }
    for (const server of mcp.servers) {
      if (server.scope !== "global") continue;
      const routing = server.providerRouting;
      const targetName = suggestMcpServerName(server.name, taken);
      add({
        id: `legacy:${server.id}`,
        kind: "legacy",
        name: server.name,
        targetName,
        ...(copies
          ? { copyName: suggestMcpServerName(server.name, new Set([...taken, targetName])) }
          : {}),
        server,
        target: routing.mode === "all" ? "all" : routing.instanceIds,
        ...(server.transport === "sse"
          ? { blocked: "sse" }
          : server.transport === "stdio" && server.cwd
            ? { blocked: "cwd" }
            : {}),
      });
    }
    for (const server of input.agentServers ?? []) {
      const covered = isAgentMcpServerInT3(server, mcpServers);
      const targetName = suggestMcpServerName(server.name, taken);
      for (const source of server.sources) {
        for (const provider of active) {
          if (provider.driver !== source.driver) continue;
          add({
            id: JSON.stringify(["file", source.driver, source.file, source.project, server.name]),
            kind: "file",
            name: server.name,
            targetName,
            server,
            source,
            covered,
            target: [provider.instanceId],
            ...(covered
              ? { blocked: "covered" }
              : !server.transport
                ? { blocked: "sse" }
                : server.dropped.includes("cwd")
                  ? { blocked: "cwd" }
                  : {}),
          });
        }
      }
    }
  }

  return [
    { id: "disabled", cards: disabled },
    { id: "all", cards: all },
    ...active.map((provider) => ({
      id: `provider:${provider.instanceId}`,
      provider,
      cards: byProvider.get(provider.instanceId)!,
    })),
    ...(input.tab === "skills" ? [{ id: "t3", cards: t3 }] : []),
  ];
}

export function toolsBoardRemoveServer(name: string): ServerSettingsPatch {
  return { mcpServers: { [name]: null }, mcpServerProviders: { [name]: null } };
}

export function toolsBoardSaveServer(
  name: string,
  config: McpServerConfig,
  target: ToolsBoardTarget,
  previousName?: string,
): ServerSettingsPatch {
  const previous = previousName && previousName !== name ? { [previousName]: null } : {};
  return {
    mcpServers: { ...previous, [name]: config },
    mcpServerProviders: { ...previous, [name]: target === "all" ? null : target },
  };
}

export function toolsBoardSetTarget(
  card: ToolsBoardCard,
  target: ToolsBoardTarget,
): ToolsBoardAction {
  if (card.blocked) return { kind: "blocked", reason: card.blocked };
  if (card.kind === "skill") {
    const { name, path, sharing } = card.skill;
    if (target !== "all" && sharing?.requiredProviders.some((id) => !target.includes(id))) {
      return { kind: "blocked", reason: "required-provider" };
    }
    return { kind: "share", input: { name, path, target } };
  }
  if (target !== "all" && target.length === 0) return { kind: "blocked", reason: "empty-target" };
  if (card.kind === "server") {
    return {
      kind: "settings",
      patch: { mcpServerProviders: { [card.name]: target === "all" ? null : target } },
    };
  }
  return {
    kind: "adopt",
    input: {
      name: card.targetName,
      ...(target === "all" ? {} : { providers: target }),
      source:
        card.kind === "legacy"
          ? { kind: "legacy", id: card.server.id }
          : {
              kind: "file",
              driver: card.source.driver,
              file: card.source.file,
              name: card.name,
              ...(card.source.project === undefined ? {} : { project: card.source.project }),
            },
    },
  };
}

function nextSkillName(name: string, names: ReadonlySet<string>) {
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const next = name.slice(0, 64 - suffix.length) + suffix;
    if (!names.has(next.toLowerCase())) return next;
  }
}

export function toolsBoardDuplicate(
  card: ToolsBoardCard,
  provider?: ServerProvider,
): ToolsBoardAction {
  if (card.blocked) return { kind: "blocked", reason: card.blocked };
  if (!card.copyName) return { kind: "blocked", reason: "unavailable" };
  const target = provider ? [provider.instanceId] : card.target;
  if (card.kind === "server" || card.kind === "legacy") {
    return {
      kind: "adopt",
      input: {
        source:
          card.kind === "server"
            ? { kind: "saved", name: card.name, override: !!provider }
            : { kind: "legacy", id: card.server.id, copy: provider ? "override" : "duplicate" },
        name: card.copyName,
        ...(target === "all" ? {} : { providers: target }),
      },
    };
  }
  if (card.kind === "skill") {
    return {
      kind: "share",
      input: {
        name: card.name,
        path: card.skill.path,
        target,
        copyAs: card.copyName,
        ...(provider ? { override: true } : {}),
        ...(!card.skill.enabled ? { enabled: false } : {}),
      },
    };
  }
  return { kind: "blocked", reason: "read-only" };
}

export function toolsBoardDrop(
  card: ToolsBoardCard,
  from: ToolsBoardLane,
  to: ToolsBoardLane,
): ToolsBoardAction {
  if (card.blocked) return { kind: "blocked", reason: card.blocked };
  if (from.id === to.id && (card.kind === "server" || card.kind === "skill")) {
    return { kind: "blocked", reason: "same-lane" };
  }
  if (to.id === "disabled") {
    if (card.kind === "server")
      return {
        kind: "settings",
        patch: { mcpServers: { [card.name]: { ...card.config, enabled: false } } },
      };
    if (card.kind === "skill" && !card.skill.readOnly && card.copyName)
      return {
        kind: "share",
        input: { name: card.name, path: card.skill.path, target: card.target, enabled: false },
      };
    return { kind: "blocked", reason: "unavailable" };
  }
  if (card.kind === "skill" && to.provider && !supportsSkillSharing(to.provider.driver)) {
    return { kind: "blocked", reason: "unsupported-provider" };
  }
  if (to.provider && card.kind !== "file") {
    const source =
      from.id === "all"
        ? card.name
        : card.kind === "server"
          ? card.config.overrideOf
          : card.kind === "skill"
            ? card.skill.sharing?.overrideOf
            : undefined;
    if (
      source &&
      to.cards.some(
        (c) =>
          c.id !== card.id &&
          ((c.kind === "server" && c.config.overrideOf === source) ||
            (c.kind === "skill" && c.skill.sharing?.overrideOf === source)),
      )
    )
      return { kind: "blocked", reason: "same-lane" };
    if (from.id === "all") return toolsBoardDuplicate(card, to.provider);
  }
  const remaining =
    from.provider && card.target !== "all" && (card.kind === "server" || card.kind === "skill")
      ? card.target.filter((id) => id !== from.provider?.instanceId)
      : [];
  const target =
    to.id === "all"
      ? "all"
      : to.provider
        ? [...new Set([...remaining, to.provider.instanceId])]
        : [];
  if (from.id === "disabled" && card.kind === "server") {
    return {
      kind: "settings",
      patch: toolsBoardSaveServer(card.name, { ...card.config, enabled: true }, target),
    };
  }
  if (from.id === "disabled" && card.kind === "skill") {
    if (!card.copyName) return { kind: "blocked", reason: "read-only" };
    return {
      kind: "share",
      input: { name: card.name, path: card.skill.path, target, enabled: true },
    };
  }
  return toolsBoardSetTarget(card, target);
}
