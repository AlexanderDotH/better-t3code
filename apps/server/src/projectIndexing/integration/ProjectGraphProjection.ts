import {
  KnowledgeGraphNodeId,
  KnowledgeGraphEdgeId,
  KnowledgeGraphEvidenceId,
  KnowledgeGraphNodeKind,
  KnowledgeGraphEdgeKind,
  type KnowledgeGraphScopeV1,
  type KnowledgeGraphNodeV1,
  type KnowledgeGraphQueryOperation,
  type KnowledgeGraphQueryOperationResultV1,
  type KnowledgeGraphEvidenceV1,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  type ProjectIntelligenceEdge,
  type ProjectIndexQueryInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { redactKnowledgeGraphEvidenceExcerpt } from "../../knowledge-graph/extraction/KnowledgeGraphSecretRedaction.ts";
import {
  graphError,
  ProjectGraphProjection,
} from "../../knowledge-graph/runtime/KnowledgeGraphRuntimeService.ts";
import { readSourceUnit } from "../extraction/source.ts";
import { rankProjectIntelligence } from "../query/ProjectIntelligenceRanking.ts";
import { ProjectIntelligence } from "./ProjectIntelligence.ts";
import { verifyPage } from "./ProjectIntelligenceIndex.ts";
import { intelligenceHash, projectIntelligencePage } from "./ProjectIntelligencePage.ts";
import { resolvedScope } from "./ProjectIndexingBridgeLive.ts";

const isNodeKind = Schema.is(KnowledgeGraphNodeKind);
const isEdgeKind = Schema.is(KnowledgeGraphEdgeKind);
const nodeId = (id: string) =>
  KnowledgeGraphNodeId.make(id.length <= 256 ? id : "project:" + intelligenceHash(id));
const nodeKind = (node: ProjectIntelligenceNode) =>
  isNodeKind(node.kind)
    ? node.kind
    : node.kind === "feature"
      ? "architecture"
      : node.kind === "rule"
        ? "documentation"
        : node.id.startsWith("file:")
          ? "file"
          : "symbol";
const edgeKind = (edge: ProjectIntelligenceEdge): KnowledgeGraphEdgeKind =>
  isEdgeKind(edge.kind) ? edge.kind : edge.kind === "configured-by" ? "configures" : "uses";
const origin = (record: ProjectIntelligenceNode | ProjectIntelligenceEdge) =>
  record.provenance === "semantic" || record.provenance === "inferred"
    ? ("semantic" as const)
    : ("deterministic" as const);
const source = (path: string, line?: number, endLine?: number) => ({
  path,
  ...(line ? { startLine: line } : {}),
  ...(endLine ? { endLine } : {}),
});
function asNode(
  scope: KnowledgeGraphScopeV1,
  revision: number,
  node: ProjectIntelligenceNode,
): KnowledgeGraphNodeV1 {
  return {
    version: 1,
    scopeId: scope.scopeId,
    nodeRevision: revision,
    nodeId: nodeId(node.id),
    label: node.label.trim().slice(0, 1024) || node.id.slice(0, 1024),
    kind: nodeKind(node),
    category: node.kind,
    provenance: origin(node),
    origin: node.provenance,
    freshness: node.freshness,
    confidence: node.confidence,
    ...(node.path ? { source: source(node.path, node.line, node.endLine) } : {}),
    ...(node.language ? { language: node.language.slice(0, 128) } : {}),
    ...(node.summary ? { summary: node.summary.slice(0, 512) } : {}),
    ...(node.reason ? { reason: node.reason.slice(0, 220) } : {}),
    evidenceIds: [],
  };
}

function asGraphResult(
  scope: KnowledgeGraphScopeV1,
  op: KnowledgeGraphQueryOperation,
  page: ProjectIntelligenceGraph,
): KnowledgeGraphQueryOperationResultV1 {
  const evidence: KnowledgeGraphEvidenceV1[] = [];
  const edges = page.edges.map((e) => {
    const fingerprint = intelligenceHash([
      e.source,
      e.kind,
      e.target,
      e.path,
      e.line,
      page.revision,
    ]);
    const id = KnowledgeGraphEvidenceId.make("e:" + fingerprint);
    evidence.push({
      version: 1,
      scopeId: scope.scopeId,
      evidenceId: id,
      evidenceRevision: page.revision,
      kind:
        e.provenance === "semantic"
          ? "semantic"
          : e.kind === "co-changes-with"
            ? "co-change"
            : "source",
      source: source(e.path, e.line, e.endLine),
      confidence: e.confidence,
      fingerprint,
      ...(e.excerpt ? { excerpt: e.excerpt.slice(0, 320) } : {}),
    });
    return {
      version: 1 as const,
      scopeId: scope.scopeId,
      edgeId: KnowledgeGraphEdgeId.make("r:" + fingerprint),
      edgeRevision: page.revision,
      sourceNodeId: nodeId(e.source),
      targetNodeId: nodeId(e.target),
      kind: edgeKind(e),
      relation: e.kind,
      provenance: origin(e),
      origin: e.provenance,
      confidence: e.confidence,
      freshness: e.freshness,
      evidenceIds: [id],
    };
  });
  return {
    id: op.id,
    type: op.type,
    nodes: page.nodes.map((n) => asNode(scope, page.revision, n)),
    edges,
    evidence,
    ...(page.gaps.length ? { gaps: page.gaps.slice(0, 8).map((g) => g.slice(0, 240)) } : {}),
    truncated: page.truncated,
  };
}

function selectGraph(
  graph: ProjectIntelligenceGraph,
  op: KnowledgeGraphQueryOperation,
  input: ProjectIndexQueryInput,
): ProjectIntelligenceGraph {
  if (op.type === "search" && op.kinds?.length) {
    const allowed = new Set(op.kinds);
    return rankProjectIntelligence(
      { ...graph, nodes: graph.nodes.filter((n) => allowed.has(nodeKind(n))) },
      input,
    );
  }
  if (op.type !== "neighbors" && op.type !== "node" && op.type !== "path")
    return rankProjectIntelligence(graph, input);
  const nodes = new Map(graph.nodes.map((n) => [nodeId(n.id), n]));
  const start = nodes.get(op.type === "path" ? op.sourceNodeId : op.nodeId);
  const end = op.type === "path" ? nodes.get(op.targetNodeId) : undefined;
  const empty = { ...graph, nodes: [], edges: [] };
  if (!start || (op.type === "path" && !end)) return empty;
  if (op.type === "node") return { ...empty, nodes: [start] };
  const depth = op.type === "path" ? (op.maxDepth ?? 8) : op.depth;
  const ids = new Set([start.id]);
  let frontier = new Set(ids);
  const selected = new Set<ProjectIntelligenceEdge>();
  const prev = new Map<string, { parent: string; edge: ProjectIntelligenceEdge }>();
  const cap = op.type === "neighbors" ? (op.limit ?? 100) : 2048;
  let truncated = graph.truncated;
  for (let i = 0; i < depth && frontier.size && !ids.has(end?.id ?? ""); i++) {
    const next = new Set<string>();
    for (const e of graph.edges) {
      if (op.type === "neighbors" && op.kinds?.length && !op.kinds.includes(edgeKind(e))) continue;
      const forward = frontier.has(e.source) && (op.type === "path" || op.direction !== "incoming");
      const reverse = frontier.has(e.target) && (op.type === "path" || op.direction !== "outgoing");
      if (!forward && !reverse) continue;
      const to = forward ? e.target : e.source;
      if (!ids.has(to)) {
        if (ids.size >= cap) {
          truncated = true;
          continue;
        }
        ids.add(to);
        next.add(to);
        prev.set(to, { parent: forward ? e.source : e.target, edge: e });
      }
      if (op.type === "neighbors" && selected.size < 400) selected.add(e);
    }
    frontier = next;
  }
  if (end) {
    if (!ids.has(end.id))
      return {
        ...empty,
        truncated,
        gaps: ["No connecting path found within the requested depth."],
      };
    const path = [end.id];
    let current = end.id;
    while (current !== start.id) {
      const step = prev.get(current);
      if (!step) return empty;
      selected.add(step.edge);
      current = step.parent;
      path.push(current);
    }
    ids.clear();
    for (const id of path.reverse()) ids.add(id);
  }
  const edges = [...selected];
  return {
    ...graph,
    truncated,
    nodes: [...ids].flatMap((id) => nodes.get(nodeId(id)) ?? []),
    edges: end ? edges.reverse() : edges,
  };
}

const failure = (message: string) =>
  graphError({ operation: "query", code: "revision-gap", detail: message, retryable: true });
export const layer = Layer.effect(
  ProjectGraphProjection,
  Effect.gen(function* () {
    const service = yield* ProjectIntelligence;
    const read = (scope: KnowledgeGraphScopeV1, ref?: string, text?: string) =>
      service
        .published(resolvedScope(scope), ref, text)
        .pipe(Effect.mapError((error) => failure(error.message)));
    const query: ProjectGraphProjection["Service"]["query"] = Effect.fn(
      "ProjectGraphProjection.query",
    )(function* (scope, batch) {
      const results: KnowledgeGraphQueryOperationResultV1[] = [];
      let revision: number | undefined;
      for (const op of batch.queries) {
        const ref = "gitRef" in op ? op.gitRef : undefined;
        const text = "text" in op ? op.text : undefined;
        const snapshot = yield* read(
          scope,
          ref ?? (op.type === "changes" || op.type === "history" ? "HEAD" : undefined),
          text,
        );
        if (!snapshot) return;
        const graph = snapshot.graph;
        if (revision !== undefined && revision !== graph.revision)
          return yield* failure("The project index changed.");
        revision = graph.revision;
        const resolveId = (id: KnowledgeGraphNodeId) =>
          id.startsWith("project:") ? graph.nodes.find((n) => nodeId(n.id) === id)?.id : id;
        const entityId = "nodeId" in op && op.nodeId ? resolveId(op.nodeId) : undefined;
        const targetEntityId =
          "targetNodeId" in op && op.targetNodeId ? resolveId(op.targetNodeId) : undefined;
        const maxTokens = "maxTokens" in op ? (op.maxTokens ?? 6000) : 6000;
        const input: ProjectIndexQueryInput = {
          projectId: scope.projectId,
          operation:
            op.type === "node" || op.type === "neighbors"
              ? "entity"
              : op.type === "path"
                ? "trace"
                : op.type,
          ...(entityId ? { entityId } : {}),
          ...(targetEntityId ? { targetEntityId } : {}),
          ...(ref ? { gitRef: ref } : {}),
          ...(text ? { text } : {}),
          ...("cursor" in op && op.cursor ? { cursor: op.cursor } : {}),
          maxTokens,
          limit: ("limit" in op ? op.limit : undefined) ?? 100,
        };
        const ranked = selectGraph(graph, op, input);
        const page = yield* projectIntelligencePage(
          input,
          resolvedScope(scope).scope,
          ranked,
          undefined,
          (partial) =>
            partial.edges.length <= 100 &&
            Buffer.byteLength(JSON.stringify(asGraphResult(scope, op, partial))) <= maxTokens - 128,
        ).pipe(Effect.mapError((e) => failure(e.message)));
        const verified = yield* verifyPage(
          snapshot,
          scope.effectiveWorkspaceRoot,
          page.intelligence!,
          false,
        );
        results.push({
          ...asGraphResult(scope, op, verified),
          ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        });
      }
      return { version: 1 as const, scope, revision: revision ?? 0, results };
    });
    const snapshot: ProjectGraphProjection["Service"]["snapshot"] = Effect.fn(
      "ProjectGraphProjection.snapshot",
    )(function* (scope) {
      const full = yield* read(scope);
      if (!full) return;
      const graph = full.graph;
      const overview = rankProjectIntelligence(graph, {
        projectId: scope.projectId,
        operation: "overview",
      });
      const nodes = overview.nodes.slice(0, 100);
      const ids = new Set(nodes.map((n) => n.id));
      const edges = overview.edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .slice(0, 100);
      const data = asGraphResult(
        scope,
        { id: "overview", type: "overview" },
        { ...overview, nodes, edges },
      );
      const omittedNodeCount = Math.max(0, graph.nodes.length - nodes.length);
      return {
        version: 1 as const,
        type: "snapshot" as const,
        scope,
        revision: graph.revision,
        nodes: data.nodes,
        edges: data.edges,
        evidence: data.evidence,
        generatedAt: DateTime.formatIso(yield* DateTime.now),
        status: {
          version: 1 as const,
          scopeId: scope.scopeId,
          state: "ready" as const,
          revision: graph.revision,
          indexedFileCount: full.fingerprints.size,
          nodeCount: graph.nodes.length,
          edgeCount: graph.edges.length,
          evidenceCount: graph.edges.length,
          semanticQueueDepth: 0,
          truncated: {
            nodes: graph.truncated,
            eligibleFiles: false,
            visibleNodes: omittedNodeCount > 0,
            omittedFileCount: 0,
            omittedNodeCount,
          },
        },
      };
    });
    const nodeContent: ProjectGraphProjection["Service"]["nodeContent"] = Effect.fn(
      "ProjectGraphProjection.nodeContent",
    )(function* (scope, id) {
      const full = yield* read(scope);
      if (!full) return;
      const node = full.graph.nodes.find((n) => nodeId(n.id) === id);
      if (!node) return yield* failure("This project node is no longer available.");
      const path = node.path;
      const hash = path ? full.fingerprints.get(path) : undefined;
      const output = {
        version: 1 as const,
        scope,
        revision: full.graph.revision,
        node: asNode(scope, full.graph.revision, node),
      };
      if (!path || !hash) return { ...output, excerpts: [] };
      const contents = yield* Effect.tryPromise({
        try: (signal) =>
          readSourceUnit({
            root: scope.effectiveWorkspaceRoot,
            filePath: path,
            expectedHash: hash,
            signal,
          }),
        catch: () => failure("The file changed or is no longer accessible."),
      });
      const start = Math.max(0, (node.line ?? 1) - 5);
      const lines = contents.split(/\r?\n/u);
      const end = Math.min(start + 36, lines.length);
      const excerpt = redactKnowledgeGraphEvidenceExcerpt(lines.slice(start, end).join("\n"));
      return {
        ...output,
        excerpts: [
          {
            source: source(path, start + 1, end),
            fingerprint: hash,
            excerpt: excerpt.slice(0, 2000),
            truncated: start > 0 || end < lines.length || excerpt.length > 2000,
          },
        ],
      };
    });
    return ProjectGraphProjection.of({ query, snapshot, nodeContent });
  }),
);
