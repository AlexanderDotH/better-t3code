// @effect-diagnostics nodeBuiltinImport:off -- Bind the continuation to the authenticated workspace and ranked query.
import * as NodeCrypto from "node:crypto";
import {
  EMPTY_PROJECT_INDEX_COVERAGE,
  ProjectIndexOperationError,
  type ProjectIndexQueryInput,
  type ProjectIndexQueryResultV1,
  type ProjectIndexScopeV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  type ProjectIntelligenceEdge,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import {
  measureProjectContextResult,
  projectContextResultFits,
  projectContextTokenBudget,
} from "../query/ProjectContextBudget.ts";

export function intelligenceQueryError(code: ProjectIndexOperationError["code"], message: string) {
  return new ProjectIndexOperationError({
    code,
    message,
    retryable: code === "store-unavailable" || code === "stale-revision",
  });
}

export function intelligenceHash(value: unknown) {
  return NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

function identity(
  input: ProjectIndexQueryInput,
  scope: ProjectIndexScopeV1,
  graph: ProjectIntelligenceGraph,
) {
  return intelligenceHash([
    scope.workspaceFingerprint,
    scope.scopeId,
    scope.threadId,
    graph.mode,
    input.operation,
    input.text,
    input.entityId,
    input.targetEntityId,
    input.referenceIds,
    input.scopes,
    input.gitRef,
    input.includeStale,
    graph.nodes.length,
    graph.edges.length,
    graph.nodes.at(0)?.id,
    graph.nodes.at(-1)?.id,
  ]);
}

export const projectIntelligencePage = Effect.fn("ProjectIntelligence.page")(function* (
  input: ProjectIndexQueryInput,
  scope: ProjectIndexScopeV1,
  graph: ProjectIntelligenceGraph,
  base?: ProjectIndexQueryResultV1,
  fitsWire?: (page: ProjectIntelligenceGraph) => boolean,
): Effect.fn.Return<ProjectIndexQueryResultV1, ProjectIndexOperationError> {
  const budget = projectContextTokenBudget(input.maxTokens);
  const key = identity(input, scope, graph);
  let index = 0;
  let edgeIndex = 0;
  if (input.cursor !== undefined) {
    const parts = /^pi4:(\d+):([a-f0-9]{32}):(\d+):(\d+)$/u.exec(input.cursor);
    if (!parts)
      return yield* intelligenceQueryError(
        "invalid-cursor",
        "Restart the project graph query without its cursor.",
      );
    if (Number(parts[1]) !== graph.revision)
      return yield* intelligenceQueryError(
        "stale-revision",
        "The index changed. Restart the query.",
      );
    index = Number(parts[3]);
    edgeIndex = Number(parts[4]);
    if (parts[2] !== key || index > graph.nodes.length || edgeIndex > graph.edges.length)
      return yield* intelligenceQueryError(
        "invalid-cursor",
        "The cursor belongs to a different graph or query.",
      );
  }
  const first = index === 0 && edgeIndex === 0;
  const nodes: ProjectIntelligenceNode[] = [];
  const edges: ProjectIntelligenceEdge[] = [];
  const gaps: string[] = [];
  const empty: ProjectIndexQueryResultV1 = {
    version: 1,
    scope,
    operation: input.operation,
    revision: graph.revision,
    summary:
      "Project evidence. Verify original sources and applicable rules. Inferred relationships are suggestions.",
    entities: [],
    imports: [],
    callsites: [],
    rules: [],
    modules: [],
    behaviors: [],
    flows: [],
    evidence: [],
    gaps: [],
    coverage: base?.coverage ?? EMPTY_PROJECT_INDEX_COVERAGE,
    estimatedTokens: 0,
    truncated: false,
    nextCursor: null,
  };
  const page: ProjectIntelligenceGraph = {
    mode: graph.mode,
    revision: graph.revision,
    nodes,
    edges,
    gaps,
    truncated: true,
  };
  const result = (more: boolean): ProjectIndexQueryResultV1 => ({
    ...(first && base && base.revision === graph.revision ? base : empty),
    intelligence: { ...page, truncated: more || graph.truncated },
    nextCursor: more ? `pi4:${graph.revision}:${key}:${index}:${edgeIndex}` : null,
    truncated: more || graph.truncated || !!base?.truncated,
  });
  const fits = () =>
    projectContextResultFits(result(true), budget - 32) && (!fitsWire || fitsWire(page));
  if (!fits()) {
    if (base) return yield* projectIntelligencePage(input, scope, graph, undefined, fitsWire);
    return yield* intelligenceQueryError(
      "invalid-request",
      "Increase maxTokens to fit the graph metadata.",
    );
  }
  if (first && graph.diagnostics) {
    const diagnostics = {
      ...graph.diagnostics,
      history: graph.diagnostics.history.slice(-12),
      preview: graph.diagnostics.preview.slice(0, Math.floor(budget / 5)),
    };
    const withDiagnostics = { ...page, diagnostics };
    if (projectContextResultFits({ ...result(true), intelligence: withDiagnostics }, budget - 420))
      Object.assign(page, { diagnostics });
  }
  if (first)
    for (const gap of graph.gaps.slice(0, 8)) {
      gaps.push(gap.slice(0, 240));
      if (!projectContextResultFits(result(true), budget - 480) || !fits()) {
        gaps.pop();
        break;
      }
    }
  const limit = input.limit ?? 100;
  const byId = new Map(graph.nodes.map((node, i) => [node.id, i]));
  // Include endpoints again for links crossing pages so each page renders on its own.
  const seen = new Set<string>();
  const addNode = (node: ProjectIntelligenceNode) => {
    if (seen.has(node.id)) return true;
    if (nodes.length >= limit) return false;
    nodes.push(node);
    if (!fits()) {
      nodes.pop();
      const { summary: _summary, reason: _reason, ...small } = node;
      nodes.push(small);
      if (!fits()) {
        nodes.pop();
        return false;
      }
    }
    seen.add(node.id);
    return true;
  };
  while (index < graph.nodes.length || edgeIndex < graph.edges.length) {
    const edge = graph.edges[edgeIndex];
    const a = edge && byId.get(edge.source);
    const b = edge && byId.get(edge.target);
    if (edge && (a === undefined || b === undefined)) {
      edgeIndex++;
      continue;
    }
    if (edge && a !== undefined && b !== undefined && a < index && b < index) {
      const start = nodes.length;
      const ok = addNode(graph.nodes[a]!) && addNode(graph.nodes[b]!);
      if (ok) {
        edges.push(edge);
        if (!fits() && edge.excerpt) {
          edges.pop();
          const { excerpt: _excerpt, ...small } = edge;
          edges.push(small);
        }
        if (fits()) {
          edgeIndex++;
          continue;
        }
        edges.pop();
      }
      nodes.length = start;
      if (nodes.length || edges.length) break;
      if (base) return yield* projectIntelligencePage(input, scope, graph, undefined, fitsWire);
      // A one-node page cannot carry an edge. Return a gap instead of a repeating cursor.
      edgeIndex++;
      if (!gaps.length) gaps.push("Some relationships need a larger page or token budget.");
      continue;
    }
    const node = graph.nodes[index];
    if (!node) break;
    if (!addNode(node)) {
      if (nodes.length || edges.length) break;
      if (base) return yield* projectIntelligencePage(input, scope, graph, undefined, fitsWire);
      return yield* intelligenceQueryError(
        "invalid-request",
        "Increase maxTokens to include this graph node.",
      );
    }
    index++;
  }
  const measured = measureProjectContextResult(
    result(index < graph.nodes.length || edgeIndex < graph.edges.length),
    budget,
  );
  if (measured.estimatedTokens > budget)
    return yield* intelligenceQueryError("invalid-request", "Increase maxTokens for this result.");
  return measured;
});
