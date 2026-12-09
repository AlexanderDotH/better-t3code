import { managedMcpProviderKey } from "@t3tools/provider-core/server/mcpConfiguration";
import { LegacyMcpServerName, McpServerId, type McpServerDefinition } from "@t3tools/contracts";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";

export type ProviderMcpInventoryServer = Pick<McpServerDefinition, "id" | "name" | "transport"> & {
  readonly providerKey?: string;
};

// Diagnostics keep transport metadata, never the materialized connection settings.
export function providerMcpInventory(session: McpProviderSessionConfig | undefined) {
  return [
    ...(session?.tools?.legacyServers ?? []).map(
      ({ id, name, transport }): ProviderMcpInventoryServer => ({
        id,
        name,
        transport,
        providerKey: managedMcpProviderKey(id),
      }),
    ),
    ...(session?.tools?.servers ?? []).map(({ name, transport }): ProviderMcpInventoryServer => ({
      id: McpServerId.make(name),
      name: LegacyMcpServerName.make(name),
      providerKey: name,
      transport: transport.type,
    })),
  ];
}
