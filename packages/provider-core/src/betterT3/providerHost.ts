import type {
  McpServerDefinition,
  ProjectId,
  ProviderInstanceId,
  ProviderSession,
  ThreadId,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { ProviderMcpConfigurationError } from "../server/errors.ts";
import type { ProviderAdapterShape, ProviderMcpRuntimeTarget } from "../server/mcpRuntime.ts";

export interface BetterT3ProviderHost {
  readonly mcpRuntime?: {
    readonly registerAdapter: (
      instanceId: ProviderInstanceId,
      adapter: ProviderAdapterShape<Error>,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly registerSession: (session: ProviderSession) => Effect.Effect<void>;
    readonly endSession: (target: ProviderMcpRuntimeTarget) => Effect.Effect<void>;
  };
  readonly resolveMcpServers?: (input: {
    readonly cwd: string;
    readonly providerInstanceId: ProviderInstanceId;
    readonly threadId?: ThreadId;
    readonly projectId?: ProjectId;
    readonly projectCwd?: string;
  }) => Effect.Effect<ReadonlyArray<McpServerDefinition>, ProviderMcpConfigurationError>;
}
