import { WS_METHODS, type ProjectKnowledgeGraphResult } from "@t3tools/contracts";
import { type Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "./runtime.ts";

const projectKey = (target: {
  readonly environmentId: string;
  readonly input: { readonly scope: { readonly projectId: string } };
}) => JSON.stringify([target.environmentId, target.input.scope.projectId]);

/** Every `projectKnowledge.*` RPC as a command. */
export function createProjectKnowledgeEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const mutation = { mode: "serial" as const, key: projectKey };

  return {
    find: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:find",
      tag: WS_METHODS.projectKnowledgeFind,
    }),
    place: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:place",
      tag: WS_METHODS.projectKnowledgePlace,
    }),
    map: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:map",
      tag: WS_METHODS.projectKnowledgeMap,
    }),
    graph: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:graph",
      tag: WS_METHODS.projectKnowledgeGraph,
    }),
    notes: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:notes",
      tag: WS_METHODS.projectKnowledgeNotes,
    }),
    saveNote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:save-note",
      tag: WS_METHODS.projectKnowledgeSaveNote,
      scheduler,
      concurrency: mutation,
    }),
    deleteNote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:project-knowledge:delete-note",
      tag: WS_METHODS.projectKnowledgeDeleteNote,
      scheduler,
      concurrency: mutation,
    }),
  } as const;
}

/** Neighbours in the returned slice only. Direction stays on the edge for import evidence. */
export function knowledgeNeighbours(graph: ProjectKnowledgeGraphResult, id: string) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  return graph.edges.flatMap((edge) => {
    const incoming = edge.target === id;
    if (!incoming && edge.source !== id) return [];
    const other = nodes.get(incoming ? edge.source : edge.target);
    const file = nodes.get(edge.kind === "import" ? edge.source : edge.target);
    return other ? [{ other, file: file?.path, edge, incoming }] : [];
  });
}

/** Shortest association, traversable both ways. This does not imply execution order. */
export function knowledgePath(graph: ProjectKnowledgeGraphResult, start: string, end: string) {
  const paths = new Map<string, string[]>([[start, [start]]]);
  for (const [id, route] of paths) {
    if (id === end) return route;
    for (const { other } of knowledgeNeighbours(graph, id)) {
      if (!paths.has(other.id)) paths.set(other.id, [...route, other.id]);
    }
  }
  return [];
}
