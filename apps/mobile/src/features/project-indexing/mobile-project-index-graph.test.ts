import {
  EMPTY_PROJECT_INDEX_COVERAGE,
  KNOWLEDGE_GRAPH_MAX_VISIBLE_EDGES,
  PROJECT_INDEX_MAX_VISIBLE_ENTITIES,
  ProjectId,
  type ProjectCallsiteV1,
  type ProjectEntityV1,
  type ProjectIndexQueryResultV1,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  createMobileGraphBrowser,
  filterMobileGraph,
  mobileIntelligenceQuery,
  mobileSettingPatch,
} from "@t3tools/client-runtime/project-indexing";

import {
  mobileIntelligenceCanvas,
  mobileProjectIndexGraphView,
} from "./mobile-project-index-graph";
import { captureMobileProjectIndexEntity } from "./mobile-project-index-detail";

const range = { startLine: 4, startColumn: 1, endLine: 12, endColumn: 2 };
const entity = (id: string, patch: Partial<ProjectEntityV1> = {}): ProjectEntityV1 => ({
  id,
  filePath: "src/example.ts",
  kind: "function",
  name: id,
  qualifiedName: id,
  language: "typescript",
  range,
  sourceHash: "hash",
  provenance: "compiler",
  freshness: "current",
  evidenceIds: [],
  ...patch,
});
const callsite = (patch: Partial<ProjectCallsiteV1> = {}): ProjectCallsiteV1 => ({
  id: "call-1",
  callerEntityId: "caller",
  filePath: "src/example.ts",
  range,
  expression: "target()",
  dispatch: "direct",
  resolution: "resolved",
  targetEntityIds: ["target"],
  sourceHash: "hash",
  provenance: "compiler",
  freshness: "current",
  evidenceIds: [],
  ...patch,
});
const result = (
  entities: ProjectEntityV1[],
  callsites: ProjectCallsiteV1[] = [],
): ProjectIndexQueryResultV1 => ({
  version: 1,
  scope: {
    scopeId: "scope-1",
    projectId: ProjectId.make("project-1"),
    workspaceFingerprint: "workspace-1",
  },
  revision: 3,
  operation: "overview",
  summary: "",
  entities,
  callsites,
  modules: [],
  behaviors: [],
  flows: [],
  rules: [],
  evidence: [],
  gaps: [],
  coverage: EMPTY_PROJECT_INDEX_COVERAGE,
  nextCursor: null,
  truncated: false,
  estimatedTokens: 100,
});

