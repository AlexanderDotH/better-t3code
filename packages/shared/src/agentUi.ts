import { type AgentAppId, AgentAppPermission } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const AGENT_UI_FENCE_LANGUAGE = "openui";
export const AGENT_APP_FENCE_LANGUAGE = "openui-app";

export interface AgentAppCredential {
  readonly name: string;
  readonly label: string;
}

export interface AgentAppBlock {
  readonly name: string;
  readonly description: string;
  readonly hosts: ReadonlyArray<string>;
  readonly credentials: ReadonlyArray<AgentAppCredential>;
  /** `agents: yes` in the header: the app asks to start AI agents. */
  readonly agents: boolean;
  /** `permissions: archive, media` in the header: what the app asks to do with an archive. */
  readonly permissions: ReadonlyArray<AgentAppPermission>;
  readonly document: string;
}

interface SavedAppIdentity {
  readonly id: AgentAppId;
  readonly name: string;
  readonly sourceThreadId?: string | undefined;
}

export function resolveAgentAppSaveTarget<A extends SavedAppIdentity>(
  apps: readonly A[],
  block: Pick<AgentAppBlock, "name">,
  threadId: string | null,
  editedAppId: AgentAppId | null,
):
  | { readonly app: A; readonly status: "update" }
  | {
      readonly app: null;
      readonly status: "new" | "missing" | "ambiguous";
    } {
  if (editedAppId !== null) {
    const app = apps.find((entry) => entry.id === editedAppId);
    return app ? { app, status: "update" } : { app: null, status: "missing" };
  }
  const normalize = (name: string) => name.trim().toLowerCase();
  const name = normalize(block.name);
  const named = apps.filter((app) => normalize(app.name) === name);
  const fromThread =
    threadId === null ? [] : named.filter((app) => app.sourceThreadId === threadId);
  const candidates = fromThread.length ? fromThread : named;
  if (candidates.length === 1) return { app: candidates[0]!, status: "update" };
  return { app: null, status: candidates.length ? "ambiguous" : "new" };
}

const HEADER_LINE = /^([a-z]+)\s*:\s*(.*)$/i;
const CREDENTIAL = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\((.*)\))?$/;

const isPermission = Schema.is(AgentAppPermission);

const splitList = (value: string) =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

/**
 * Reads an `openui-app` fence body: `key: value` header lines, a `---` line, then the OpenUI
 * document. While the header is still streaming in, returns what is known with an empty document.
 */
export function parseAgentAppBlock(text: string): AgentAppBlock | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const separator = lines.findIndex((line) => line.trim() === "---");
  const header = separator === -1 ? lines : lines.slice(0, separator);
  const fields = new Map<string, string>();
  for (const [index, raw] of header.entries()) {
    const line = raw.trim();
    if (line === "") continue;
    const match = HEADER_LINE.exec(line);
    if (match) {
      fields.set(match[1]!.toLowerCase(), match[2]!.trim());
      continue;
    }
    // The last line of a header that has not reached `---` may still be half written.
    if (separator === -1 && index === header.length - 1) continue;
    return null;
  }
  const name = fields.get("name") ?? "";
  if (separator !== -1 && name === "") return null;
  const credentials: AgentAppCredential[] = [];
  for (const entry of splitList(fields.get("credentials") ?? "")) {
    const match = CREDENTIAL.exec(entry);
    if (!match) continue;
    const label = match[2]?.trim();
    credentials.push({ name: match[1]!, label: label ? label : match[1]! });
  }
  return {
    name,
    description: fields.get("description") ?? "",
    hosts: splitList(fields.get("hosts") ?? "").map((host) => host.toLowerCase()),
    credentials,
    permissions: [
      ...new Set(
        splitList(fields.get("permissions") ?? "").map((permission) => permission.toLowerCase()),
      ),
    ].filter(isPermission),
    agents: /^(?:yes|true)$/i.test(fields.get("agents") ?? ""),
    document: separator === -1 ? "" : lines.slice(separator + 1).join("\n"),
  };
}

const APP_FENCE = new RegExp(
  `^(\`{3,})${AGENT_APP_FENCE_LANGUAGE}[ \\t]*\\n([\\s\\S]*?)\\n\\1\`*[ \\t]*$`,
  "gm",
);

/** An app that can be shown: a complete header and a document. */
export function readAgentAppBlock(code: string): AgentAppBlock | null {
  const app = parseAgentAppBlock(code);
  return app !== null && app.document.trim() !== "" ? app : null;
}

/** `start` is the part's offset in the message. */
export type AgentAppMessagePart =
  | { readonly start: number; readonly text: string }
  | { readonly start: number; readonly app: AgentAppBlock };

/** A message split at its complete `openui-app` blocks, so each can be drawn as the app it is. */
export function splitAgentAppBlocks(text: string): ReadonlyArray<AgentAppMessagePart> {
  if (!text.includes(AGENT_APP_FENCE_LANGUAGE)) return [{ start: 0, text }];
  const parts: AgentAppMessagePart[] = [];
  let end = 0;
  for (const match of text.matchAll(APP_FENCE)) {
    const app = readAgentAppBlock(match[2]!);
    if (app === null) continue;
    if (match.index > end) parts.push({ start: end, text: text.slice(end, match.index) });
    parts.push({ start: match.index, app });
    end = match.index + match[0].length;
  }
  if (end < text.length || parts.length === 0) parts.push({ start: end, text: text.slice(end) });
  return parts;
}

/** Puts each app's name where its source stood, for previews that show a prompt as plain text. */
export function agentAppBlocksToNames(text: string): string {
  return splitAgentAppBlocks(text)
    .map((part) => ("app" in part ? part.app.name : part.text))
    .join("");
}
