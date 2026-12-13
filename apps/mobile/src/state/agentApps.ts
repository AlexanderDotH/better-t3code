import { createAgentAppsEnvironmentAtoms } from "@t3tools/client-runtime/state/agent-apps";
import type { AgentAppSummary, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom } from "./server";

export const agentAppsEnvironment = createAgentAppsEnvironmentAtoms(connectionAtomRuntime);

export interface EnvironmentAgentApp {
  readonly environmentId: EnvironmentId;
  readonly app: AgentAppSummary;
}

const EMPTY_APPS: ReadonlyArray<EnvironmentAgentApp> = [];

const sameApps = (
  left: ReadonlyArray<EnvironmentAgentApp>,
  right: ReadonlyArray<EnvironmentAgentApp>,
) =>
  left.length === right.length &&
  left.every(
    (entry, index) =>
      entry.app === right[index]?.app && entry.environmentId === right[index]?.environmentId,
  );

/** Saved apps of every connected environment that offers them; others never subscribe. */
export const agentAppsAtom = Atom.make((get): ReadonlyArray<EnvironmentAgentApp> => {
  const apps: EnvironmentAgentApp[] = [];
  for (const [environmentId, config] of get(environmentServerConfigsAtom)) {
    if (config.environment.capabilities.agentAppsVersion === undefined) continue;
    const list = AsyncResult.getOrElse(
      get(agentAppsEnvironment.list({ environmentId, input: {} })),
      () => [],
    );
    for (const app of list) apps.push({ environmentId, app });
  }
  return apps.length === 0 ? EMPTY_APPS : apps;
}).pipe(Atom.withEquality(sameApps), Atom.withLabel("mobile-agent-apps"));

/** Whether the environment's app list has arrived, so a missing app reads as deleted. */
export const agentAppsListedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.agentAppsVersion === undefined) return false;
    return AsyncResult.isSuccess(get(agentAppsEnvironment.list({ environmentId, input: {} })));
  }),
);
