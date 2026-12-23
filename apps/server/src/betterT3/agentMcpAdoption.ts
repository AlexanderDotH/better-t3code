import type { AdoptMcpServerInput, ProviderDriverKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";

import type { FoundMcpServer } from "../mcp/AgentMcpServers.ts";

type FileSource = Extract<AdoptMcpServerInput["source"], { kind: "file" }>;

interface AgentConfigFile {
  readonly driver: ProviderDriverKind;
  readonly path: string;
  readonly parse: (text: string) => ReadonlyArray<FoundMcpServer>;
}

export type ReadForAdoption = (source: FileSource) => Effect.Effect<FoundMcpServer | undefined>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && !Array.isArray(value);

/** jsonc-parser otherwise returns a partial config while another app is writing it. */
export function parseAgentJson(text: string): unknown {
  const errors: ParseError[] = [];
  const file: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length === 0 ? file : undefined;
}

export const parseOpenCodeJson =
  (jsonEntry: (name: string, entry: unknown) => FoundMcpServer | undefined) =>
  (text: string): ReadonlyArray<FoundMcpServer> => {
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
      if (!Array.isArray(command)) return jsonEntry(name, { ...config, command }) ?? [];
      if (!command.length || !command.every((arg) => typeof arg === "string")) return [];
      return jsonEntry(name, { ...config, command: command[0], args: command.slice(1) }) ?? [];
    });
  };

/** T3 cannot start a server in its own folder, so one that asks for a folder is a server of its own. */
export const folderKey = ({ transport, dropped }: Pick<FoundMcpServer, "transport" | "dropped">) =>
  transport !== undefined && dropped.includes("cwd") ? "\ncwd" : "";

// Set only while one file is parsed, which never waits, so no other read can see it.
let adopting = false;

/** What a variable carries besides its name: the list for clients never holds a written value. */
export const foundValue = (written: string) => (adopting ? written : "");

function parseWithValues(config: AgentConfigFile, text: string) {
  adopting = true;
  try {
    return config.parse(text);
  } finally {
    adopting = false;
  }
}

const displayPath = (home: string, file: string) =>
  file === home || file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file;

export const readForAdoption = (
  fs: FileSystem.FileSystem,
  configFiles: Effect.Effect<ReadonlyArray<AgentConfigFile>>,
): ReadForAdoption =>
  Effect.fn("AgentMcpServers.readForAdoption")(function* (source) {
    const home = yield* HostProcess.HomeDirectory;
    // The client identifies a known source. Never open a path supplied in the request.
    const config = (yield* configFiles).find(
      (candidate) =>
        candidate.driver === source.driver && displayPath(home, candidate.path) === source.file,
    );
    if (!config) return undefined;
    const text = yield* fs.readFileString(config.path).pipe(Effect.option);
    if (Option.isNone(text)) return undefined;
    const servers = yield* Effect.try({
      try: () => parseWithValues(config, text.value),
      catch: () => "unreadable" as const,
    }).pipe(Effect.orElseSucceed(() => []));
    return servers.find(
      (entry) =>
        entry.name === source.name &&
        (entry.project === undefined ? undefined : displayPath(home, entry.project)) ===
          source.project,
    );
  });
