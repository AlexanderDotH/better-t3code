import type { McpServerConfig, McpServerDefinition } from "@t3tools/contracts";

export function legacyMcpServerConfig(server: McpServerDefinition): McpServerConfig | undefined {
  if (server.transport === "stdio" && server.cwd === undefined) {
    return {
      enabled: server.enabled,
      transport: {
        type: "stdio",
        command: server.command,
        args: server.args,
        env: Object.entries(server.env).map(([name, entry]) => ({ name, ...entry })),
      },
    };
  }
  if (server.transport === "http") {
    return {
      enabled: server.enabled,
      transport: {
        type: "http",
        url: server.url,
        headers: Object.entries(server.headers).map(([name, entry]) => ({ name, ...entry })),
      },
    };
  }
  return undefined;
}
