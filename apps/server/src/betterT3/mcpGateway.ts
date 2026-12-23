import type { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http";

import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import { blocksExternalMcp } from "../mcp/McpInvocationPolicy.ts";
import type { McpSessionRegistry } from "../mcp/McpSessionRegistry.ts";

/** The thread as one of its sessions sees it: the session may run on a provider the thread has left. */
export const onProvider = <Thread extends object>(
  thread: Thread | null,
  providerInstanceId: ProviderInstanceId,
) => (thread === null ? null : { ...thread, providerInstanceId });

/** The thread for the session behind a request, or null while that session gets none of the user's servers. */
export const requestThread = Effect.fnUntraced(function* <Thread extends object, E, R>(
  registry: McpSessionRegistry["Service"],
  readThread: Effect.Effect<Thread | null, E, R>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const scope = yield* registry.resolve(parseBearerToken(request) ?? "");
  if (scope === undefined || blocksExternalMcp(scope)) return null;
  return onProvider(yield* readThread, scope.thread.providerInstanceId);
});
