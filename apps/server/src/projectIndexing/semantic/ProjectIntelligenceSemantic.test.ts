// @effect-diagnostics nodeBuiltinImport:off -- Tests use real disposable, isolated storage without invoking providers.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DEFAULT_PROJECT_INDEX_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProjectIntelligenceGraph,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as Settings from "../../serverSettings.ts";
import { sourceHash } from "../extraction/source.ts";
import { openKnowledgeKvStore } from "../persistence/KnowledgeStoreKv.ts";
import {
  ProjectIndexingBridge,
  type ProjectIndexGenerationInput,
} from "../runtime/ProjectIndexingBridge.ts";
import * as Semantic from "./ProjectIntelligenceSemantic.ts";
import {
  localVector,
  similarity,
  requestEmbedding,
  semanticDispatchTarget,
} from "./ProjectSemanticModels.ts";
import { ProjectSemanticStore } from "./ProjectSemanticStore.ts";

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project");
const selection = { instanceId, model: "test-luna" };
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  status: "ready",
  enabled: true,
  installed: true,
  version: null,
  auth: { status: "authenticated", type: "chatgpt" },
  checkedAt: "2026-10-10T00:00:00Z",
  fetchWorkers: { commandExecutionPolicy: "deny", maxRecommendedWorkers: 2 },
  models: [
    {
      name: "Luna",
      slug: selection.model,
      isCustom: false,
      capabilities: { contextWindow: { defaultTokens: 64000, maxTokens: 64000 } },
    },
  ],
  slashCommands: [],
  skills: [],
};
const preferences = {
  ...DEFAULT_PROJECT_INDEX_SETTINGS,
  enabled: true,
  enhanced: true,
  monthlyUsd: 0,
  monthlyTokens: 50000,
  rerankingModel: selection,
  excludedPaths: ["private"],
};
const rates = { input: 5, output: 12, metered: true };
const directory = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-intelligence-"));
const remove = (root: string) => NodeFS.rmSync(root, { recursive: true, force: true });

it("reserves shared monthly limits across concurrent writers and restarts, including an unanswered call", () => {
  const root = directory();
  const first = new ProjectSemanticStore(root);
  const other = new ProjectSemanticStore(root);
  const month = "2026-10";
  const caps = { ...preferences, monthlyTokens: 1000, monthlyUsd: 0.005 };
  const estimate = { inputTokens: 500, outputTokens: 150 };
  try {
    const settle = first.reserve("one", month, caps, rates, estimate);
    expect(settle).not.toBeNull();
    expect(
      other.reserve("one", month, caps, rates, { inputTokens: 145, outputTokens: 0 }),
    ).toBeNull();
    settle!({ inputTokens: 30, outputTokens: 40 });
    settle!({ inputTokens: 0, outputTokens: 0 });
    expect(other.diagnostics("one", month, "alpha").usedTokens).toBe(70);
    expect(other.diagnostics("one", month, "beta").usedUsd).toBeCloseTo(0.00063, 6);
    expect(
      first.reserve("one", month, caps, rates, { inputTokens: 900, outputTokens: 0 }),
    ).toBeNull();
    const unreported = other.reserve("one", month, caps, rates, estimate);
    expect(unreported).not.toBeNull();
    unreported!({ inputTokens: 0, outputTokens: 0 });
    expect(other.reserve("two", month, caps, rates, estimate)).not.toBeNull();
  } finally {
    first.close();
    other.close();
  }
  const reopened = new ProjectSemanticStore(root);
  try {
    expect(reopened.diagnostics("one", month, "alpha").usedTokens).toBe(720);
    expect(
      reopened.reserve("one", month, caps, { input: 0, output: 0, metered: false }, estimate),
    ).toBeNull();
    expect(reopened.reserve("one", "2026-11", caps, rates, estimate)).not.toBeNull();
    expect(reopened.diagnostics("one", "2026-11", "alpha").history).toHaveLength(2);
  } finally {
    reopened.close();
    remove(root);
  }
});

