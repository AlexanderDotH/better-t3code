// @effect-diagnostics nodeBuiltinImport:off -- Cursor identity binds a bounded page to an immutable local revision.
import * as NodeCrypto from "node:crypto";
import type {
  KnowledgeGraphQueryBatchInput,
  KnowledgeGraphQueryOperation,
  KnowledgeGraphQueryOperationResultV1,
  KnowledgeGraphQueryResultV1,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { encodeProjectIndexJson } from "../../projectIndexing/runtime/ProjectIndexingErrors.ts";
import { graphError } from "./KnowledgeGraphRuntimeService.ts";

function advanced(query: KnowledgeGraphQueryOperation) {
  switch (query.type) {
    case "overview":
    case "search":
    case "node":
    case "neighbors":
    case "path":
      return undefined;
    default:
      return query;
  }
}

/** Lightweight results are candidates. Never silently report a lexical match as measured coverage or impact. */
export function localGraphRequest(
  request: KnowledgeGraphQueryBatchInput,
): KnowledgeGraphQueryBatchInput {
  return {
    queries: request.queries.map((operation): KnowledgeGraphQueryOperation => {
      const q = advanced(operation);
      if (!q) return operation;
      const { id, nodeId, targetNodeId, text } = q;
      if (nodeId && targetNodeId && q.type === "trace")
        return { id, type: "path", sourceNodeId: nodeId, targetNodeId };
      if (nodeId)
        return {
          id,
          type: "neighbors",
          nodeId,
          direction: q.type === "impact" ? "incoming" : "both",
          depth: 1,
        };
      if (text) return { id, type: "search", text: text.slice(0, 1000) };
      return { id, type: "overview" };
    }),
  };
}

const bytes = (value: unknown) =>
  new TextEncoder().encode(encodeProjectIndexJson(value)).byteLength;

export const localGraphResponse = Effect.fn("KnowledgeGraphRuntime.localGraphResponse")(function* (
  request: KnowledgeGraphQueryBatchInput,
  result: KnowledgeGraphQueryResultV1,
  agent: boolean,
) {
  if (!agent && !request.queries.some(advanced)) return result;
  const budget = Math.min(24_000, ...request.queries.map((q) => advanced(q)?.maxTokens ?? 6_000));
  const results: KnowledgeGraphQueryOperationResultV1[] = [];
  const page = { ...result, results };
  const remaining = budget - bytes(page) - request.queries.length;
  for (const [index, raw] of result.results.entries()) {
    const operation = request.queries[index]!;
    const q = advanced(operation);
    const out: KnowledgeGraphQueryOperationResultV1 = {
      id: raw.id,
      type: operation.type,
      nodes: [],
      edges: [],
      evidence: [],
      truncated: raw.truncated,
      ...(q
        ? { gaps: ["Lightweight graph. Only local structure and static references are available."] }
        : {}),
    };
    const nodes = [...out.nodes];
    const edges = [...out.edges];
    const evidence = [...out.evidence];
    let start = 0;
    const identity = q
      ? NodeCrypto.createHash("sha256")
          .update(
            encodeProjectIndexJson([
              result.scope.scopeId,
              result.revision,
              q.type,
              q.nodeId,
              q.targetNodeId,
              q.text,
              q.gitRef,
            ]),
          )
          .digest("hex")
          .slice(0, 24)
      : "";
    if (q?.cursor) {
      const match = /^kg:(\w{24}):(\d+)$/u.exec(q.cursor);
      if (!match || match[1] !== identity || Number(match[2]) >= raw.nodes.length)
        return yield* graphError({
          operation: "query",
          code: "revision-gap",
          scopeId: result.scope.scopeId,
          retryable: true,
          detail: "The graph cursor is no longer valid. Restart the query.",
        });
      start = Number(match[2]);
    }
    let left = Math.floor(remaining / result.results.length) - bytes(out) - (q ? 68 : 0);
    const take = (value: unknown) => {
      const cost = bytes(value) + 1;
      if (cost > left) return false;
      left -= cost;
      return true;
    };
    let next = start;
    let truncated = raw.truncated;
    for (; next < raw.nodes.length && nodes.length < (q?.limit ?? 100); next++) {
      const node = raw.nodes[next]!;
      if (!take(node)) {
        if (nodes.length > 0) break;
        truncated = true;
        continue;
      }
      nodes.push(node);
    }
    const ids = new Set(nodes.map((node) => node.nodeId));
    for (const edge of raw.edges) {
      if (ids.has(edge.sourceNodeId) && ids.has(edge.targetNodeId) && take(edge)) edges.push(edge);
      else truncated = true;
    }
    const refs = new Set([...nodes, ...edges].flatMap((item) => item.evidenceIds));
    for (const item of raw.evidence) {
      if (!refs.has(item.evidenceId)) continue;
      const { excerpt, ...compact } = item;
      const source =
        excerpt && item.source?.startLine && item.kind !== "source"
          ? { ...compact, excerpt: excerpt.slice(0, 240) }
          : compact;
      if (take(source)) evidence.push(source);
      else truncated = true;
    }
    results.push({
      ...out,
      nodes,
      edges,
      evidence,
      truncated: truncated || next < raw.nodes.length,
      ...(q && next < raw.nodes.length ? { nextCursor: "kg:" + identity + ":" + next } : {}),
    });
  }
  if (bytes(page) > budget)
    return yield* graphError({
      operation: "query",
      code: "unsupported",
      scopeId: result.scope.scopeId,
      retryable: false,
      detail: "Increase the budget or split the query batch.",
    });
  return page;
});