describe("mobile project index graph", () => {
  it("discards late and mismatched worktree replies and re-queries pages on navigation", async () => {
    const initial = result([]);
    const delayed = Promise.withResolvers<ProjectIndexQueryResultV1>();
    const reads: string[] = [];
    const browser = createMobileGraphBrowser(initial.scope, async (input) => {
      reads.push(input.cursor ?? input.operation);
      if (input.operation === "task") return delayed.promise;
      if (input.operation === "tests")
        return { ...initial, scope: { ...initial.scope, workspaceFingerprint: "other" } };
      return { ...initial, operation: input.operation, nextCursor: input.cursor ? null : "second" };
    });
    const first = browser.browse({ perspective: "task", text: "First" });
    await browser.browse({ perspective: "changes", gitRef: "HEAD~1" });
    await browser.more();
    delayed.resolve({ ...initial, operation: "task" });
    await first;
    expect(browser.getSnapshot().result?.operation).toBe("changes");
    await browser.go(-1);
    await browser.go(1);
    expect(reads).toEqual(["task", "changes", "second", "changes", "second"]);
    await browser.browse({ perspective: "tests" });
    expect(browser.getSnapshot().result).toBeNull();
  });

  it("isolates selected neighbors with aligned filters and preserves relationship evidence", () => {
    const graph = {
      mode: "lightweight",
      revision: 4,
      gaps: [],
      truncated: false,
      nodes: ["entry", "view", "old"].map((id) => ({
        id,
        label: id,
        kind: "file",
        confidence: 1,
        provenance: "static" as const,
        freshness: "current" as const,
      })),
      edges: [
        {
          source: "entry",
          target: "view",
          kind: "renders",
          line: 3,
          path: "entry.tsx",
          confidence: 1,
          provenance: "compiler",
          freshness: "current",
        },
        {
          source: "entry",
          target: "old",
          kind: "renders",
          line: 2,
          path: "entry.tsx",
          confidence: 0.5,
          provenance: "inferred",
          freshness: "stale",
        },
      ],
    } as const;
    const view = filterMobileGraph(
      graph,
      { confidence: "90%", relationship: "renders" },
      "entry",
      new Set(["view"]),
    );
    expect(view.nodes.map((node) => node.id)).toEqual(["view", "entry"]);
    expect(view.edges).toEqual([graph.edges[0]]);
    const canvas = mobileIntelligenceCanvas(view, graph.revision);
    expect(canvas.view.edges[0]).toMatchObject({
      relation: "renders",
      origin: "compiler",
      freshness: "current",
    });
    const longId = "file:" + "deep/".repeat(75) + "view.tsx";
    const long = mobileIntelligenceCanvas(
      { nodes: [{ ...graph.nodes[0]!, id: longId }], edges: [] },
      4,
    );
    expect(long.nodeEntityIds.get(long.view.nodes[0]!.nodeId)).toBe(longId);
    expect(mobileIntelligenceQuery({ perspective: "impact", entityId: "entry" })).toMatchObject({
      operation: "impact",
      entityId: "entry",
      includeGraph: true,
    });
    expect(mobileSettingPatch("monthlyTokens", "-4")).toBeNull();
    expect(mobileSettingPatch("maxWorkers", "17")).toBeNull();
    expect(mobileSettingPatch("excludedPaths", "foo, bar,foo")).toEqual({
      excludedPaths: ["foo", "bar"],
    });
  });
  it("preserves entity identity and exact source ranges through canvas projection", () => {
    const longId = `method-${"x".repeat(300)}`;
    const graph = mobileProjectIndexGraphView(result([entity(longId, { kind: "method" })]));
    const node = graph.view.nodes[0]!;

    expect(graph.nodeEntityIds.get(node.nodeId)).toBe(longId);
    expect(node.nodeId.length).toBeLessThan(256);
    expect(node.source).toEqual({
      path: "src/example.ts",
      startLine: 4,
      endLine: 12,
      symbol: longId,
    });
  });

  it("draws only resolved source-backed calls", () => {
    const graph = mobileProjectIndexGraphView(
      result(
        [entity("caller"), entity("target")],
        [
          callsite(),
          callsite({ id: "candidate", resolution: "candidate", provenance: "llm" }),
          callsite({ id: "unresolved", resolution: "unresolved", targetEntityIds: [] }),
        ],
      ),
    );

    expect(graph.view.edges).toHaveLength(1);
    expect(graph.view.edges.map((edge) => [edge.provenance, edge.confidence])).toEqual([
      ["deterministic", 1],
    ]);
  });

  it("keeps large graph results bounded while retaining the selected entity", () => {
    const entities = Array.from({ length: 200 }, (_, index) => entity(`entity-${index}`));
    const graph = mobileProjectIndexGraphView(
      result(
        entities,
        Array.from({ length: 600 }, (_, index) =>
          callsite({
            id: `call-${index}`,
            callerEntityId: "entity-0",
            resolution: "candidate",
            targetEntityIds: entities.slice(1).map((entry) => entry.id),
          }),
        ),
      ),
      "entity-199",
    );

    expect(graph.view.nodes).toHaveLength(PROJECT_INDEX_MAX_VISIBLE_ENTITIES);
    expect(graph.entityNodeIds.has("entity-199")).toBe(true);
    expect(graph.view.edges.length).toBeLessThanOrEqual(KNOWLEDGE_GRAPH_MAX_VISIBLE_EDGES);
    expect(graph.truncated).toBe(true);
    expect(graph.omittedEntities).toBe(50);
  });

  it("preserves incoming and outgoing call graphs when only the selected root is retained", () => {
    const initial = result([entity("caller"), entity("target")]);
    for (const [rootId, otherId, operation] of [
      ["target", "caller", "callers"],
      ["caller", "target", "callees"],
    ] as const) {
      const anchor = captureMobileProjectIndexEntity(initial, rootId);
      const page = { ...result([entity(otherId)], [callsite()]), operation };
      const graph = mobileProjectIndexGraphView(page, rootId, anchor);
      expect(graph.view.nodes).toHaveLength(2);
      expect(graph.view.edges).toHaveLength(1);
      expect(graph.nodeEntityIds.get(graph.view.edges[0]!.sourceNodeId)).toBe("caller");
      expect(graph.nodeEntityIds.get(graph.view.edges[0]!.targetNodeId)).toBe("target");
      expect(
        mobileProjectIndexGraphView({ ...page, revision: page.revision + 1 }, rootId, anchor).view
          .edges,
      ).toEqual([]);
    }
  });
});
