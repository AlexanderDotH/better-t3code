import type { ProviderDriverKind, ProviderInteractionMode, ThreadId } from "@t3tools/contracts";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { blocksExternalMcp } from "../mcp/McpInvocationPolicy.ts";

export const VAULT_SCRIPT_READ_PATH = "/internal/vault/read";

export interface BetterT3CredentialRequest {
  readonly interactionMode?: ProviderInteractionMode;
  readonly provider?: ProviderDriverKind;
  readonly workspaceContextThreadId?: ThreadId;
  readonly messageReply?: McpInvocationContext.McpMessageReplyContext;
  readonly deepPlan?: McpInvocationContext.McpDeepPlanContext;
  readonly workspaceOnly?: boolean;
  /** False withholds project-agent coordination. Defaults to granted. */
  readonly coordinationEnabled?: boolean;
  readonly projectMemoryEnabled?: boolean;
  readonly previewEnabled?: boolean;
  readonly workspaceWriteEnabled?: boolean;
}

export type CredentialPurpose = "mcp" | "vault-script";

/** Turn-derived grants; an omitted field keeps what the credential was issued with. */
export interface DeepPlanAccess {
  readonly interactionMode?: ProviderInteractionMode;
  readonly workspaceWriteEnabled?: boolean;
  readonly projectMemoryEnabled?: boolean;
  readonly planModeEntry?: McpInvocationContext.McpThreadCaller["planModeEntry"];
}

interface CredentialRecord {
  readonly tokenHash: string;
  readonly ownerTokenHash?: string;
  readonly scope: McpInvocationContext.McpThreadInvocationScope;
}

/** Widens upstream's scope by what this thread's turn may do beyond it. */
export const withBetterT3Access = (
  request: BetterT3CredentialRequest & {
    readonly browserToolsAvailable?: boolean;
    readonly capabilities?: ReadonlySet<McpInvocationContext.McpCapability>;
  },
  scope: McpInvocationContext.McpThreadInvocationScope,
): McpInvocationContext.McpThreadInvocationScope => {
  const browserToolsAvailable = request.previewEnabled ?? request.browserToolsAvailable ?? true;
  const deepPlan = request.messageReply === undefined ? request.deepPlan : undefined;
  return {
    ...scope,
    ownerThreadId: scope.thread.threadId,
    ...(request.workspaceOnly === true ? { workspaceOnly: true } : {}),
    projectMemoryEnabled: request.projectMemoryEnabled !== false,
    ...(request.workspaceContextThreadId === undefined
      ? {}
      : { workspaceContextThreadId: request.workspaceContextThreadId }),
    ...(request.messageReply === undefined ? {} : { messageReply: { ...request.messageReply } }),
    ...(deepPlan === undefined ? {} : { deepPlan }),
    thread: {
      ...scope.thread,
      ...(request.interactionMode === undefined
        ? {}
        : { interactionMode: request.interactionMode }),
    },
    capabilities: new Set<McpInvocationContext.McpCapability>([
      "workspace",
      ...(request.workspaceWriteEnabled === true && !request.workspaceOnly
        ? (["workspace-write"] as const)
        : []),
      ...(request.workspaceOnly === true || request.coordinationEnabled === false
        ? []
        : (["coordination"] as const)),
      ...(deepPlan === undefined ? [] : (["deep-plan"] as const)),
      ...[
        ...scope.capabilities,
        ...(request.capabilities === undefined && browserToolsAvailable
          ? (["preview"] as const)
          : []),
      ].filter(
        (capability) =>
          capability !== "vault-script" &&
          (capability !== "preview" || browserToolsAvailable) &&
          (capability !== "workspace-write" || !request.workspaceOnly),
      ),
    ]),
  };
};

/**
 * What a thread's credential carries beyond upstream's. A vault thread's shells get a second token:
 * agents can print it, so it unlocks only the vault read route, never MCP tools, and its record
 * sits beside its owner's so revoking the thread or session ends both.
 */
export const issueExtras = Effect.fnUntraced(function* <Record extends CredentialRecord>(
  owner: Record,
  input: {
    readonly endpoint: string;
    readonly random: SecureRandom.SecureRandom["Service"];
    readonly hashToken: (token: string) => Effect.Effect<string>;
  },
) {
  const { deepPlan } = owner.scope;
  const config = deepPlan === undefined ? {} : { deepPlan };
  if (!owner.scope.capabilities.has("vault") || owner.scope.workspaceOnly)
    return { records: [], config };
  const token = yield* input.random.randomBytes(32).pipe(
    Effect.map((bytes) => Buffer.from(bytes).toString("base64url")),
    Effect.orDie,
  );
  const tokenHash = yield* input.hashToken(token);
  const capabilities: ReadonlySet<McpInvocationContext.McpCapability> = new Set(["vault-script"]);
  return {
    records: [
      {
        ...owner,
        tokenHash,
        ownerTokenHash: owner.tokenHash,
        scope: { ...owner.scope, capabilities },
      },
    ],
    config: {
      ...config,
      agentEnvironment: {
        T3_VAULT_URL: new URL(VAULT_SCRIPT_READ_PATH, input.endpoint).href,
        T3_VAULT_TOKEN: token,
      },
    },
  };
});

/** Whether a token may be used for `purpose`; a script token also needs an owner that still could. */
export const servesPurpose = <Record extends CredentialRecord>(
  records: ReadonlyMap<string, Record>,
  tokenHash: string,
  purpose: CredentialPurpose,
  isAlive: (owner: Record) => boolean,
) => {
  const record = records.get(tokenHash);
  if (record?.scope.capabilities.has("vault-script") !== (purpose === "vault-script")) return false;
  if (record.ownerTokenHash === undefined) return true;
  const owner = records.get(record.ownerTokenHash);
  return owner !== undefined && isAlive(owner) && !blocksExternalMcp(owner.scope);
};

export const withDeepPlanBinding = <Record extends CredentialRecord>(
  records: ReadonlyMap<string, Record>,
  threadId: ThreadId,
  binding: McpInvocationContext.McpDeepPlanContext | undefined,
  access: DeepPlanAccess | undefined,
): ReadonlyMap<string, Record> => {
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
          ...(access?.planModeEntry === undefined ? {} : { planModeEntry: access.planModeEntry }),
        },
        capabilities,
        ...(binding === undefined ? {} : { deepPlan: binding }),
        ...(access?.projectMemoryEnabled === undefined
          ? {}
          : { projectMemoryEnabled: access.projectMemoryEnabled }),
      },
    });
  }
  return next;
};
