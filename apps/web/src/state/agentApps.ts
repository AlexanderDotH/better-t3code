import { createAgentAppsEnvironmentAtoms } from "@t3tools/client-runtime/state/agent-apps";
import { AGENT_APP_ZIP_VERSION } from "@t3tools/shared/agentUiTools";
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
export const agentAppCatalogAtom = Atom.make((get) => {
  let pending = false;
  const failed: EnvironmentId[] = [];
  const apps: EnvironmentAgentApp[] = [];
  for (const [environmentId, config] of get(environmentServerConfigsAtom)) {
    if (config.environment.capabilities.agentAppsVersion === undefined) continue;
    const result = get(agentAppsEnvironment.list({ environmentId, input: {} }));
    if (AsyncResult.isInitial(result)) pending = true;
    if (AsyncResult.isFailure(result)) failed.push(environmentId);
    const list = AsyncResult.getOrElse(result, () => []);
    for (const app of list) apps.push({ environmentId, app });
  }
  return { apps: apps.length === 0 ? EMPTY_APPS : apps, pending, failed };
}).pipe(Atom.withLabel("web-agent-app-catalog"));

export const agentAppsAtom = Atom.map(agentAppCatalogAtom, (catalog) => catalog.apps).pipe(
  Atom.withEquality(sameApps),
  Atom.withLabel("web-agent-apps"),
);

/** Environments that can take over an app somebody exported. */
export const agentAppImportTargetsAtom = Atom.make((get) =>
  [...get(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
    (config.environment.capabilities.agentAppsVersion ?? 0) >= AGENT_APP_ZIP_VERSION &&
    get(agentAppsEnvironment.save.permissionAtom(environmentId))
      ? [environmentId]
      : [],
  ),
).pipe(
  Atom.withEquality(
    (left: ReadonlyArray<EnvironmentId>, right: ReadonlyArray<EnvironmentId>) =>
      left.length === right.length && left.every((id, index) => id === right[index]),
  ),
  Atom.withLabel("web-agent-app-import-targets"),
);

/** Whether the environment's app list has arrived, so a missing app reads as deleted. */
export const agentAppsListedAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    if (environmentId === null) return false;
    const config = get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.agentAppsVersion === undefined) return false;
    return AsyncResult.isSuccess(get(agentAppsEnvironment.list({ environmentId, input: {} })));
  }),
);
