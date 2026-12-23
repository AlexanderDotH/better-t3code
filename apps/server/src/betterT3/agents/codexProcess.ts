import { ProviderDriverKind, type ProviderInstanceId, type ThreadId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import type { ChildProcessSpawner } from "effect/process";

import {
  codexResourceGovernorHookLaunchConfiguration,
  RESOURCE_PROTECTION_CONFIGURATION_ENV,
  RESOURCE_PROTECTION_URL_ENV,
} from "../../resourceProtection/CodexResourceGovernorHook.ts";
import * as ResourceProtection from "../../resourceProtection/SubagentResourceGovernor.ts";

const CODEX = ProviderDriverKind.make("codex");

/** Puts an app-server under resource protection: its hook asks T3 before it starts more work. */
export const makeBetterT3CodexProcess = Effect.fn("makeBetterT3CodexProcess")(function* () {
  const governor = Option.getOrUndefined(
    yield* Effect.serviceOption(ResourceProtection.SubagentResourceGovernor),
  );
  const mcpSessions = Option.getOrUndefined(
    yield* Effect.serviceOption(McpProviderSessions.McpProviderSessions),
  );
  const platform = yield* HostProcess.Platform;

  return Effect.fnUntraced(function* (input: {
    readonly instanceId: ProviderInstanceId;
    readonly threadId: ThreadId;
    readonly settings: object;
  }) {
    const mcpSession = mcpSessions ? yield* mcpSessions.read(input.threadId) : undefined;
    const hook = codexResourceGovernorHookLaunchConfiguration({
      resourceProtection: governor !== undefined && mcpSession !== undefined,
    });
    return {
      environment:
        governor && mcpSession
          ? {
              [RESOURCE_PROTECTION_URL_ENV]: new URL(
                "/internal/resource-protection/codex-admit",
                mcpSession.endpoint,
              ).toString(),
              [RESOURCE_PROTECTION_CONFIGURATION_ENV]: ResourceProtection.resourceConfigurationKey([
                CODEX,
                input.instanceId,
                input.settings,
              ]),
              T3_MCP_BEARER_TOKEN: mcpSession.authorizationHeader.replace(/^Bearer\s+/, ""),
            }
          : {},
      args: (args: ReadonlyArray<string>) => [
        ...(hook?.globalArgs ?? []),
        ...args,
        ...(hook?.appServerArgs ?? []),
      ],
      register: Effect.fnUntraced(function* (
        handle: Pick<ChildProcessSpawner.ChildProcessHandle, "pid" | "exitCode">,
      ) {
        if (!governor) return;
        const pid = Number(handle.pid);
        const startTimeMs = ResourceProtection.providerProcessStartTimeMs(pid, platform);
        const identity = { pid, ...(startTimeMs === undefined ? {} : { startTimeMs }) };
        yield* governor.registerProviderProcess({
          threadId: input.threadId,
          provider: CODEX,
          providerInstanceId: input.instanceId,
          ...identity,
        });
        const unregister = governor.unregisterProviderProcess(identity);
        yield* Effect.addFinalizer(() => unregister);
        yield* handle.exitCode.pipe(
          Effect.andThen(unregister),
          Effect.ignore,
          Effect.forkIn(yield* Scope.Scope),
        );
      }),
    };
  });
});
