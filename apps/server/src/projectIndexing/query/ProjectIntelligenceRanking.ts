import type {
  ProjectIndexQueryInput,
  ProjectIntelligenceEdge,
  ProjectIntelligenceGraph,
  ProjectIntelligenceNode,
  ProjectIntelligenceRelation,
} from "@t3tools/contracts";

import { isWithinWorkspaceContextScopes } from "../../workspace/WorkspaceContextPathPolicy.ts";
import { stableId } from "../extraction/source.ts";
import { searchTerms } from "../persistence/KnowledgeSearch.ts";
import { isSafeProjectSourcePath } from "../privacy/WorkspacePrivacy.ts";
import { applicableAgentRuleFiles } from "./ProjectContextRules.ts";

type Node = ProjectIntelligenceNode;
type Edge = ProjectIntelligenceEdge;
type Operation = ProjectIndexQueryInput["operation"];
type Rank = { score: number; reason: string };

const MAX_TRAVERSAL_NODES = 2048;
const TRACE_DEPTH = 8;
const FLOW = new Set<ProjectIntelligenceRelation>([
  "calls",
  "renders",
  "handles-event",
  "invokes-rpc",
  "reads-state",
  "writes-state",
  "persists-to",
  "implements",
  "uses",
  "declares",
]);
const ARCHITECTURE = new Set([
  "repository",
  "architecture",
  "package",
  "feature",
  "rpc",
  "storage",
]);
const CONVENTIONS = new Set(["rule", "configuration", "documentation"]);
const TESTS = new Set(["test", "coverage"]);

function matchNode(node: Node, query: string, terms: readonly string[], semantic: number): Rank {
  const label = node.label.toLowerCase();
  const path = node.path?.toLowerCase() ?? "";
  if (query && (label === query || path === query || node.id.toLowerCase() === query))
    return { score: 1000, reason: "Exact name or path" };
  const feature = node.feature?.toLowerCase() ?? "";
  const summary = node.summary?.slice(0, 1024).toLowerCase() ?? "";
  const hits: string[] = [];
  let score = 0;
  for (const term of terms) {
    const weight = label.includes(term)
      ? 12
      : path.includes(term)
        ? 7
        : feature.includes(term)
          ? 5
          : summary.includes(term)
            ? 3
            : 0;
    if (weight > 0) {
      hits.push(term);
      score += weight;
    }
  }
  if (hits.length) score += hits.length * Math.min(5, hits.length);
  const reasons = hits.length ? [`Matches ${hits.slice(0, 5).join(", ")}`] : [];
  if (semantic > 0) {
    score += Math.min(1, semantic) * 28;
    reasons.push(node.reason?.slice(0, 180) || "Semantic match");
  }
  return { score, reason: reasons.join(" · ") };
}

function overviewRank(operation: Operation, node: Node): Rank | undefined {
  switch (operation) {
    case "tests":
      return TESTS.has(node.kind)
        ? { score: 4, reason: node.kind === "test" ? "Project test" : "Recorded coverage" }
        : undefined;
    case "changes":
      return node.changed ? { score: 4, reason: "Changed in this checkout" } : undefined;
    case "history":
      return node.kind === "commit" ? { score: 4, reason: "Git commit" } : undefined;
    case "conventions":
      if (node.path?.match(/(^|\/)AGENTS\.md$/u))
        return { score: 10, reason: "Original repository instructions" };
      return CONVENTIONS.has(node.kind) ? { score: 4, reason: "Project conventions" } : undefined;
    case "gaps":
      if (node.kind === "gap") return { score: 2, reason: "Index coverage gap" };
      return node.freshness !== "current"
        ? { score: 1, reason: "Source needs verification" }
        : undefined;
    case "feature":
      if (node.kind === "feature") return { score: 10, reason: "Project feature" };
      if (node.feature) return { score: 5, reason: node.feature };
      break;
    case "architecture":
      if (ARCHITECTURE.has(node.kind)) return { score: 10, reason: "Architecture and boundaries" };
      break;
    case "trace":
      if (node.kind === "rpc" || node.kind === "event")
        return { score: 10, reason: "Operation entry point" };
      break;
    default:
      break;
  }
  return {
    score: node.kind === "repository" ? 3 : node.kind === "directory" ? 2 : 1,
    reason: "Project structure",
  };
}

