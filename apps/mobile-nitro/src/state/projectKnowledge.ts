import { createProjectKnowledgeEnvironmentAtoms } from "@t3tools/client-runtime/state/project-knowledge";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** Project knowledge commands, as apps/mobile sends them. */
export const projectKnowledgeEnvironment =
  createProjectKnowledgeEnvironmentAtoms(connectionAtomRuntime);

// The shared commands run once per call; the screen reads through cached queries so returning to
// a folder or a search shows the last answer while it refreshes.
const query = { staleTimeMs: 10_000, idleTtlMs: 60_000 } as const;

export const projectKnowledgeQueries = {
  find: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "nitro:project-knowledge:find",
    tag: WS_METHODS.projectKnowledgeFind,
    ...query,
  }),
  map: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "nitro:project-knowledge:map",
    tag: WS_METHODS.projectKnowledgeMap,
    ...query,
  }),
  graph: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "nitro:project-knowledge:graph",
    tag: WS_METHODS.projectKnowledgeGraph,
    ...query,
  }),
  notes: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "nitro:project-knowledge:notes",
    tag: WS_METHODS.projectKnowledgeNotes,
    staleTimeMs: 0,
    idleTtlMs: query.idleTtlMs,
  }),
} as const;
