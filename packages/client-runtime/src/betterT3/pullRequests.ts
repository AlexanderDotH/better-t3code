import { Atom } from "effect/reactivity";
import { WS_METHODS } from "@t3tools/contracts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "../state/runtime.ts";

export function betterT3PullRequestAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    checkLog: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:pull-requests:check-log",
      tag: WS_METHODS.pullRequestsCheckLog,
      staleTimeMs: 0,
      idleTtlMs: 0,
    }),
  };
}
