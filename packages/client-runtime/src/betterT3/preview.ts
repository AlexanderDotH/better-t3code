import type { Atom } from "effect/reactivity";
import { WS_METHODS } from "@t3tools/contracts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { type AtomCommandScheduler, createEnvironmentRpcCommand } from "../state/runtime.ts";

export function betterT3PreviewAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  lifecycle: {
    readonly scheduler: AtomCommandScheduler;
    readonly concurrency: {
      readonly mode: "serial";
      readonly key: (target: { environmentId: string; input: { threadId: string } }) => string;
    };
  },
) {
  return {
    pickElementAt: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:preview:pick-element-at",
      tag: WS_METHODS.previewPickElementAt,
    }),
    navigate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:preview:navigate",
      tag: WS_METHODS.previewNavigate,
      ...lifecycle,
    }),
  };
}
