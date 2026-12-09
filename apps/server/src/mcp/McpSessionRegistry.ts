import { ProviderInstanceId, type ProviderInteractionMode, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SynchronizedRef from "effect/SynchronizedRef";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { blocksExternalMcp } from "./McpInvocationPolicy.ts";
import * as McpProviderSession from "@t3tools/provider-core/server/mcpSession";
import { routineSpan } from "@t3tools/shared/observability";

export interface McpCredentialRequest {
  readonly interactionMode?: ProviderInteractionMode;
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly provider?: import("@t3tools/contracts").ProviderDriverKind;
  readonly workspaceContextThreadId?: ThreadId;
  readonly messageReply?: McpInvocationContext.McpMessageReplyContext;
  readonly deepPlan?: McpInvocationContext.McpDeepPlanContext;
  readonly workspaceOnly?: boolean;
  /** False withholds project-agent coordination. Defaults to granted. */
  readonly coordinationEnabled?: boolean;
  readonly projectMemoryEnabled?: boolean;
  readonly previewEnabled?: boolean;
  readonly workspaceWriteEnabled?: boolean;
  /** False omits the preview capability wherever the token is honored. Defaults to full access. */
  readonly browserToolsAvailable?: boolean;
  readonly capabilities?: ReadonlySet<McpInvocationContext.McpCapability>;
  readonly subagent?: boolean;
}

export interface McpIssuedCredential {
  readonly config: McpProviderSession.McpProviderSessionConfig;
}

export interface McpSessionRegistryShape {
  readonly issue: (request: McpCredentialRequest) => Effect.Effect<McpIssuedCredential>;
  readonly resolve: (
    rawToken: string,
    purpose?: "mcp" | "vault-script",
  ) => Effect.Effect<McpInvocationContext.McpThreadInvocationScope | undefined>;
  readonly touch: (threadId: ThreadId) => Effect.Effect<void>;
  readonly bindDeepPlan: (
    threadId: ThreadId,
    binding: McpInvocationContext.McpDeepPlanContext | undefined,
    /** Turn-derived grants; an omitted field keeps what the credential was issued with. */
    access?: {
      readonly interactionMode?: ProviderInteractionMode;
      readonly workspaceWriteEnabled?: boolean;
      readonly projectMemoryEnabled?: boolean;
      readonly planModeEntry?: McpInvocationContext.McpThreadCaller["planModeEntry"];
    },
  ) => Effect.Effect<void>;
  readonly revokeProviderSession: (providerSessionId: string) => Effect.Effect<void>;
  readonly revokeThread: (threadId: ThreadId) => Effect.Effect<void>;
  readonly revokeAll: Effect.Effect<void>;
}

export class McpSessionRegistry extends Context.Service<
  McpSessionRegistry,
  McpSessionRegistryShape
>()("t3/mcp/McpSessionRegistry") {}

interface AliveMark {
  readonly wallMs: number;
  readonly monotonicMs: number;
}

interface CredentialRecord {
  readonly tokenHash: string;
  readonly ownerTokenHash?: string;
  readonly scope: McpInvocationContext.McpThreadInvocationScope;
  readonly lastAlive: AliveMark;
  /** Set when a request finds the token idle; only `touch` clears it, whatever the clocks do. */
  readonly expired: boolean;
}

interface RegistryState {
  readonly records: ReadonlyMap<string, CredentialRecord>;
}

export interface McpSessionRegistryOptions {
  readonly livenessWindowMs?: number;
  /** Drives both the wall and monotonic readings. */
  readonly now?: () => number;
}

/**
 * `/mcp` is outside environment auth, so idle tokens stop authenticating.
 * Keep expired records until explicit revocation: a trusted provider turn can
 * refresh the token its subprocess still holds; MCP requests cannot.
 */
const DEFAULT_LIVENESS_WINDOW_MS = 24 * 60 * 60 * 1_000;

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const tokenFromBytes = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

// The larger elapsed reading wins: stepping the wall clock back cannot extend a token,
// and wall time that passes while the host sleeps still counts.
const idleMs = (since: AliveMark, now: AliveMark): number =>
  Math.max(now.wallMs - since.wallMs, now.monotonicMs - since.monotonicMs);

const getHttpMcpEndpointHost = (address: NetAddress.IpAddress): string =>
  NetAddress.isUnspecified(address)
    ? "127.0.0.1"
    : NetAddress.formatUrlHostString(NetAddress.formatIp(address));

const makeWithOptions = Effect.fn("McpSessionRegistry.make")(function* (
  options: McpSessionRegistryOptions = {},
) {
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const environmentId = yield* environment.getEnvironmentId;
  const httpServer = yield* HttpServer.HttpServer;
  const state = yield* SynchronizedRef.make<RegistryState>({ records: new Map() });
  const { now } = options;
  const currentAliveMark: Effect.Effect<AliveMark> = now
    ? Effect.sync(() => {
        const timestamp = now();
        return { wallMs: timestamp, monotonicMs: timestamp };
      })
    : Effect.all({
        wallMs: Clock.currentTimeMillis,
        monotonicMs: Clock.monotonicTimeNanos.pipe(
          Effect.map((nanos) => Number(nanos / 1_000_000n)),
        ),
      });
  const livenessWindowMs = options.livenessWindowMs ?? DEFAULT_LIVENESS_WINDOW_MS;
  const origin = NetAddress.isInetAddress(httpServer.address)
    ? `http://${getHttpMcpEndpointHost(httpServer.address.address)}:${httpServer.address.port}`
    : "http://127.0.0.1";
  const endpoint = `${origin}/mcp`;
  const vaultReadUrl = `${origin}/internal/vault/read`;

  const mintToken = random.randomBytes(32).pipe(Effect.map(tokenFromBytes), Effect.orDie);
  const hashToken = (token: string) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(token))
      .pipe(Effect.map(bytesToHex), Effect.orDie);

  const issue: McpSessionRegistryShape["issue"] = Effect.fn("McpSessionRegistry.issue")(
    function* (request) {
      const issuedAlive = yield* currentAliveMark;
      const providerSessionId = yield* random.uuidV4();
      const rawToken = yield* mintToken;
      const tokenHash = yield* hashToken(rawToken);
      const browserToolsAvailable = request.previewEnabled ?? request.browserToolsAvailable ?? true;
      const scope: McpInvocationContext.McpThreadInvocationScope = {
        environmentId,
        ownerThreadId: request.threadId,
        ...(request.workspaceOnly === true ? { workspaceOnly: true } : {}),
        projectMemoryEnabled: request.projectMemoryEnabled !== false,
        ...(request.workspaceContextThreadId === undefined
          ? {}
          : { workspaceContextThreadId: request.workspaceContextThreadId }),
        ...(request.messageReply === undefined
          ? {}
          : { messageReply: { ...request.messageReply } }),
        ...(request.deepPlan === undefined || request.messageReply !== undefined
          ? {}
          : { deepPlan: request.deepPlan }),
        requestNamespace: providerSessionId,
        thread: {
          threadId: ThreadId.make(request.threadId),
          providerSessionId,
          ...(request.interactionMode === undefined
            ? {}
            : { interactionMode: request.interactionMode }),
          providerInstanceId: ProviderInstanceId.make(request.providerInstanceId),
          subagent: request.subagent === true,
        },
        client: undefined,
        capabilities: new Set<McpInvocationContext.McpCapability>([
          "workspace",
          ...(request.workspaceWriteEnabled === true && !request.workspaceOnly
            ? (["workspace-write"] as const)
            : []),
          ...(request.workspaceOnly === true || request.coordinationEnabled === false
            ? []
            : (["coordination"] as const)),
          ...(request.deepPlan !== undefined && request.messageReply === undefined
            ? (["deep-plan"] as const)
            : []),
          "orchestration",
          "worktree",
          "pull-requests",
          "issues",
          ...[
            ...(request.capabilities ?? (browserToolsAvailable ? (["preview"] as const) : [])),
          ].filter(
            (capability) =>
              capability !== "vault-script" &&
              (capability !== "preview" || browserToolsAvailable) &&
              (capability !== "workspace-write" || !request.workspaceOnly),
          ),
        ]),
        issuedAt: issuedAlive.wallMs,
      };
      // Agent shells see this token, so it unlocks only the vault read route, never MCP tools.
      const scriptToken =
        scope.capabilities.has("vault") && !scope.workspaceOnly ? yield* mintToken : undefined;
      const scriptTokenHash = scriptToken === undefined ? undefined : yield* hashToken(scriptToken);
      yield* SynchronizedRef.update(state, ({ records }) => {
        const next = new Map(records);
        next.set(tokenHash, { tokenHash, scope, lastAlive: issuedAlive, expired: false });
        if (scriptTokenHash !== undefined) {
          next.set(scriptTokenHash, {
            tokenHash: scriptTokenHash,
            ownerTokenHash: tokenHash,
            scope: { ...scope, capabilities: new Set(["vault-script"]) },
            lastAlive: issuedAlive,
            expired: false,
          });
        }
        return { records: next };
      });
      return {
        config: {
          environmentId,
          threadId: scope.thread.threadId,
          providerSessionId,
          providerInstanceId: scope.thread.providerInstanceId,
          endpoint,
          authorizationHeader: `Bearer ${rawToken}`,
          browserToolsAvailable: scope.capabilities.has("preview"),
          capabilities: scope.capabilities,
          ...(scope.deepPlan === undefined ? {} : { deepPlan: scope.deepPlan }),
          ...(scriptToken === undefined
            ? {}
            : { agentEnvironment: { T3_VAULT_URL: vaultReadUrl, T3_VAULT_TOKEN: scriptToken } }),
        },
      };
    },
  );

  const resolve: McpSessionRegistryShape["resolve"] = Effect.fn("McpSessionRegistry.resolve", {
    attributes: routineSpan,
  })(function* (rawToken, purpose = "mcp") {
    if (rawToken.length === 0) return undefined;
    const tokenHash = yield* hashToken(rawToken);
    const alive = yield* currentAliveMark;
    return yield* SynchronizedRef.modify(state, ({ records }) => {
      const record = records.get(tokenHash);
      if (
        !record ||
        record.expired ||
        record.scope.capabilities.has("vault-script") !== (purpose === "vault-script")
      )
        return [undefined, { records }] as const;
      if (record.ownerTokenHash !== undefined) {
        const owner = records.get(record.ownerTokenHash);
        if (
          owner === undefined ||
          owner.expired ||
          idleMs(owner.lastAlive, alive) > livenessWindowMs ||
          blocksExternalMcp(owner.scope)
        )
          return [undefined, { records }] as const;
      }
      if (idleMs(record.lastAlive, alive) > livenessWindowMs) {
        const next = new Map(records);
        next.set(tokenHash, { ...record, expired: true });
        return [undefined, { records: next }] as const;
      }
      const next = new Map(records);
      next.set(tokenHash, { ...record, lastAlive: alive });
      return [record.scope, { records: next }] as const;
    });
  });

  const touch: McpSessionRegistryShape["touch"] = Effect.fn("McpSessionRegistry.touch")(
    function* (threadId) {
      const alive = yield* currentAliveMark;
      yield* SynchronizedRef.update(state, ({ records }) => {
        const next = new Map(records);
        for (const [tokenHash, record] of records) {
          if (record.scope.thread.threadId === threadId) {
            next.set(tokenHash, { ...record, lastAlive: alive, expired: false });
          }
        }
        return { records: next };
      });
    },
  );

  const revokeWhere = (predicate: (record: CredentialRecord) => boolean) =>
    SynchronizedRef.update(state, ({ records }) => ({
      records: new Map(Array.from(records).filter(([, record]) => !predicate(record))),
    }));

  return McpSessionRegistry.of({
    issue,
    resolve,
    touch,
    bindDeepPlan: Effect.fn("McpSessionRegistry.bindDeepPlan")(
      function* (threadId, binding, access) {
        yield* SynchronizedRef.update(state, ({ records }) => {
          const next = new Map(records);
          for (const [tokenHash, record] of records) {
            if (
              record.scope.thread.threadId !== threadId ||
              record.scope.messageReply !== undefined ||
              record.scope.capabilities.has("vault-script")
            )
              continue;
            const capabilities = new Set(record.scope.capabilities);
            const { deepPlan: _previous, ...scope } = record.scope;
            const { planModeEntry: _previousEntry, ...thread } = scope.thread;
            if (binding === undefined) capabilities.delete("deep-plan");
            else capabilities.add("deep-plan");
            if (access?.workspaceWriteEnabled === true && !scope.workspaceOnly)
              capabilities.add("workspace-write");
            else if (access?.workspaceWriteEnabled === false || scope.workspaceOnly)
              capabilities.delete("workspace-write");
            next.set(tokenHash, {
              ...record,
              scope: {
                ...scope,
                thread: {
                  ...thread,
                  ...(access?.interactionMode === undefined
                    ? {}
                    : { interactionMode: access.interactionMode }),
                  ...(access?.planModeEntry === undefined
                    ? {}
                    : { planModeEntry: access.planModeEntry }),
                },
                capabilities,
                ...(binding === undefined ? {} : { deepPlan: binding }),
                ...(access?.projectMemoryEnabled === undefined
                  ? {}
                  : { projectMemoryEnabled: access.projectMemoryEnabled }),
              },
            });
          }
          return { records: next };
        });
      },
    ),
    revokeProviderSession: Effect.fn("McpSessionRegistry.revokeProviderSession")(
      function* (providerSessionId) {
        yield* revokeWhere((record) => record.scope.thread.providerSessionId === providerSessionId);
      },
    ),
    revokeThread: Effect.fn("McpSessionRegistry.revokeThread")(function* (threadId) {
      yield* revokeWhere((record) => record.scope.thread.threadId === threadId);
    }),
    revokeAll: SynchronizedRef.set(state, { records: new Map() }),
  });
});

let activeMcpSessionRegistry: McpSessionRegistryShape | undefined;

const make = Effect.acquireRelease(
  makeWithOptions().pipe(
    Effect.tap((registry) =>
      Effect.sync(() => {
        activeMcpSessionRegistry = registry;
      }),
    ),
  ),
  (registry) =>
    Effect.sync(() => {
      if (activeMcpSessionRegistry === registry) {
        activeMcpSessionRegistry = undefined;
      }
    }),
);

export const layer = Layer.effect(McpSessionRegistry, make);

/** Refresh an active credential at provider-turn boundaries, including after idle expiry. */
export const touchActiveMcpThread = (threadId: ThreadId): Effect.Effect<void> =>
  activeMcpSessionRegistry ? activeMcpSessionRegistry.touch(threadId) : Effect.void;

/** Exposed for tests. */

export const __testing = {
  make: makeWithOptions,
};
