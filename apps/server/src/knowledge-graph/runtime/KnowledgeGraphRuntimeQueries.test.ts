import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  KNOWLEDGE_GRAPH_MAX_EVIDENCE_EXCERPT_LENGTH,
  KnowledgeGraphEvidenceId,
  KnowledgeGraphNodeId,
  KnowledgeGraphScopeId,
  ProjectId,
  ThreadId,
  type KnowledgeGraphNodeV1,
  type KnowledgeGraphPatchV1,
  type KnowledgeGraphQueryResultV1,
  type KnowledgeGraphScopeV1,
  type KnowledgeGraphSnapshotV1,
  type KnowledgeGraphStatusV1,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import type * as WorkspaceFileSystem from "../../workspace/WorkspaceFileSystem.ts";
import type * as KnowledgeGraphRepository from "../persistence/KnowledgeGraphRepository.ts";
import type * as KnowledgeGraphEventHub from "./KnowledgeGraphEventHub.ts";
import { localGraphRequest, localGraphResponse } from "./LightweightGraphQuery.ts";
import {
  makeKnowledgeGraphRuntimeQueries,
  type KnowledgeGraphRuntimeQueryDependencies,
} from "./KnowledgeGraphRuntimeQueries.ts";
import type * as KnowledgeGraphScopeCatalog from "./KnowledgeGraphScopeCatalog.ts";

const environmentId = EnvironmentId.make("environment-queries");
const projectId = ProjectId.make("project-queries");
const threadId = ThreadId.make("thread-queries");
const scope: KnowledgeGraphScopeV1 = {
  version: 1,
  scopeId: KnowledgeGraphScopeId.make("scope-queries"),
  environmentId,
  projectId,
  effectiveWorkspaceRoot: "/workspace/queries",
  isWorktree: false,
};
const status: KnowledgeGraphStatusV1 = {
  version: 1,
  scopeId: scope.scopeId,
  state: "ready",
  revision: 2,
  indexedFileCount: 1,
  nodeCount: 0,
  edgeCount: 0,
  evidenceCount: 0,
  semanticQueueDepth: 0,
  truncated: {
    eligibleFiles: false,
    nodes: false,
    visibleNodes: false,
    omittedFileCount: 0,
    omittedNodeCount: 0,
  },
};
const snapshot: KnowledgeGraphSnapshotV1 = {
  version: 1,
  type: "snapshot",
  scope,
  revision: 2,
  nodes: [],
  edges: [],
  evidence: [],
  status,
  generatedAt: "2026-08-30T00:00:00.000Z",
};

function patch(baseRevision: number, revision: number): KnowledgeGraphPatchV1 {
  return {
    version: 1,
    type: "patch",
    scopeId: scope.scopeId,
    baseRevision,
    revision,
    upsertedNodes: [],
    removedNodeIds: [],
    upsertedEdges: [],
    removedEdgeIds: [],
    upsertedEvidence: [],
    removedEvidenceIds: [],
    changedNodeIds: [],
    status: { ...status, revision },
  };
}

function serviceStub<T extends object>(overrides: Partial<T>): T {
  return new Proxy(overrides, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
      throw new Error(`Unexpected Knowledge Graph query test access: ${String(property)}`);
    },
  }) as T;
}

function makeQueries(
  patches: ReadonlyArray<KnowledgeGraphPatchV1>,
  hasLegacySemanticData = false,
  overrides?: Partial<KnowledgeGraphRuntimeQueryDependencies>,
) {
  const repository = serviceStub<KnowledgeGraphRepository.KnowledgeGraphRepository["Service"]>({
    ensureScope: (resolved) => Effect.succeed(resolved),
    getSnapshot: () => Effect.succeedSome(snapshot),
    hasLegacySemanticData: () => Effect.succeed(hasLegacySemanticData),
    listPatchesAfter: () => Effect.succeed(patches),
  });
  const catalog = serviceStub<KnowledgeGraphScopeCatalog.KnowledgeGraphScopeCatalog["Service"]>({
    resolveThread: (resolvedThreadId) => {
      assert.strictEqual(resolvedThreadId, threadId);
      return Effect.succeed({ projectId, scope });
    },
  });
  const eventHub = serviceStub<KnowledgeGraphEventHub.KnowledgeGraphEventHub["Service"]>({
    subscribe: () => Effect.succeed(Stream.never),
  });
  const workspaceFiles = serviceStub<WorkspaceFileSystem.WorkspaceFileSystem["Service"]>({
    readFile: () => Effect.die("node content is not used by this query fixture"),
  });
  return makeKnowledgeGraphRuntimeQueries({
    repository,
    catalog,
    eventHub,
    workspaceFiles,
    resolveScope: () => Effect.succeed(scope),
    requireEnabled: () => Effect.void,
    ...overrides,
  });
}

