import {
  createProjectIndexController,
  type ProjectIndexClientApi,
} from "@t3tools/client-runtime/project-indexing";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  WS_METHODS,
  type EnvironmentId,
  type ProjectIndexScopeInput,
  type ProjectIndexStreamEvent,
} from "@t3tools/contracts";
import { connectionAtomRuntime } from "../connection/runtime.ts";
import { appAtomRegistry } from "./registry.ts";

const events = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexSubscribe,
  label: "nitro:project-index:events",
  idleTtlMs: 0,
});
const getStatus = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexGetStatus,
  label: "nitro:project-index:status",
});
const getSettings = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexGetSettings,
  label: "nitro:project-index:settings",
});
const update = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexUpdateSettings,
  label: "nitro:project-index:save",
});
const start = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexStart,
  label: "nitro:project-index:start",
});
const control = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexControl,
  label: "nitro:project-index:control",
});
const query = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexQuery,
  label: "nitro:project-index:query",
});
const checkModel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.projectIndexCheckModel,
  label: "nitro:project-index:check-model",
});

export function nitroProjectIndex(environmentId: EnvironmentId, scope: ProjectIndexScopeInput) {
  const run = async <I, V, E>(
    command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, V, E>,
    input: I,
  ) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      command,
      { environmentId, input },
      { reportFailure: false },
    );
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
  const api: ProjectIndexClientApi = {
    getSettings: (input) => run(getSettings, input),
    getStatus: (input) => run(getStatus, input),
    updateSettings: (input) => run(update, input),
    start: (input) => run(start, input),
    control: (input) => run(control, input),
    query: (input) => run(query, input),
    checkModel: (input) => run(checkModel, input),
    subscribe: (input, listener) => {
      let last: ProjectIndexStreamEvent | undefined;
      return appAtomRegistry.subscribe(
        events({ environmentId, input }),
        (result) => {
          if (result._tag !== "Success" || result.value === last) return;
          last = result.value;
          listener(result.value);
        },
        { immediate: true },
      );
    },
  };
  return createProjectIndexController({ scope, api });
}