function edgeAllowed(operation: Operation, edge: Edge) {
  switch (operation) {
    case "tests":
      return (
        isPerspectiveEdge(operation, edge) ||
        edge.kind === "declares" ||
        (edge.kind === "configured-by" && edge.target.endsWith("package.json"))
      );
    case "conventions":
    case "history":
      return isPerspectiveEdge(operation, edge) || edge.kind === "declares";
    case "trace":
      return FLOW.has(edge.kind);
    case "callees":
    case "callers":
      return edge.kind === "calls";
    case "impact":
      return (
        edge.kind !== "co-changes-with" && edge.kind !== "relates-to" && edge.kind !== "contains"
      );
    default:
      return true;
  }
}

function nextHop(operation: Operation, edge: Edge, id: string) {
  const outgoing = id === edge.source;
  if (operation === "tests" && edge.kind === "configured-by" && !outgoing) return undefined;
  if (operation === "trace" || operation === "callees") return outgoing ? edge.target : undefined;
  if (operation === "callers") return outgoing ? undefined : edge.source;
  if (operation === "impact") {
    if (!outgoing) return edge.source;
    return edge.kind === "tested-by" || edge.kind === "declares" ? edge.target : undefined;
  }
  return outgoing ? edge.target : edge.source;
}

function isPerspectiveEdge(operation: Operation, edge: Edge) {
  if (operation === "tests")
    return (
      edge.kind === "tested-by" ||
      (edge.kind === "uses" &&
        /^(?:.*\/)?package\.json$/u.test(edge.path) &&
        /^architecture:(?:test|check|verify)\b/u.test(edge.target))
    );
  if (operation === "conventions")
    return edge.kind === "documents" || edge.kind === "configured-by";
  if (operation === "history")
    return (
      edge.kind === "co-changes-with" ||
      (edge.kind === "relates-to" && edge.source.startsWith("commit:"))
    );
  return false;
}

function tracePath(from: string, to: string, adjacent: ReadonlyMap<string, Edge[]>) {
  const queue = [from];
  const previous = new Map<string, Edge>();
  let truncated = false;
  for (
    let depth = 0, index = 0;
    index < queue.length && depth < TRACE_DEPTH && !previous.has(to);
    depth++
  ) {
    const stop = queue.length;
    for (; index < stop; index++) {
      for (const edge of adjacent.get(queue[index]!) ?? []) {
        if (edge.source !== queue[index] || edge.target === from || previous.has(edge.target))
          continue;
        if (queue.length >= MAX_TRAVERSAL_NODES) return { edges: [], truncated: true };
        previous.set(edge.target, edge);
        queue.push(edge.target);
      }
    }
    truncated = depth + 1 === TRACE_DEPTH && queue.length > stop;
  }
  const edges: Edge[] = [];
  for (let next = to; next !== from;) {
    const edge = previous.get(next);
    if (!edge) return { edges: [], truncated };
    edges.push(edge);
    next = edge.source;
  }
  return { edges: edges.reverse(), truncated: false };
}