it.effect(
  "serves full snapshots to legacy subscribers and invalidates on checkout mode changes",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        let revision = 1;
        const queries = makeQueries([], false, {
          scopeChanges: Stream.make("other-scope", scope.scopeId, scope.scopeId),
          requireEnabled: () =>
            Effect.die("Lightweight lookup must not replace a published graph."),
          projection: {
            snapshot: (resolved) =>
              Effect.sync(() => {
                assert.deepStrictEqual(resolved, scope);
                return ++revision <= 3 ? { ...snapshot, revision } : undefined;
              }),
            query: (resolved) =>
              Effect.succeed({ version: 1 as const, scope: resolved, revision: 2, results: [] }),
            nodeContent: () => Effect.die("unused"),
          },
        });
        const stream = yield* queries.subscribe({ scope: { projectId }, afterRevision: 1 });
        const rows = yield* Stream.runCollect(stream);
        assert.deepStrictEqual(
          Array.from(rows, (r) => (r.type === "snapshot" ? r.revision : r.type)),
          [2, 3, "invalidate"],
        );
        assert.equal(
          (yield* queries.queryForThread({ threadId, query: { queries: [] } })).revision,
          2,
        );
      }),
    ),
);

it.effect("bounds lightweight agent results, removes file prefixes and rejects stale cursors", () =>
  Effect.gen(function* () {
    const id = KnowledgeGraphEvidenceId.make("file-source");
    const result: KnowledgeGraphQueryResultV1 = {
      version: 1,
      scope,
      revision: 2,
      results: [
        {
          id: "find",
          type: "search",
          truncated: false,
          edges: [],
          nodes: Array.from({ length: 50 }, (_, i) => ({
            version: 1 as const,
            nodeId: KnowledgeGraphNodeId.make("file:" + i),
            nodeRevision: 2,
            scopeId: scope.scopeId,
            kind: "file" as const,
            label: "file" + i + ".tsx",
            provenance: "deterministic" as const,
            confidence: 1,
            evidenceIds: [id],
          })),
          evidence: [
            {
              version: 1,
              scopeId: scope.scopeId,
              evidenceId: id,
              evidenceRevision: 2,
              kind: "source",
              excerpt: "private prefix".repeat(500),
              fingerprint: "abc",
              confidence: 1,
            },
          ],
        },
      ],
    };
    const operation = { id: "find", type: "task" as const, text: "file", limit: 4 };
    const request = { queries: [operation] };
    assert.strictEqual(localGraphRequest(request).queries[0]?.type, "search");
    const page = yield* localGraphResponse(request, result, true);
    const first = page.results[0]!;
    assert.equal(first.type, "task");
    assert.equal(first.nodes.length, 4);
    assert.equal(first.evidence.length, 1);
    assert.isUndefined(first.evidence[0]?.excerpt);
    assert.isString(first.nextCursor);
    const next = { queries: [{ ...operation, cursor: first.nextCursor! }] };
    const second = yield* localGraphResponse(next, result, true);
    assert.strictEqual(second.results[0]?.nodes[0]?.label, "file4.tsx");
    const stale = yield* localGraphResponse(next, { ...result, revision: 3 }, true).pipe(
      Effect.flip,
    );
    assert.strictEqual(stale.code, "revision-gap");
    const compact = yield* localGraphResponse(
      { queries: [{ id: "find", type: "overview" }] },
      result,
      true,
    );
    assert.isTrue(compact.results[0]?.truncated);
    assert.isAtMost(new TextEncoder().encode(JSON.stringify(compact)).length, 6000);
  }),
);
it.effect("sends a clean snapshot when a reconnecting client may hold legacy model facts", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const queries = makeQueries([], true);
      const stream = yield* queries.subscribe({
        scope: { projectId },
        afterRevision: snapshot.revision,
      });
      const first = yield* Stream.runHead(stream);
      assert.deepStrictEqual(Option.getOrThrow(first), snapshot);
    }),
  ),
);

it.effect("replays contiguous patches and falls back to invalidate plus snapshot for a gap", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const contiguous = makeQueries([patch(0, 1), patch(1, 2)]);
      const contiguousStream = yield* contiguous.subscribe({
        scope: { projectId },
        afterRevision: 0,
      });
      const replay = yield* contiguousStream.pipe(Stream.take(2), Stream.runCollect);
      assert.deepStrictEqual(
        Array.from(replay, (event) => ({
          type: event.type,
          revision: "revision" in event ? event.revision : undefined,
        })),
        [
          { type: "patch", revision: 1 },
          { type: "patch", revision: 2 },
        ],
      );

      const withGap = makeQueries([patch(1, 2)]);
      const gapStream = yield* withGap.subscribe({
        scope: { projectId },
        afterRevision: 0,
      });
      const fallback = yield* gapStream.pipe(Stream.take(2), Stream.runCollect);
      assert.deepStrictEqual(
        Array.from(fallback, ({ type }) => type),
        ["invalidate", "snapshot"],
      );
    }),
  ),
);