it("treats API keys without pricing as metered and refuses to substitute another provider", () => {
  const server = { ...DEFAULT_SERVER_SETTINGS, usageHardBudgetEnabled: false };
  expect(
    semanticDispatchTarget(selection, false, server, [provider], projectId, undefined, 0).rate
      .metered,
  ).toBe(false);
  const paid = { ...provider, auth: { ...provider.auth, type: "apiKey" } };
  expect(() =>
    semanticDispatchTarget(selection, false, server, [paid], projectId, undefined, 0),
  ).toThrow(/prices/);
  expect(() =>
    semanticDispatchTarget(
      { ...selection, model: "missing" },
      false,
      server,
      [provider],
      projectId,
      undefined,
      0,
    ),
  ).toThrow(/unavailable/);
  const priced = {
    ...server,
    usagePriceOverrides: {
      [selection.model]: { inputCostPerMillionTokens: 1, outputCostPerMillionTokens: 5 },
    },
  };
  expect(
    semanticDispatchTarget(selection, false, priced, [paid], projectId, undefined, 0).rate,
  ).toEqual({ metered: true, input: 1, output: 5 });
  expect(similarity(localVector("chooseBranch"), localVector("choose branch"))).toBeCloseTo(1);
});

it.effect(
  "uses the configured embedding endpoint with no cookies or redirects and reconciles usage",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const fetch: typeof globalThis.fetch = Object.assign(
        (input: string | URL | Request, init?: RequestInit) => {
          calls.push(String(input));
          expect(init).toMatchObject({ method: "POST", redirect: "manual", credentials: "omit" });
          return Promise.resolve(
            Response.json({ data: [{ embedding: [0.5, -0.5, 0] }], usage: { prompt_tokens: 7 } }),
          );
        },
        { preconnect: () => undefined },
      );
      const reply = yield* requestEmbedding(
        { ...selection, model: "test-embedding" },
        "https://embedding.example.invalid/v1",
        "public summary",
      ).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.provide(
          Layer.mock(ServerSecretStore.ServerSecretStore)({ get: () => Effect.succeedNone }),
        ),
      );
      expect(calls).toEqual(["https://embedding.example.invalid/v1/embeddings"]);
      expect(reply).toEqual({ inputTokens: 7, outputTokens: 0, vector: [0.5, -0.5, 0] });
    }),
);

