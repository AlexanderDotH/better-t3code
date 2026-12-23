import type { McpServerDefinition, ResolvedMcpServer, ThreadId } from "@t3tools/contracts";
import { managedMcpProviderKey } from "@t3tools/provider-core/server/mcpConfiguration";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import * as Effect from "effect/Effect";

import { type BetterT3TurnPolicy, isBetterT3ReadOnly } from "./readOnly.ts";

type Session = McpProviderSessionConfig | undefined;

export const withholdsBetterT3Servers = (session: Session, policy: BetterT3TurnPolicy) =>
  isBetterT3ReadOnly(policy) || session?.deepPlan?.phase === "review";

const variables = (values: Readonly<Record<string, { readonly value: string }>>) =>
  Object.entries(values).map(([name, { value }]) => ({ name, value, sensitive: false }));

const legacyServer = (server: McpServerDefinition): ResolvedMcpServer => ({
  name: managedMcpProviderKey(server.id),
  transport:
    server.transport === "stdio"
      ? {
          type: "stdio",
          command: server.command,
          args: server.args,
          env: variables(server.env),
        }
      : { type: "http", url: server.url, headers: variables(server.headers) },
});

/** The session as one turn may use it: legacy servers join the list, read-only turns get none. */
export function betterT3TurnSession(session: Session, policy: BetterT3TurnPolicy): Session {
  if (session?.tools === undefined) return session;
  const { legacyServers = [], ...tools } = session.tools;
  const names = new Set(tools.servers.map((server) => server.name));
  return {
    ...session,
    tools: {
      ...tools,
      servers: withholdsBetterT3Servers(session, policy)
        ? []
        : [
            ...legacyServers.map(legacyServer).filter((server) => !names.has(server.name)),
            ...tools.servers,
          ],
    },
  };
}

export const betterT3EnabledSkills = (
  mcpSessions: McpProviderSessions.McpProviderSessions["Service"],
  threadId: ThreadId,
  mentions: ReadonlyArray<string>,
) =>
  mentions.length === 0
    ? Effect.succeed(mentions)
    : Effect.map(mcpSessions.read(threadId), (session) => {
        const disabled = session?.tools?.disabledSkills ?? [];
        return mentions.filter((name) => !isSkillDisabled(disabled, name));
      });
