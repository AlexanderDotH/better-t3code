import * as Invocation from "./McpInvocationContext.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DeepPlanRunId,
  RunId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";

const environmentId = EnvironmentId.make("environment-1");
const makeFakeHttpServer = (hostname: string, port = 43123) =>
  HttpServer.HttpServer.of({
    address: NetAddress.inetAddressFromIpStringUnsafe(hostname, port),
    serve: (() => Effect.void) as HttpServer.HttpServer["Service"]["serve"],
  });
const fakeHttpServer = makeFakeHttpServer("127.0.0.1");
const fakeEnvironment = ServerEnvironment.ServerEnvironment.of({
  getEnvironmentId: Effect.succeed(environmentId),
  getDescriptor: Effect.die("unused"),
});

const makeRegistry = (now: () => number, httpServer = fakeHttpServer) =>
  McpSessionRegistry.__testing
    .make({
      now,
      livenessWindowMs: 100,
    })
    .pipe(
      Effect.provideService(HttpServer.HttpServer, httpServer),
      Effect.provideService(ServerEnvironment.ServerEnvironment, fakeEnvironment),
      Effect.provide(NodeServices.layer),
    );

it.effect("stores only a token hash, resolves the bearer token, and revokes by thread", () =>
  Effect.gen(function* () {
    let timestamp = 1_000;
    const registry = yield* makeRegistry(() => timestamp);
    const threadId = ThreadId.make("thread-1");
    const issued = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["preview"]),
    });
    expect(issued.config.endpoint).toBe("http://127.0.0.1:43123/mcp");
    const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");
    expect(token.length).toBeGreaterThan(20);

    const resolved = yield* registry.resolve(token);
    expect(resolved?.thread.threadId).toBe(threadId);
    expect(resolved?.capabilities).toEqual(
      new Set([
        "preview",
        "orchestration",
        "worktree",
        "pull-requests",
        "workspace",
        "coordination",
      ]),
    );

    yield* registry.revokeThread(threadId);
    expect(yield* registry.resolve(token)).toBeUndefined();

    timestamp += 2_000;
  }),
);

it.effect("always grants pull-requests and gates browser and device access independently", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry(() => 1_000);
    const withPreview = yield* registry.issue({
      threadId: ThreadId.make("thread-preview"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["preview"]),
    });
    const withoutPreview = yield* registry.issue({
      threadId: ThreadId.make("thread-no-preview"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(),
    });
    const withDevice = yield* registry.issue({
      threadId: ThreadId.make("thread-device"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["device"]),
    });
    const capabilitiesOf = (issued: typeof withPreview) =>
      registry
        .resolve(issued.config.authorizationHeader.replace(/^Bearer\s+/, ""))
        .pipe(Effect.map((scope) => [...(scope?.capabilities ?? [])].sort()));

    expect(yield* capabilitiesOf(withPreview)).toEqual([
      "coordination",
      "orchestration",
      "preview",
      "pull-requests",
      "workspace",
      "worktree",
    ]);
    expect(yield* capabilitiesOf(withoutPreview)).toEqual([
      "coordination",
      "orchestration",
      "pull-requests",
      "workspace",
      "worktree",
    ]);
    expect(yield* capabilitiesOf(withDevice)).toEqual([
      "coordination",
      "device",
      "orchestration",
      "pull-requests",
      "workspace",
      "worktree",
    ]);
  }),
);

it.effect("gives vault threads a script token that only reaches the vault read route", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry(() => 1_000);
    const withoutVault = yield* registry.issue({
      threadId: ThreadId.make("thread-no-vault"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(),
    });
    expect(withoutVault.config.agentEnvironment).toBeUndefined();

    const threadId = ThreadId.make("thread-vault");
    const issued = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["vault"]),
    });
    expect(issued.config.agentEnvironment?.T3_VAULT_URL).toBe(
      "http://127.0.0.1:43123/internal/vault/read",
    );
    const scriptToken = issued.config.agentEnvironment?.T3_VAULT_TOKEN ?? "";
    const script = yield* registry.resolve(scriptToken);
    expect(script?.thread).toEqual({
      threadId,
      providerSessionId: issued.config.providerSessionId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      subagent: false,
    });
    expect(script?.capabilities).toEqual(new Set(["vault-script"]));

    yield* registry.bindDeepPlan(threadId, undefined, { workspaceWriteEnabled: true });
    expect((yield* registry.resolve(scriptToken))?.capabilities).toEqual(new Set(["vault-script"]));

    yield* registry.revokeProviderSession(issued.config.providerSessionId);
    expect(yield* registry.resolve(scriptToken)).toBeUndefined();
  }),
);

// regression: #3114 use bound host for MCP endpoint
it.effect("builds MCP endpoints from the bound server host", () =>
  Effect.gen(function* () {
    const cases = [
      ["100.64.0.40", "http://100.64.0.40:43123/mcp"],
      ["0.0.0.0", "http://127.0.0.1:43123/mcp"],
      ["::", "http://127.0.0.1:43123/mcp"],
      ["::1", "http://[::1]:43123/mcp"],
      ["127.0.0.1", "http://127.0.0.1:43123/mcp"],
    ] as const;

    for (const [hostname, expectedEndpoint] of cases) {
      const registry = yield* makeRegistry(() => 1_000, makeFakeHttpServer(hostname));
      const issued = yield* registry.issue({
        threadId: ThreadId.make(`thread-${hostname}`),
        providerInstanceId: ProviderInstanceId.make("codex"),
        capabilities: new Set(["preview"]),
      });
      expect(issued.config.endpoint).toBe(expectedEndpoint);
    }
  }),
);

