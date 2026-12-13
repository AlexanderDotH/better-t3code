import { createProjectKnowledgeEnvironmentAtoms } from "@t3tools/client-runtime/state/project-knowledge";

import { connectionAtomRuntime } from "../connection/runtime";

export const projectKnowledgeEnvironment =
  createProjectKnowledgeEnvironmentAtoms(connectionAtomRuntime);
