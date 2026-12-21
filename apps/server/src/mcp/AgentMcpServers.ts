/**
 * Reads the MCP servers agents load from their own config files, so Settings → Tools can offer
 * to add them to T3's list. Read-only: T3 never writes a provider's config.
 */
import {
  type AdoptMcpServerInput,
  ProviderDriverKind,
  type AgentMcpServer,
  type AgentMcpServerSource,
  McpServerTransport,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";

import * as McpServerIcons from "./McpServerIcons.ts";

/** One server as one config file states it. */
export interface FoundMcpServer {
  readonly name: string;
  readonly transport?: McpServerTransport;
  readonly unsupported?: "sse";
  readonly valuesToEnter: ReadonlyArray<string>;
  readonly dropped: ReadonlyArray<string>;
  readonly disabled: boolean;
  /** The folder of the one project the server applies to. */
  readonly project?: string;
}

const decodeTransport = Schema.decodeUnknownOption(McpServerTransport);
// Only a plain reference, alone or after an auth scheme: a fallback (`${TOKEN:-sk-…}`) or other
// text beside it can hold the secret itself.
const REFERENCE = /^(?:(?:Bearer|Basic|Token) )?\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const stringOf = (value: unknown) => (typeof value === "string" ? value : undefined);

type ReadMode = "list" | "adopt";

function variables(
  record: unknown,
  valuesToEnter: Array<string>,
  mode: ReadMode,
  label = (name: string) => name,
) {
  if (!isRecord(record)) return [];
  return Object.entries(record).flatMap(([name, value]) => {
    if (typeof value !== "string") return [];
    if (REFERENCE.test(value)) return [{ name, value, sensitive: false }];
    if (mode === "list") valuesToEnter.push(label(name));
    return [{ name, value: mode === "adopt" ? value : "", sensitive: true }];
  });
}

function found(
  name: string,
  transport: unknown,
  rest: Omit<FoundMcpServer, "name" | "transport">,
): FoundMcpServer | undefined {
  if (rest.unsupported !== undefined) return { name, ...rest };
  const decoded = decodeTransport(transport);
  return Option.isSome(decoded) ? { name, transport: decoded.value, ...rest } : undefined;
}

// The `mcpServers` shape Claude, Cursor (Grok Build), Kiro, Antigravity and fx share.
const JSON_ENTRY_KEYS = new Set([
  "type",
  "command",
  "args",
  "env",
  "url",
  "serverUrl",
  "httpUrl",
  "headers",
  "disabled",
  "enabled",
]);

function jsonEntry(
  name: string,
  entry: unknown,
  mode: ReadMode,
  project?: string,
): FoundMcpServer | undefined {
  if (!isRecord(entry)) return undefined;
  const valuesToEnter: Array<string> = [];
  const dropped = Object.keys(entry).filter((key) => !JSON_ENTRY_KEYS.has(key));
  const disabled = entry.disabled === true || entry.enabled === false;
  const common = {
    valuesToEnter,
    dropped,
    disabled,
    ...(project === undefined ? {} : { project }),
  };
  const command = stringOf(entry.command);
  if (command !== undefined) {
    const args = Array.isArray(entry.args)
      ? entry.args.filter((arg) => typeof arg === "string")
      : [];
    return found(
      name,
      { type: "stdio", command, args, env: variables(entry.env, valuesToEnter, mode) },
      common,
    );
  }
  const url = stringOf(entry.url) ?? stringOf(entry.serverUrl) ?? stringOf(entry.httpUrl);
  if (url === undefined) return undefined;
  if (entry.type === "sse") return found(name, undefined, { ...common, unsupported: "sse" });
  const headers = variables(entry.headers, valuesToEnter, mode, (header) => `${header} header`);
  return found(name, { type: "http", url, headers }, common);
}

function jsonServers(
  servers: unknown,
  mode: ReadMode,
  project?: string,
): ReadonlyArray<FoundMcpServer> {
  if (!isRecord(servers)) return [];
  return Object.entries(servers).flatMap(
    ([name, entry]) => jsonEntry(name, entry, mode, project) ?? [],
  );
}

function parseAgentJson(text: string) {
  // jsonc-parser otherwise returns a partial config while another app is writing it.
  const errors: ParseError[] = [];
  const file: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length === 0 ? file : undefined;
}

/** A JSON (or JSONC) file with a top-level `mcpServers`. */
function parseMcpServersJson(text: string, mode: ReadMode): ReadonlyArray<FoundMcpServer> {
  const file = parseAgentJson(text);
  return isRecord(file) ? jsonServers(file.mcpServers, mode) : [];
}

/** Claude's `.claude.json`: user servers, then each project's own. */
export function parseClaudeJson(
  text: string,
  mode: ReadMode = "list",
): ReadonlyArray<FoundMcpServer> {
  const file = parseAgentJson(text);
  if (!isRecord(file)) return [];
  const projects = isRecord(file.projects) ? Object.entries(file.projects) : [];
  return [
    ...jsonServers(file.mcpServers, mode),
    ...projects.flatMap(([folder, project]) =>
      isRecord(project) ? jsonServers(project.mcpServers, mode, folder) : [],
    ),
  ];
}

function parseOpenCodeJson(text: string, mode: ReadMode): ReadonlyArray<FoundMcpServer> {
  const file = parseAgentJson(text);
  if (!isRecord(file) || !isRecord(file.mcp)) return [];
  const servers =
    isRecord(file.mcp.servers) && typeof file.mcp.servers.type !== "string"
      ? file.mcp.servers
      : file.mcp;
  return Object.entries(servers).flatMap(([name, entry]) => {
    if (!isRecord(entry)) return [];
    const { command, environment, ...rest } = entry;
    const config = { ...rest, env: environment ?? entry.env };
    if (!Array.isArray(command)) return jsonEntry(name, { ...config, command }, mode) ?? [];
    if (!command.length || !command.every((arg) => typeof arg === "string")) return [];
    return jsonEntry(name, { ...config, command: command[0], args: command.slice(1) }, mode) ?? [];
  });
}

const CODEX_ENTRY_KEYS = new Set([
  "command",
  "args",
  "env",
  "env_vars",
  "url",
  "bearer_token_env_var",
  "http_headers",
  "env_http_headers",
  "enabled",
]);

/** One entry per name, the first winning: a value written out beats one passed through. */
function firstByName<A extends { readonly name: string }>(
  entries: ReadonlyArray<A>,
  key: (name: string) => string = (name) => name,
): ReadonlyArray<A> {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const name = key(entry.name);
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}

/** Codex's `config.toml` `[mcp_servers.<name>]` tables. */
export function parseCodexToml(
  text: string,
  mode: ReadMode = "list",
): ReadonlyArray<FoundMcpServer> {
  const file: unknown = parseToml(text);
  if (!isRecord(file) || !isRecord(file.mcp_servers)) return [];
  return Object.entries(file.mcp_servers).flatMap(([name, entry]) => {
    if (!isRecord(entry)) return [];
    const valuesToEnter: Array<string> = [];
    const common = {
      valuesToEnter,
      dropped: Object.keys(entry).filter((key) => !CODEX_ENTRY_KEYS.has(key)),
      disabled: entry.enabled === false,
    };
    // Names Codex passes through from its own environment, skipping unset ones: an empty default
    // keeps T3 from leaving the whole server out over one.
    const passedThrough = (Array.isArray(entry.env_vars) ? entry.env_vars : []).flatMap(
      (variable) =>
        typeof variable === "string" ? [{ name: variable, value: `\${${variable}:-}` }] : [],
    );
    const command = stringOf(entry.command);
    if (command !== undefined) {
      const args = Array.isArray(entry.args)
        ? entry.args.filter((arg) => typeof arg === "string")
        : [];
      const env = firstByName([...variables(entry.env, valuesToEnter, mode), ...passedThrough]);
      return found(name, { type: "stdio", command, args, env }, common) ?? [];
    }
    const url = stringOf(entry.url);
    if (url === undefined) return [];
    const bearer = stringOf(entry.bearer_token_env_var);
    const headers = firstByName(
      [
        ...variables(entry.http_headers, valuesToEnter, mode, (header) => `${header} header`),
        ...(bearer === undefined ? [] : [{ name: "Authorization", value: `Bearer \${${bearer}}` }]),
        ...(isRecord(entry.env_http_headers)
          ? Object.entries(entry.env_http_headers).flatMap(([header, variable]) =>
              typeof variable === "string" ? [{ name: header, value: `\${${variable}:-}` }] : [],
            )
          : []),
      ],
      (header) => header.toLowerCase(),
    );
    return found(name, { type: "http", url, headers }, common) ?? [];
  });
}

interface ConfigFile {
  readonly agent: string;
  readonly driver: ProviderDriverKind;
  readonly path: string;
  readonly parse: (text: string, mode: ReadMode) => ReadonlyArray<FoundMcpServer>;
}

const configFiles = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const env = yield* HostProcess.Environment;
  const dir = (variable: string, fallback: string) => {
    const value = env[variable]?.trim();
    return value === undefined || value.length === 0 ? path.join(home, fallback) : value;
  };
  return [
    {
      agent: "Claude",
      driver: ProviderDriverKind.make("claudeAgent"),
      path: path.join(dir("CLAUDE_CONFIG_DIR", ""), ".claude.json"),
      parse: parseClaudeJson,
    },
    {
      agent: "Codex",
      driver: ProviderDriverKind.make("codex"),
      path: path.join(dir("CODEX_HOME", ".codex"), "config.toml"),
      parse: parseCodexToml,
    },
    {
      agent: "Grok Build",
      driver: ProviderDriverKind.make("cursor"),
      path: path.join(dir("CURSOR_CONFIG_DIR", ".cursor"), "mcp.json"),
      parse: parseMcpServersJson,
    },
    {
      agent: "OpenCode",
      driver: ProviderDriverKind.make("opencode"),
      path: path.join(dir("XDG_CONFIG_HOME", ".config"), "opencode", "opencode.json"),
      parse: parseOpenCodeJson,
    },
    {
      agent: "Kiro",
      driver: ProviderDriverKind.make("kiro"),
      path: path.join(home, ".kiro", "settings", "mcp.json"),
      parse: parseMcpServersJson,
    },
    {
      agent: "Antigravity",
      driver: ProviderDriverKind.make("antigravity"),
      path: path.join(home, ".gemini", "antigravity", "mcp_config.json"),
      parse: parseMcpServersJson,
    },
    {
      agent: "fx",
      driver: ProviderDriverKind.make("fx"),
      path: path.join(dir("FX_HOME", ".fx"), "mcp.json"),
      parse: parseMcpServersJson,
    },
  ] satisfies ReadonlyArray<ConfigFile>;
});

