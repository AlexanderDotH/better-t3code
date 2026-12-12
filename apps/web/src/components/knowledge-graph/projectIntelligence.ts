import {
  type ProjectContextInput,
  type ProjectIntelligenceEdge,
  type ProjectIntelligenceGraph,
  type ProjectIntelligenceNode,
  type ProjectIntelligenceRelation,
} from "@t3tools/contracts";

export type Perspective =
  | "architecture"
  | "feature"
  | "overview"
  | "trace"
  | "impact"
  | "tests"
  | "history"
  | "changes"
  | "task";
export interface GraphLocation {
  readonly view: Perspective;
  readonly query: string;
  readonly ref: string;
  readonly selected?: string | undefined;
  readonly focus?: string | undefined;
  readonly target?: string | undefined;
  readonly references?: boolean | undefined;
  readonly cursor?: string | undefined;
}

export const initialLocation: GraphLocation = { view: "architecture", query: "", ref: "" };
export function graphRequest(
  location: GraphLocation,
  task: string,
  light: boolean,
): ProjectContextInput {
  const { view, query, ref, focus, target, references, cursor } = location;
  const text = (query || (view === "task" ? task : "")).trim().slice(0, 8000);
  const operation =
    light || (view === "task" && !text) || (view === "impact" && !focus)
      ? text
        ? "search"
        : "overview"
      : references && focus
        ? "callers"
        : view === "overview" && text
          ? "search"
          : view;
  return {
    operation,
    includeGraph: true,
    includeStale: true,
    maxTokens: 6000,
    ...(text ? { text } : {}),
    ...(focus ? { entityId: focus } : {}),
    ...(view === "trace" && target ? { targetEntityId: target } : {}),
    ...(view === "changes" && ref ? { gitRef: ref } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

export interface GraphFilters {
  language: string;
  relationship: string;
  confidence: number;
  freshness: string;
  isolated: boolean;
}
export const initialFilters: GraphFilters = {
  language: "",
  relationship: "",
  confidence: 0,
  freshness: "",
  isolated: false,
};

export function visibleGraph(
  graph: ProjectIntelligenceGraph,
  selected: string | undefined,
  filters: GraphFilters,
  collapsed: ReadonlySet<string>,
) {
  const passes = (item: Pick<ProjectIntelligenceNode, "confidence" | "freshness">) =>
    item.confidence >= filters.confidence &&
    (!filters.freshness || item.freshness === filters.freshness);
  const allowed = graph.edges.filter(
    (edge) =>
      passes(edge) &&
      (!filters.relationship || filters.relationship === edge.kind) &&
      (!filters.isolated || !selected || edge.source === selected || edge.target === selected),
  );
  const neighbors = new Set(allowed.flatMap((edge) => [edge.source, edge.target]));
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.kind !== "contains" && edge.kind !== "declares") continue;
    const ids = children.get(edge.source) ?? [];
    ids.push(edge.target);
    children.set(edge.source, ids);
  }
  const hidden = new Set<string>();
  const queue = [...collapsed];
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]!) ?? []) {
      if (hidden.has(child)) continue;
      hidden.add(child);
      queue.push(child);
    }
  }
  const nodes = graph.nodes.filter(
    (node) =>
      !hidden.has(node.id) &&
      passes(node) &&
      (!filters.language || node.language === filters.language) &&
      ((!filters.relationship && !(filters.isolated && selected)) ||
        neighbors.has(node.id) ||
        node.id === selected),
  );
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes,
    edges: allowed.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    children,
  };
}

export function tracePath(edges: readonly ProjectIntelligenceEdge[], from?: string, to?: string) {
  if (!from || !to || from === to) return new Set<ProjectIntelligenceEdge>();
  const outgoing = new Map<string, ProjectIntelligenceEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }
  const visited = new Map<string, ProjectIntelligenceEdge>();
  const queue = [from];
  for (let i = 0; i < queue.length && !visited.has(to); i++) {
    for (const edge of outgoing.get(queue[i]!) ?? []) {
      if (edge.target === from || visited.has(edge.target)) continue;
      visited.set(edge.target, edge);
      queue.push(edge.target);
    }
  }
  const result = new Set<ProjectIntelligenceEdge>();
  for (let edge = visited.get(to); edge; edge = visited.get(edge.source)) result.add(edge);
  return result;
}

export function sourceLabel(node: Pick<ProjectIntelligenceNode, "path" | "line" | "endLine">) {
  return [
    node.path,
    node.line &&
      (node.endLine && node.endLine !== node.line ? node.line + "–" + node.endLine : node.line),
  ]
    .filter(Boolean)
    .join(":");
}

export function contextReference(
  node: ProjectIntelligenceNode,
  edges: readonly ProjectIntelligenceEdge[],
) {
  const source = sourceLabel(node);
  return [
    node.label,
    source,
    node.summary?.slice(0, 600),
    ...edges.slice(0, 4).map((edge) => edge.kind + " · " + sourceLabel(edge)),
  ]
    .filter(Boolean)
    .join("\n");
}

export function distinct(values: readonly (string | undefined)[]) {
  return [...new Set(values.filter((value): value is string => !!value))].sort();
}

export const dependencies: ReadonlySet<ProjectIntelligenceRelation> = new Set([
  "imports",
  "depends-on",
  "uses",
  "implements",
  "extends",
  "invokes-rpc",
  "configured-by",
]);
