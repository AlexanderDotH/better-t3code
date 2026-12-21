import type {
  AdoptMcpServerInput,
  AdoptMcpServerResult,
  McpServerConfig,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ServerSettings from "../serverSettings.ts";
import * as AgentMcpServers from "./AgentMcpServers.ts";
import { legacyMcpServerConfig } from "./legacyMcpServer.ts";
import * as McpConfigService from "./McpConfigService.ts";
import { mcpConfigError } from "./McpServerResolution.ts";

export const adoptMcpServer = Effect.fn("AgentMcpServerAdoption.adoptMcpServer")(function* ({
  source,
  name,
  providers,
}: AdoptMcpServerInput) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const current = yield* settings.getSettings.pipe(
    Effect.mapError(() => mcpConfigError("Could not read the MCP settings.")),
  );
  if (Object.hasOwn(current.mcpServers, name)) {
    return yield* mcpConfigError(
      "An MCP server with this name already exists. Choose another name.",
    );
  }
  if (providers?.length === 0) {
    return yield* mcpConfigError("Select at least one provider.");
  }

  let config: McpServerConfig;
  if (source.kind === "file") {
    const agents = yield* AgentMcpServers.AgentMcpServers;
    const entry = yield* agents.readForAdoption(source);
    if (!entry) return yield* mcpConfigError("The agent no longer lists this MCP server.");
    if (!entry.transport || entry.dropped.includes("cwd")) {
      return yield* mcpConfigError("T3 cannot import servers with SSE or a working directory.");
    }
    config = { enabled: !entry.disabled, transport: entry.transport };
  } else {
    const entry = current.mcp.servers.find((server) => server.id === source.id);
    if (!entry || entry.scope !== "global") {
      return yield* mcpConfigError("The environment has no such legacy MCP server.");
    }
    const converted = legacyMcpServerConfig(entry);
    if (!converted) {
      return yield* mcpConfigError("T3 cannot import servers with SSE or a working directory.");
    }
    const variables =
      converted.transport.type === "stdio" ? converted.transport.env : converted.transport.headers;
    if (variables.some((variable) => variable.valueRedacted && !variable.value)) {
      return yield* mcpConfigError(
        "A saved value is missing. Restore it before importing the server.",
      );
    }
    config = converted;
  }

  yield* settings
    .updateSettings({
      mcpServers: { [name]: config },
      mcpServerProviders: { [name]: providers === undefined ? null : [...new Set(providers)] },
    })
    .pipe(Effect.mapError(() => mcpConfigError("Could not save the MCP server.")));

  if (source.kind === "legacy") {
    const legacy = yield* McpConfigService.McpConfigEngine;
    yield* legacy
      .delete(source.id)
      .pipe(
        Effect.mapError(() =>
          mcpConfigError("T3 saved the server but could not remove the legacy entry."),
        ),
      );
  }
  return { name } satisfies AdoptMcpServerResult;
});