it.effect(
  "routes project and authenticated-thread queries through the canonical resolved scope",
  () =>
    Effect.gen(function* () {
      const query = { queries: [{ id: "overview", type: "overview" as const }] };
      const result: KnowledgeGraphQueryResultV1 = {
        version: 1,
        scope,
        revision: snapshot.revision,
        results: [
          {
            id: "overview",
            type: "overview",
            nodes: [],
            edges: [],
            evidence: [],
            truncated: false,
          },
        ],
      };
      const operations = yield* Ref.make<ReadonlyArray<string>>([]);
      const repository = serviceStub<KnowledgeGraphRepository.KnowledgeGraphRepository["Service"]>({
        ensureScope: (resolved) => {
          assert.deepStrictEqual(resolved, scope);
          return Effect.succeed(resolved);
        },
        query: (input) => {
          assert.deepStrictEqual(input, { scopeId: scope.scopeId, query });
          return Effect.succeed(result);
        },
      });
      const queries = makeKnowledgeGraphRuntimeQueries({
        repository,
        catalog: serviceStub<KnowledgeGraphScopeCatalog.KnowledgeGraphScopeCatalog["Service"]>({
          resolveThread: (resolvedThreadId) => {
            assert.strictEqual(resolvedThreadId, threadId);
            return Effect.succeed({ projectId, scope });
          },
        }),
        eventHub: serviceStub<KnowledgeGraphEventHub.KnowledgeGraphEventHub["Service"]>({}),
        workspaceFiles: serviceStub<WorkspaceFileSystem.WorkspaceFileSystem["Service"]>({}),
        resolveScope: (input) => {
          assert.deepStrictEqual(input, { projectId, threadId });
          return Effect.succeed(scope);
        },
        requireEnabled: (operation) => Ref.update(operations, (current) => [...current, operation]),
      });

      assert.deepStrictEqual(
        yield* queries.query({ scope: { projectId, threadId }, ...query }),
        result,
      );
      assert.deepStrictEqual(yield* queries.queryForThread({ threadId, query }), result);
      assert.deepStrictEqual(yield* Ref.get(operations), ["query", "query"]);
    }),
);

it.effect("reads only a bounded source excerpt inside the resolved project scope", () =>
  Effect.gen(function* () {
    const sourceText = "x".repeat(KNOWLEDGE_GRAPH_MAX_EVIDENCE_EXCERPT_LENGTH + 20);
    const node: KnowledgeGraphNodeV1 = {
      version: 1,
      nodeId: KnowledgeGraphNodeId.make("node-source"),
      scopeId: scope.scopeId,
      kind: "file",
      label: "src/index.ts",
      source: { path: "src/index.ts" },
      provenance: "deterministic",
      confidence: 1,
      evidenceIds: [],
      nodeRevision: 2,
    };
    const repository = serviceStub<KnowledgeGraphRepository.KnowledgeGraphRepository["Service"]>({
      getNodeBundle: () => Effect.succeedSome({ node, evidence: [] }),
      getSnapshot: () => Effect.succeedSome(snapshot),
    });
    const queries = makeKnowledgeGraphRuntimeQueries({
      repository,
      catalog: serviceStub<KnowledgeGraphScopeCatalog.KnowledgeGraphScopeCatalog["Service"]>({}),
      eventHub: serviceStub<KnowledgeGraphEventHub.KnowledgeGraphEventHub["Service"]>({}),
      workspaceFiles: serviceStub<WorkspaceFileSystem.WorkspaceFileSystem["Service"]>({
        readFile: (input) => {
          assert.deepStrictEqual(input, {
            cwd: scope.effectiveWorkspaceRoot,
            relativePath: "src/index.ts",
          });
          return Effect.succeed({
            relativePath: "src/index.ts",
            contents: sourceText,
            byteLength: sourceText.length,
            truncated: false,
            revision: "sha256:source",
          });
        },
      }),
      resolveScope: () => Effect.succeed(scope),
      requireEnabled: () => Effect.void,
    });

    const content = yield* queries.nodeContent({
      scope: { projectId, threadId },
      nodeId: node.nodeId,
    });

    assert.strictEqual(
      content.excerpts[0]?.excerpt.length,
      KNOWLEDGE_GRAPH_MAX_EVIDENCE_EXCERPT_LENGTH,
    );
    assert.isTrue(content.excerpts[0]?.truncated);
  }),
);
