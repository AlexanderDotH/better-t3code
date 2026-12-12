import { expect, it } from "@effect/vitest";
import {
  EMPTY_PROJECT_INDEX_COVERAGE,
  ProjectId,
  type ProjectIndexQueryInput,
  type ProjectIndexQueryResultV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  type ProjectIntelligenceRelation,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { projectIntelligencePage } from "../integration/ProjectIntelligencePage.ts";
import { prepareProjectIndexTurnContext } from "../integration/ProjectIndexTurnContext.ts";
import { ProjectContextQuery } from "./ProjectContextQuery.ts";
import { rankProjectIntelligence } from "./ProjectIntelligenceRanking.ts";

const projectId = ProjectId.make("fixture-project");
const verified = { freshness: "current", confidence: 1, provenance: "compiler" } as const;

const node = (id: string, extra?: Partial<ProjectIntelligenceNode>) => ({
  ...verified,
  id,
  label: id,
  path: `src/${id}.ts`,
  kind: "symbol",
  line: 42,
  ...extra,
});
const edge = (source: string, target: string, kind: ProjectIntelligenceRelation) => ({
  ...verified,
  source,
  target,
  kind,
  path: `src/${source}.ts`,
  line: 17,
});
const graph: ProjectIntelligenceGraph = {
  revision: 3,
  mode: "enhanced",
  truncated: false,
  gaps: ["Unresolved symbol in other area"],
  nodes: [
    node("Entry"),
    node("Component"),
    node("Save"),
    node("ReadOnly"),
    node("Store"),
    node("Tests", { kind: "test", path: "tests/Store.test.ts" }),
    node("Commit", { kind: "commit", changed: true }),
    node("Instructions", { kind: "rule", path: "src/AGENTS.md" }),
    node("Stale", { freshness: "stale", summary: "Outdated information" }),
    node("Hidden", { path: ".t3/knowledge/secret" }),
    node("Feature", { kind: "feature", feature: "Editor" }),
    node("Verify", { score: 0.93, reason: "Related by embedding", provenance: "semantic" }),
  ],
  edges: [
    edge("Entry", "Component", "renders"),
    edge("Component", "Save", "invokes-rpc"),
    edge("Save", "Store", "persists-to"),
    edge("Store", "Save", "calls"),
    edge("Store", "Tests", "tested-by"),
    edge("Component", "ReadOnly", "reads-state"),
    edge("Component", "Store", "co-changes-with"),
    edge("Component", "Hidden", "calls"),
    edge("Component", "Stale", "calls"),
    edge("Commit", "Store", "co-changes-with"),
    edge("Feature", "Component", "contains"),
  ],
};
const rank = (input: Omit<ProjectIndexQueryInput, "projectId">) =>
  rankProjectIntelligence(graph, { projectId, ...input });

it("traces directed paths, ignores co-change shortcuts and stops at cycles", () => {
  const result = rank({ operation: "trace", entityId: "Entry", targetEntityId: "Store" });
  expect(result.nodes.map((item) => item.id)).toEqual(["Entry", "Component", "Save", "Store"]);
  expect(result.edges.map((item) => item.kind)).toEqual(["renders", "invokes-rpc", "persists-to"]);
  expect(rank({ operation: "trace", entityId: "Store", targetEntityId: "Entry" }).nodes).toEqual(
    [],
  );
  expect(rank({ operation: "trace", entityId: "Entry", targetEntityId: "Hidden" }).nodes).toEqual(
    [],
  );
});

it("keeps inferred history separate from callers, changes and test associations", () => {
  const impact = rank({ operation: "impact", entityId: "Store" });
  expect(impact.nodes.map((item) => item.id).sort()).toEqual([
    "Component",
    "Entry",
    "Save",
    "Store",
    "Tests",
  ]);
  expect(impact.edges.some((item) => item.kind === "co-changes-with")).toBe(false);
  expect(rank({ operation: "changes" }).nodes[0]?.id).toBe("Commit");
  expect(rank({ operation: "history" }).nodes.map((item) => item.id)).toContain("Commit");
  expect(rank({ operation: "tests", entityId: "Store" }).nodes[1]?.id).toBe("Tests");
  expect(rank({ operation: "conventions", entityId: "Store" }).nodes[1]?.id).toBe("Instructions");
  expect(rank({ operation: "feature", entityId: "Feature" }).nodes[1]?.id).toBe("Component");
  const project = {
    ...graph,
    nodes: [
      ...graph.nodes,
      node("file:package.json", { path: "package.json" }),
      node("architecture:test:unit", {
        label: "test:unit",
        kind: "architecture",
        path: "package.json",
      }),
    ],
    edges: [
      ...graph.edges,
      edge("Store", "file:package.json", "configured-by"),
      { ...edge("file:package.json", "architecture:test:unit", "uses"), path: "package.json" },
    ],
  };
  const tests = rankProjectIntelligence(project, {
    projectId,
    operation: "tests",
    entityId: "Store",
  });
  expect(tests.edges).toContainEqual(
    expect.objectContaining({ target: "architecture:test:unit", path: "package.json", line: 17 }),
  );
});

it("honours scopes, rejects private destinations and drops stale sources by default", () => {
  const scoped = rank({ operation: "trace", entityId: "Entry", scopes: ["src/Entry.ts"] });
  expect(scoped.nodes.map((item) => item.id)).toEqual(["Entry"]);
  expect(scoped.gaps).toEqual([]);
  expect(
    rank({ operation: "overview", includeStale: true }).nodes.map((item) => item.id),
  ).not.toContain("Hidden");
  expect(rank({ operation: "overview" }).nodes.map((item) => item.id)).not.toContain("Stale");
  expect(rank({ operation: "gaps", includeStale: true }).nodes.map((item) => item.id)).toContain(
    "Stale",
  );
  expect(
    rank({ operation: "trace", entityId: "Entry" }).nodes.some((item) => item.id === "ReadOnly"),
  ).toBe(true);
});

it.effect("paginates coverage gaps beyond the eight-item summary and respects file scopes", () =>
  Effect.gen(function* () {
    const gaps = Array.from({ length: 18 }, (_, i) => `src/file.ts · unresolved import ${i}`);
    const scope = { projectId, scopeId: "synthetic", workspaceFingerprint: "isolated" };
    const input = {
      projectId,
      operation: "gaps",
      scopes: ["src"],
      limit: 6,
      maxTokens: 4000,
    } as const;
    const ranked = rankProjectIntelligence(
      {
        ...graph,
        nodes: [node("file:src/file.ts", { path: "src/file.ts" })],
        gaps: [...gaps, "other/file.ts · unresolved symbol", "Unscoped warning"],
      },
      input,
    );
    const found: string[] = [];
    let page = yield* projectIntelligencePage(input, scope, ranked);
    for (let count = 0; count < 6; count++) {
      found.push(...(page.intelligence?.nodes.map((n) => n.label) ?? []));
      expect(page.estimatedTokens).toBeLessThanOrEqual(input.maxTokens);
      if (!page.nextCursor) break;
      page = yield* projectIntelligencePage({ ...input, cursor: page.nextCursor }, scope, ranked);
    }
    expect(page.nextCursor).toBeNull();
    expect(found.sort()).toEqual(gaps.sort());
  }),
);

it("combines cached semantic relevance and exact matches without mutating graph facts", () => {
  const related = rank({ operation: "similar", text: "unrelated vocabulary" });
  expect(related.nodes[0]).toMatchObject({
    id: "Verify",
    reason: "Related by embedding",
    score: 0.93,
  });
  expect(rank({ operation: "search", text: "Save" }).nodes[0]?.id).toBe("Save");
  expect(rank({ operation: "task", text: "Save", referenceIds: ["Entry"] }).nodes[0]?.id).toBe(
    "Entry",
  );
  expect(graph.nodes[0]?.reason).toBeUndefined();
});

it.effect(
  "only sends current references within the selected budget, omitting disabled evidence",
  () =>
    Effect.gen(function* () {
      const result: ProjectIndexQueryResultV1 = {
        version: 1,
        scope: { scopeId: "scope", projectId, workspaceFingerprint: "workspace" },
        revision: 3,
        operation: "task",
        summary: "",
        entities: [],
        modules: [],
        imports: [],
        callsites: [],
        rules: [],
        behaviors: [],
        flows: [],
        evidence: [],
        coverage: EMPTY_PROJECT_INDEX_COVERAGE,
        gaps: [],
        nextCursor: null,
        estimatedTokens: 0,
        truncated: false,
        intelligence: graph,
      };
      const queries: ProjectIndexQueryInput[] = [];
      const service = ProjectContextQuery.of({
        query: (input) => {
          queries.push(input);
          return Effect.succeed(result);
        },
      });
      const scope = { projectId };
      expect(
        yield* prepareProjectIndexTurnContext(service, scope, "Save", { autoContext: false }),
      ).toBeUndefined();
      expect(queries).toHaveLength(0);
      const context = yield* prepareProjectIndexTurnContext(
        service,
        scope,
        "Save",
        {
          includeTests: false,
          includeConventions: false,
          includeHistory: false,
          contextTokens: 1100,
        },
        ["Store", "Stale"],
      );
      expect(queries[0]).toMatchObject({
        includeGraph: true,
        referenceIds: ["Store", "Stale"],
        maxTokens: 2200,
      });
      expect(context).toContain("Current reference Store src/Store.ts:42");
      expect(context).toContain("1 earlier project reference");
      expect(context).not.toMatch(
        /Outdated information|Store.test.ts|AGENTS.md:42|Commit|Hidden|\.t3\/knowledge/u,
      );
      expect(new TextEncoder().encode(context).byteLength).toBeLessThanOrEqual(1100);
    }),
);
