import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { McpRuntimeRegistry } from "../../mcp/McpRuntimeRegistry.ts";

type ProviderHostMcpRuntime = NonNullable<ProviderHost.ProviderHost["Service"]["mcpRuntime"]>;
const liveMcpRuntimeRegistry = Effect.gen(function* () {
  const registry = yield* Effect.serviceOption(McpRuntimeRegistry);
  if (Option.isNone(registry))
    return yield* Effect.die(
      new Error("ProviderHost MCP runtime calls require the active server registry."),
    );
  return registry.value;
});

export const providerMcpRuntime: ProviderHostMcpRuntime = {
  registerAdapter: Effect.fn("ProviderHost.mcpRuntime.registerAdapter")(function* (
    ...parameters: Parameters<ProviderHostMcpRuntime["registerAdapter"]>
  ) {
    const registry = yield* liveMcpRuntimeRegistry;
    yield* registry.registerAdapter(...parameters);
  }),
  registerSession: Effect.fn("ProviderHost.mcpRuntime.registerSession")(function* (
    session: Parameters<ProviderHostMcpRuntime["registerSession"]>[0],
  ) {
    const registry = yield* liveMcpRuntimeRegistry;
    yield* registry.registerSession(session);
  }),
  endSession: Effect.fn("ProviderHost.mcpRuntime.endSession")(function* (
    target: Parameters<ProviderHostMcpRuntime["endSession"]>[0],
  ) {
    const registry = yield* liveMcpRuntimeRegistry;
    yield* registry.endSession(target);
  }),
};

export const betterT3ProviderHost = { mcpRuntime: providerMcpRuntime };
