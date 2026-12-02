import { createOnePasswordVaultEnvironmentAtoms } from "@t3tools/client-runtime/state/vault";

import { connectionAtomRuntime } from "../connection/runtime";

export const onePasswordVaultEnvironment =
  createOnePasswordVaultEnvironmentAtoms(connectionAtomRuntime);