/** Two files name the same server when everything T3 would save matches. */
function sameServerKey({
  name,
  transport,
  unsupported,
  dropped,
}: Omit<FoundMcpServer, "disabled">) {
  if (transport === undefined) return [name, unsupported].join("\n");
  const values = transport.type === "stdio" ? transport.env : transport.headers;
  // Length-prefixed, so arguments that join to the same command line stay apart.
  const exact = (text: string) => `${text.length}:${text}`;
  return [
    name,
    transport.type,
    dropped.includes("cwd") ? "cwd" : "",
    ...(transport.type === "stdio" ? [transport.command, ...transport.args] : [transport.url]),
    ...values.flatMap(({ name: key, value }) => [key, value]),
  ]
    .map(exact)
    .join("");
}

type FileSource = Extract<AdoptMcpServerInput["source"], { kind: "file" }>;

function displayPath(home: string, file: string) {
  return file === home || file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;
}

const readServers = Effect.fn("AgentMcpServers.readServers")(function* (
  fs: FileSystem.FileSystem,
  config: ConfigFile,
  mode: ReadMode,
) {
  const text = yield* fs.readFileString(config.path).pipe(Effect.option);
  if (Option.isNone(text)) return [];
  return yield* Effect.try({
    try: () => config.parse(text.value, mode),
    catch: () => "unreadable" as const,
  }).pipe(Effect.orElseSucceed(() => []));
});