it.live(
  "redacts previews, gates background calls, ranks only cached facts on reads and reuses unchanged groups",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const root = yield* Effect.acquireRelease(Effect.sync(directory), (dir) =>
          Effect.sync(() => remove(dir)),
        );
        const workspaceRoot = NodePath.join(root, "project");
        NodeFS.mkdirSync(workspaceRoot);
        const store = yield* openKnowledgeKvStore({ workspaceRoot });
        const workspace = {
          workspaceRoot,
          scope: { scopeId: "demo", projectId, workspaceFingerprint: store.workspace.workspaceId },
        };
        const source = 'const password = "do-not-export";\nexport function chooseBranch() {}';
        const publish = Effect.fn("test.publish")(function* (value: string) {
          NodeFS.writeFileSync(NodePath.join(workspaceRoot, "branch.ts"), value);
          const lease = yield* store.acquireLease("demo");
          const { revision } = yield* store.beginGeneration({
            lease,
            expectedRevision: (yield* store.getState()).revision,
            idempotencyKey: sourceHash(value),
            copyPublished: false,
          });
          yield* store.applyBatch({
            lease,
            revision,
            batch: {
              files: [
                {
                  path: "branch.ts",
                  contentHash: sourceHash(value),
                  language: "typescript",
                  bytes: Buffer.byteLength(value),
                  classification: "source",
                  status: "indexed",
                  configDependencies: [],
                },
              ],
            },
          });
          yield* store.publishGeneration({ lease, revision });
          yield* store.releaseLease(lease);
          return revision;
        });
        yield* store.setSettings({ ...preferences, enhanced: false });
        const revision = yield* publish(source);
        const calls: ProjectIndexGenerationInput[] = [];
        const admission = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let hold = false;
        const summary = JSON.stringify({
          purpose: "Select a branch",
          inputsAndOutputs: "",
          businessLogic: "",
          sideEffects: "",
          dependencies: "",
          invariants: "",
          errorHandling: "",
          tests: "",
          conventions: "",
        });
        const external = Layer.mergeAll(
          ServerConfig.layerTest(root, root).pipe(Layer.provide(NodeServices.layer)),
          Layer.mock(ServerSecretStore.ServerSecretStore)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([provider]),
          }),
          Settings.layerTest({ projectIndexingEnabled: true, usageHardBudgetEnabled: false }),
          Layer.mock(ProjectIndexingBridge)({
            admit: () =>
              hold
                ? Deferred.succeed(admission, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.as({ release: Effect.void }),
                  )
                : Effect.succeed({ release: Effect.void }),
            capabilities: () =>
              Effect.succeed({ contextWindowTokens: 64000, maxOutputTokens: 8192 }),
            generate: (request) =>
              Effect.sync(() => {
                calls.push(request);
                return {
                  text: request.purpose === "rerank" ? '{"order":[0]}' : summary,
                  inputTokens: 30,
                  outputTokens: 10,
                };
              }),
          }),
        );
        const fact = { confidence: 1, provenance: "static", freshness: "current" } as const;
        const graph: ProjectIntelligenceGraph = {
          mode: "full",
          revision,
          truncated: false,
          gaps: [],
          nodes: [
            { ...fact, id: "file:branch.ts", kind: "file", label: "branch.ts", path: "branch.ts" },
            { ...fact, id: "feature:branch", kind: "feature", label: "Branch" },
            {
              ...fact,
              id: "file:private/key.ts",
              kind: "file",
              label: "hidden",
              path: "private/key.ts",
            },
          ],
          edges: [
            {
              ...fact,
              source: "feature:branch",
              target: "file:branch.ts",
              kind: "contains",
              path: "branch.ts",
              line: 1,
            },
          ],
        };
        yield* Effect.gen(function* () {
          const service = yield* Semantic.ProjectIntelligenceSemantic;
          const disabled = yield* service.enrich(
            graph,
            { ...preferences, enhanced: false },
            workspace,
          );
          expect(disabled.diagnostics?.preview).toContain("[REDACTED]");
          expect(disabled.diagnostics?.preview).not.toContain("do-not-export");
          yield* service.enrich(graph, preferences, workspace, "choose", false);
          yield* service.drain(workspace);
          expect(calls).toEqual([]);
          yield* store.setSettings(preferences);
          yield* service.enrich(graph, preferences, workspace, "choose");
          yield* service.drain(workspace);
          const read = yield* service.enrich(graph, preferences, workspace, "choose", false);
          expect(read.diagnostics?.pausedReason).toBeUndefined();
          expect(calls.map((r) => r.purpose)).toEqual(["summary", "summary", "rerank"]);
          expect(calls[0]?.modelSelection).toEqual(selection);
          expect(calls[0]?.workspaceRoot).not.toBe(workspaceRoot);
          expect(calls[1]?.prompt).toContain("Select a branch");
          for (const request of calls)
            expect(request.prompt).not.toMatch(/do-not-export|private\/key/);
          expect(read.nodes[0]?.score).toBeGreaterThan(0);
          expect(read.nodes[1]?.summary).toContain("Select a branch");
          expect(read.diagnostics?.usedTokens).toBe(120);
          yield* service.invalidate(workspace);
          yield* service.enrich(graph, preferences, workspace);
          yield* service.drain(workspace);
          expect(calls).toHaveLength(3);
          const next = {
            ...graph,
            revision: yield* publish(source + "\nexport const changed=true;"),
          };
          yield* service.enrich(next, preferences, workspace);
          yield* service.drain(workspace);
          expect(calls).toHaveLength(5);
          yield* service.invalidate(workspace, true);
          expect(
            (yield* service.enrich(next, preferences, workspace, "", false)).nodes[0]?.summary,
          ).toBeUndefined();
          hold = true;
          yield* service.enrich(next, preferences, workspace);
          yield* Deferred.await(admission);
          yield* store.setSettings({ ...preferences, enhanced: false });
          yield* Deferred.succeed(release, undefined);
          yield* service.drain(workspace);
          expect(calls).toHaveLength(5);
        }).pipe(Effect.provide(Semantic.layer.pipe(Layer.provide(external))));
      }),
    ),
);
