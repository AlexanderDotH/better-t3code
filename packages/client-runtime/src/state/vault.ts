import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createOnePasswordVaultEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const status = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:one-password-vault:status",
    tag: WS_METHODS.vaultSubscribeStatus,
  });
  const loadedAt = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const current = AsyncResult.getOrElse(get(status({ environmentId, input: {} })), () => null);
      return current?.state === "ready" ? current.loadedAt : null;
    }).pipe(Atom.withLabel(`environment-data:one-password-vault:loaded-at:${environmentId}`)),
  );
  return {
    status,
    // Results come from the items loaded at `loadedAt`, so a finished load or reload re-runs them.
    search: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:one-password-vault:search",
      tag: WS_METHODS.vaultSearch,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
      refreshTrigger: ({ environmentId }) => loadedAt(environmentId),
    }),
    // The first read of an item runs `op` on the host, so it is a command, not a cached query.
    readItem: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:one-password-vault:read-item",
      tag: WS_METHODS.vaultReadItem,
    }),
    // The plaintext belongs to the caller alone: no caching, refresh, or retry here.
    reveal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:one-password-vault:reveal",
      tag: WS_METHODS.vaultReveal,
    }),
    reload: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:one-password-vault:reload",
      tag: WS_METHODS.vaultReload,
      concurrency: { mode: "singleFlight", key: ({ environmentId }) => environmentId },
    }),
  };
}