export class AgentMcpServers extends Context.Service<
  AgentMcpServers,
  {
    /**
     * Every server the agents' config files name. The same server in several files is listed
     * once, with each file it came from; a missing or unreadable file names none.
     */
    readonly list: Effect.Effect<{ readonly servers: ReadonlyArray<AgentMcpServer> }>;
    readonly readForAdoption: (source: FileSource) => Effect.Effect<FoundMcpServer | undefined>;
  }
>()("t3/mcp/AgentMcpServers") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const icons = yield* Effect.serviceOption(McpServerIcons.McpServerIcons);
  const list = Effect.fn("AgentMcpServers.list")(function* () {
    return yield* listFrom(fs, icons).pipe(Effect.provideService(Path.Path, path));
  });
  const readForAdoption = Effect.fn("AgentMcpServers.readForAdoption")(function* (
    source: FileSource,
  ) {
    const home = yield* HostProcess.HomeDirectory;
    const files = yield* configFiles.pipe(Effect.provideService(Path.Path, path));
    // The client identifies a known source. Never open a path supplied in the request.
    const config = files.find(
      (candidate) =>
        candidate.driver === source.driver && displayPath(home, candidate.path) === source.file,
    );
    if (!config) return undefined;
    const servers = yield* readServers(fs, config, "adopt");
    return servers.find(
      (entry) =>
        entry.name === source.name &&
        (entry.project === undefined ? undefined : displayPath(home, entry.project)) ===
          source.project,
    );
  });
  return AgentMcpServers.of({ list: list(), readForAdoption });
});