/** Resolve relevance before the shared wire budget and continuation cursor are applied. */
export function rankProjectIntelligence(
  graph: ProjectIntelligenceGraph,
  input: ProjectIndexQueryInput,
  semanticScores?: ReadonlyMap<string, number>,
): ProjectIntelligenceGraph {
  const { operation, entityId, scopes } = input;
  const scoped = scopes?.length && !scopes.includes(".");
  const inScope = (path?: string) =>
    !scoped || (!!path && isWithinWorkspaceContextScopes(path, scopes));
  const paths = new Map<string, boolean>();
  const safe = (path: string) => {
    const previous = paths.get(path);
    if (previous !== undefined) return previous;
    const valid = isSafeProjectSourcePath(path);
    paths.set(path, valid);
    return valid;
  };
  const nodes = new Map<string, Node>();
  for (const node of graph.nodes) {
    if (node.path && !safe(node.path)) continue;
    if (node.freshness === "stale" && !input.includeStale) continue;
    if (operation !== "task" && !inScope(node.path)) continue;
    nodes.set(node.id, node);
  }
  const gaps = scoped || operation === "gaps" ? [] : [...graph.gaps];
  const empty = (reason: string): ProjectIntelligenceGraph => ({
    ...graph,
    nodes: [],
    edges: [],
    gaps: [reason, ...gaps],
  });
  const anchor = entityId ? nodes.get(entityId) : undefined;
  if (entityId && (!anchor || !inScope(anchor.path)))
    return empty("The selected source is missing, stale or outside this scope.");
  if (operation === "gaps") {
    // Keep the summary for older readers. Nodes also take part in normal cursor pagination.
    for (const gap of graph.gaps) {
      const path = gap.split(" · ", 1)[0];
      const source = path && nodes.has("file:" + path) ? path : undefined;
      if (!inScope(source) || (anchor && (!source || anchor.path !== source))) continue;
      if (input.text && !gap.toLowerCase().includes(input.text.trim().toLowerCase())) continue;
      gaps.push(gap);
      const id = stableId("gap", gap);
      nodes.set(id, {
        id,
        kind: "gap",
        label: gap,
        provenance: "static",
        freshness: "current",
        confidence: 1,
        ...(source ? { path: source } : {}),
      });
    }
  }
  const phrase = input.text?.trim() || (operation === "similar" ? anchor?.label : "") || "";
  const text = phrase.toLowerCase();
  const tokens = searchTerms(phrase)?.terms ?? [];
  const terms = tokens.some((term) => term.length >= 3)
    ? tokens.filter((term) => term.length >= 3 || /\d/u.test(term))
    : tokens;
  const matches = new Map<string, Rank>();
  const rank = (id: string, score: number, reason: string) => {
    if (score > (matches.get(id)?.score ?? 0)) matches.set(id, { score, reason });
  };
  const selected = !!(entityId || text);
  const references = new Set(input.referenceIds);
  const signals = new Set<string>();
  for (const node of nodes.values()) {
    if (!inScope(node.path)) continue;
    if (entityId === node.id) rank(node.id, 10000, "Selected source");
    if (operation === "gaps" && selected && node.kind !== "gap") continue;
    if (references.has(node.id)) rank(node.id, 2000, "Referenced by the conversation");
    if (!selected || operation === "gaps") {
      const initial = overviewRank(operation, node);
      if (initial) rank(node.id, initial.score, initial.reason);
    } else if (
      text &&
      (!entityId || operation === "similar") &&
      (operation !== "changes" || node.changed)
    ) {
      const hit = matchNode(node, text, terms, semanticScores?.get(node.id) ?? node.score ?? 0);
      if (hit.score > 0) {
        const boost =
          node.kind === "directory"
            ? 0.5
            : operation === "task" &&
                node.kind === "test" &&
                !terms.some((term) => term.startsWith("test"))
              ? 0.65
              : node.kind === "symbol"
                ? 1.1
                : 1;
        rank(node.id, hit.score * boost, hit.reason);
      }
    }
    if (
      (operation === "changes" && node.changed) ||
      (operation === "tests" && TESTS.has(node.kind)) ||
      (operation === "history" && node.kind === "commit") ||
      (operation === "conventions" && CONVENTIONS.has(node.kind))
    )
      signals.add(node.id);
  }

  const edges: Edge[] = [];
  const adjacent = new Map<string, Edge[]>();
  const connect = (id: string, edge: Edge) => {
    const list = adjacent.get(id);
    if (list) list.push(edge);
    else adjacent.set(id, [edge]);
  };
  for (const edge of operation === "gaps" ? [] : graph.edges) {
    if (
      !nodes.has(edge.source) ||
      !nodes.has(edge.target) ||
      !safe(edge.path) ||
      (edge.freshness === "stale" && !input.includeStale) ||
      (operation !== "task" && !inScope(edge.path)) ||
      !edgeAllowed(operation, edge)
    )
      continue;
    edges.push(edge);
    if (isPerspectiveEdge(operation, edge)) {
      if (operation === "history" || operation === "conventions") signals.add(edge.source);
      if (operation !== "conventions" || edge.kind === "configured-by") signals.add(edge.target);
      if (!selected) {
        rank(edge.source, 2, edge.kind);
        rank(edge.target, 2, edge.kind);
      }
    }
    if (text && !entityId && operation !== "changes" && edge.excerpt && inScope(edge.path)) {
      const excerpt = edge.excerpt.toLowerCase();
      const matched = terms.filter((term) => excerpt.includes(term));
      if (matched.length) {
        const score = Math.min(7, matched.length) * 6;
        for (const id of [edge.source, edge.target]) {
          if (inScope(nodes.get(id)?.path))
            rank(id, score, `${edge.kind} at ${edge.path}:${edge.line}`);
        }
      }
    }
  }

  const compare = (a: string, b: string) =>
    (matches.get(b)?.score ?? 0) - (matches.get(a)?.score ?? 0) || a.localeCompare(b);
  const seeds = [...matches.keys()].sort(compare);
  const depth =
    operation === "trace"
      ? TRACE_DEPTH
      : operation === "impact"
        ? 4
        : operation === "tests" || operation === "conventions" || operation === "history"
          ? 2
          : 1;
  const origins = new Set(seeds.slice(0, 16));
  if (origins.size && (selected || operation === "changes")) {
    // One-hop searches need adjacency only for their strongest matches, even in a large checkout.
    for (const edge of edges) {
      if (depth > 1 || origins.has(edge.source)) connect(edge.source, edge);
      if (depth > 1 || origins.has(edge.target)) connect(edge.target, edge);
    }
  }
  if (operation === "trace" && input.targetEntityId) {
    const source = seeds[0];
    const target = input.targetEntityId;
    if (!source || !nodes.has(target))
      return empty("Select an available source and destination for the trace.");
    const path = tracePath(source, target, adjacent);
    if (!path.edges.length && source !== target)
      return {
        ...empty(
          path.truncated
            ? "The trace reached its traversal limit."
            : "No directed path was found in the indexed relationships.",
        ),
        truncated: graph.truncated || path.truncated,
      };
    return {
      ...graph,
      nodes: [source, ...path.edges.map((edge) => edge.target)].map((id, i) => ({
        ...nodes.get(id)!,
        reason: i === 0 ? "Trace origin" : path.edges[i - 1]!.kind,
      })),
      edges: path.edges,
      gaps,
    };
  }
  let truncated = graph.truncated;
  if (selected || operation === "changes") {
    let frontier = [...origins];
    const visited = new Set(frontier);
    for (let level = 1; level <= depth && frontier.length; level++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const edge of adjacent.get(id) ?? []) {
          const candidate = nextHop(operation, edge, id);
          if (!candidate || visited.has(candidate)) continue;
          if (edge.kind === "contains" && operation !== "entity" && operation !== "feature")
            continue;
          if (visited.size >= MAX_TRAVERSAL_NODES) {
            truncated = true;
            break;
          }
          visited.add(candidate);
          next.push(candidate);
          const base = edge.kind === "co-changes-with" || edge.kind === "relates-to" ? 0.2 : 0.56;
          const weight = signals.has(candidate) ? 0.88 : base;
          const sourceScore = matches.get(id)?.score ?? 1;
          rank(
            candidate,
            (operation === "similar" || references.has(id)
              ? Math.min(sourceScore, 15)
              : sourceScore) *
              weight *
              Math.max(0.1, edge.confidence),
            `${edge.kind} · ${edge.path}:${edge.line}`,
          );
        }
      }
      frontier = next;
    }
  }

  if (operation === "conventions" || operation === "task") {
    const rules = new Set(
      seeds.slice(0, 8).flatMap((id) => {
        const path = nodes.get(id)?.path;
        return path ? applicableAgentRuleFiles(path) : [];
      }),
    );
    for (const node of nodes.values()) {
      if (node.path && rules.has(node.path) && (operation !== "task" || node.kind === "rule")) {
        rank(node.id, operation === "conventions" ? 9500 : 1, "Applicable original instructions");
      }
    }
  }

  const ids = [...matches.keys()].sort(compare);
  if ((operation === "task" || operation === "similar") && selected && !references.size) {
    // A module's declaration, file and nested symbols can otherwise fill the entire first page.
    const seen = new Set<string>();
    for (let i = 0; i < ids.length && seen.size < 3; i++) {
      const id = ids[i]!;
      const candidate = nodes.get(id);
      const path = candidate?.path;
      if (!path || candidate.kind === "directory" || seen.has(path)) continue;
      if (i !== seen.size) {
        ids.splice(i, 1);
        ids.splice(seen.size, 0, id);
      }
      seen.add(path);
    }
  }
  const positions = new Map(ids.map((id, index) => [id, index]));
  const priority = (edge: Edge) =>
    Math.max(positions.get(edge.source)!, positions.get(edge.target)!);
  return {
    ...graph,
    nodes: ids.map((id) => ({ ...nodes.get(id)!, reason: matches.get(id)!.reason })),
    edges: edges
      .filter((edge) => matches.has(edge.source) && matches.has(edge.target))
      .sort((a, b) => priority(a) - priority(b) || b.confidence - a.confidence),
    gaps,
    truncated,
  };
}