it.effect("expires credentials once their session stops showing signs of life", () =>
  Effect.gen(function* () {
    let timestamp = 1_000;
    const registry = yield* makeRegistry(() => timestamp);
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-2"),
      providerInstanceId: ProviderInstanceId.make("claude"),
      capabilities: new Set(["preview"]),
    });
    const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");
    timestamp += 101;
    expect(yield* registry.resolve(token)).toBeUndefined();
  }),
);

it.effect("does not keep credentials of other threads alive", () =>
  Effect.gen(function* () {
    let timestamp = 1_000;
    const registry = yield* makeRegistry(() => timestamp);
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-4"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["preview"]),
    });
    const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");

    timestamp += 99;
    yield* registry.touch(ThreadId.make("thread-unrelated"));
    timestamp += 2;

    expect(yield* registry.resolve(token)).toBeUndefined();
  }),
);

it.effect("only a trusted touch restores an expired token with its original scope", () =>
  Effect.gen(function* () {
    let timestamp = 1_000;
    const registry = yield* makeRegistry(() => timestamp);
    const threadId = ThreadId.make("thread-idle");
    const issued = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("claude"),
      capabilities: new Set(["preview"]),
    });
    const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");
    const scope = yield* registry.resolve(token);
    expect(scope).toBeDefined();

    timestamp += 101;
    expect(yield* registry.resolve(token)).toBeUndefined();
    const otherThreadId = ThreadId.make("thread-active");
    const other = yield* registry.issue({
      threadId: otherThreadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      capabilities: new Set(["device"]),
    });
    yield* registry.touch(otherThreadId);
    expect(
      (yield* registry.resolve(other.config.authorizationHeader.replace(/^Bearer\s+/, "")))?.thread
        .threadId,
    ).toBe(otherThreadId);
    expect(yield* registry.resolve("unknown-token")).toBeUndefined();
    expect(yield* registry.resolve(token)).toBeUndefined();

    yield* registry.touch(threadId);
    expect(yield* registry.resolve(token)).toEqual(scope);
    timestamp += 101;
    expect(yield* registry.resolve(token)).toBeUndefined();
  }),
);

it.effect.each(["provider-session", "thread", "all"] as const)(
  "never restores an expired token after %s revocation",
  (revocation) =>
    Effect.gen(function* () {
      let timestamp = 1_000;
      const registry = yield* makeRegistry(() => timestamp);
      const threadId = ThreadId.make("thread-revoked");
      const issued = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
        capabilities: new Set(["preview"]),
      });
      const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");

      timestamp += 101;
      yield* {
        "provider-session": registry.revokeProviderSession(issued.config.providerSessionId),
        thread: registry.revokeThread(threadId),
        all: registry.revokeAll,
      }[revocation];
      yield* registry.touch(threadId);
      expect(yield* registry.resolve(token)).toBeUndefined();
    }),
);

it.effect("keeps reviewer grants scoped to their thread and denies workspace writes", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry(() => 1_000);
    const workerThreadId = ThreadId.make("plan-reviewer");
    const runThreadId = ThreadId.make("plan-owner");
    const binding = {
      runId: DeepPlanRunId.make("plan-run"),
      runThreadId,
      approvedPlanVersion: 1,
      phase: "review" as const,
      readOnly: true as const,
      turnId: RunId.make("review-turn"),
      review: { target: { kind: "final" as const }, round: 1 },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "synthetic-model" },
    };
    const issued = yield* registry.issue({
      threadId: workerThreadId,
      providerInstanceId: binding.modelSelection.instanceId,
      workspaceContextThreadId: workerThreadId,
      deepPlan: binding,
      workspaceWriteEnabled: true,
      projectMemoryEnabled: false,
    });
    const token = issued.config.authorizationHeader.replace(/^Bearer\s+/, "");
    const scope = yield* registry.resolve(token);
    expect(scope).toMatchObject({
      ownerThreadId: workerThreadId,
      workspaceContextThreadId: workerThreadId,
      thread: { threadId: workerThreadId },
      deepPlan: binding,
      projectMemoryEnabled: false,
    });
    const read = yield* Invocation.requireWorkspaceMcpCapability().pipe(
      Effect.provideService(Invocation.McpInvocationContext, scope!),
    );
    expect(read.threadId).toBe(workerThreadId);
    const denied = yield* Invocation.requireWorkspaceWriteMcpCapability().pipe(
      Effect.provideService(Invocation.McpInvocationContext, scope!),
      Effect.flip,
    );
    expect(denied.reason).toBe("credential_not_authorized");
    yield* registry.revokeThread(runThreadId);
    expect(yield* registry.resolve(token)).toBeDefined();
    yield* registry.bindDeepPlan(workerThreadId, undefined, {
      interactionMode: "chat",
      workspaceWriteEnabled: false,
    });
    expect((yield* registry.resolve(token))?.thread.interactionMode).toBe("chat");
    expect((yield* registry.resolve(token))?.capabilities.has("workspace-write")).toBe(false);
    expect((yield* registry.resolve(token))?.capabilities.has("deep-plan")).toBe(false);
    yield* registry.revokeThread(workerThreadId);
    expect(yield* registry.resolve(token)).toBeUndefined();
  }),
);