export const layer = Layer.effect(AgentMcpServers, make);

const listFrom = Effect.fn("AgentMcpServers.listFrom")(function* (
  fs: FileSystem.FileSystem,
  icons: Option.Option<McpServerIcons.McpServerIcons["Service"]>,
) {
  const home = yield* HostProcess.HomeDirectory;
  const merged = new Map<
    string,
    {
      server: AgentMcpServer;
      sources: Array<AgentMcpServerSource>;
      dropped: Array<string>;
    }
  >();
  for (const config of yield* configFiles) {
    const servers = yield* readServers(fs, config, "list");
    for (const { project, disabled, ...server } of servers) {
      const source: AgentMcpServerSource = {
        agent: config.agent,
        driver: config.driver,
        file: displayPath(home, config.path),
        ...(project === undefined ? {} : { project: displayPath(home, project) }),
        ...(disabled ? { disabled } : {}),
      };
      const key = sameServerKey(server);
      const existing = merged.get(key);
      if (existing === undefined) {
        const sources = [source];
        const dropped = [...server.dropped];
        merged.set(key, { server: { ...server, sources, dropped }, sources, dropped });
      } else {
        existing.sources.push(source);
        // Every file's settings T3 leaves out are named, not just the first's.
        for (const setting of server.dropped) {
          if (!existing.dropped.includes(setting)) existing.dropped.push(setting);
        }
      }
    }
  }
  const servers = [...merged.values()].map(({ server }) => server);
  if (Option.isNone(icons)) return { servers };
  return {
    servers: yield* Effect.forEach(
      servers,
      (server) =>
        server.transport?.type !== "http"
          ? Effect.succeed(server)
          : icons.value
              .iconFor(server.transport.url)
              .pipe(Effect.map((icon) => (icon === undefined ? server : { ...server, icon }))),
      { concurrency: 4 },
    ),
  };
});
