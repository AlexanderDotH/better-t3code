import type { Options as ClaudeQueryOptions, Query } from "@anthropic-ai/claude-agent-sdk";
import {
  type OrchestrationV2ProviderSession,
  type ProviderInstanceId,
  RuntimeSessionId,
} from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type { McpProviderSessionConfig } from "@t3tools/provider-core/server/mcpSession";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { McpRuntimeRegistry } from "../../mcp/McpRuntimeRegistry.ts";
import {
  type ClaudeLiveMcpQuery,
  makeClaudeMcpRuntimeV2,
} from "../../provider/ClaudeMcpRuntimeV2.ts";
import { providerMcpInventory } from "../../provider/ProviderMcpInventory.ts";
import type { BetterT3TurnInput } from "./adapterTypes.ts";

type ClaudeMcpServers = NonNullable<ClaudeQueryOptions["mcpServers"]>;

/** Lets a running query take other servers without a restart. */
export const betterT3ClaudeMcpControls = <Failure>(
  query: Pick<Query, "setMcpServers">,
  failed: (cause: unknown, method: string) => Failure,
) => ({
  setMcpServers: (servers: ClaudeMcpServers) =>
    Effect.tryPromise({
      try: () => query.setMcpServers(servers),
      catch: (cause) => failed(cause, "setMcpServers"),
    }).pipe(Effect.as("applied" as const)),
});

const isReadOnlySandbox = Schema.is(Schema.Struct({ type: Schema.Literal("readOnly") }));

/** Reports the MCP servers of running queries to Settings and applies changes to them. */
export const makeBetterT3ClaudeLiveMcp = Effect.fn("makeBetterT3ClaudeLiveMcp")(function* (
  instanceId: ProviderInstanceId,
  mcpOverrides: (input: {
    readonly mcpSession: McpProviderSessionConfig | undefined;
    readonly readOnlySandbox: boolean;
  }) => { readonly mcpServers?: ClaudeQueryOptions["mcpServers"] },
) {
  const adapterScope = yield* Effect.scope;
  const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
  const host = Option.getOrUndefined(yield* Effect.serviceOption(ProviderHost.ProviderHost));
  const registration =
    host?.mcpRuntime ?? Option.getOrUndefined(yield* Effect.serviceOption(McpRuntimeRegistry));
  const liveMcp = makeClaudeMcpRuntimeV2(instanceId, registration);
  let adapterRegistered = false;

  return {
    /** Ends with the session's scope. The first session registers the instance. */
    openSession: Effect.fn("BetterT3ClaudeLiveMcp.openSession")(function* () {
      if (registration && !adapterRegistered) {
        yield* registration
          .registerAdapter(instanceId, {
            capabilities: { mcp: "sessionConfig" },
            mcpRuntime: liveMcp.adapter,
          })
          .pipe(Effect.provideService(Scope.Scope, adapterScope));
        adapterRegistered = true;
      }
      const owner = Symbol();
      yield* Effect.addFinalizer(() => liveMcp.release(owner));

      return {
        releaseQuery: liveMcp.releaseQuery,
        bind: Effect.fn("BetterT3ClaudeLiveMcp.bind")(function* (input: {
          readonly session: Pick<OrchestrationV2ProviderSession, "id" | "createdAt">;
          readonly turnInput: BetterT3TurnInput;
          readonly mcpSession: McpProviderSessionConfig | undefined;
          readonly query: ClaudeLiveMcpQuery;
          readonly activeTurn: Effect.Effect<unknown>;
          readonly runsBackgroundWork: Effect.Effect<boolean>;
        }) {
          const { session, turnInput, mcpSession, query } = input;
          if (!query.mcpServerStatus) return;
          const { runtimePolicy, threadId } = turnInput;
          yield* liveMcp.bind({
            owner,
            target: {
              providerInstanceId: instanceId,
              threadId,
              runtimeSessionId: RuntimeSessionId.make(session.id),
            },
            query,
            cwd: runtimePolicy.cwd ?? (yield* HostProcess.WorkingDirectory),
            model: turnInput.modelSelection.model,
            runtimePolicy,
            configuredServers: providerMcpInventory(mcpSession),
            builtInExpected: mcpSession !== undefined,
            isRunning: Effect.flatMap(input.activeTurn, (turn) =>
              turn === null ? input.runsBackgroundWork : Effect.succeed(true),
            ),
            resolveServers: Effect.map(mcpSessions.read(threadId), (current) => ({
              definitions: providerMcpInventory(current),
              servers:
                mcpOverrides({
                  mcpSession: current,
                  readOnlySandbox: isReadOnlySandbox(runtimePolicy.sandboxPolicy),
                }).mcpServers ?? {},
            })),
            createdAt: session.createdAt,
          });
        }),
      };
    }),
  };
});
