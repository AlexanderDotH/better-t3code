import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type ServerSettings,
} from "@t3tools/contracts";

import { useEnvironments } from "../../../state/environments";
import { useEnvironmentsWithScope } from "../../../state/session";
import { SettingReset } from "./SettingReset";

export function SyncedSettingReset(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly keys: ReadonlyArray<keyof ServerSettings>;
  readonly status: {
    readonly isSyncing: boolean;
    readonly unsupportedEnvironmentLabels: readonly string[];
    readonly deferredEnvironmentLabels: readonly string[];
  };
  readonly onReset: () => void;
}) {
  const { environments, isReady } = useEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const targets = environments.filter(
    (env) => !props.status.unsupportedEnvironmentLabels.includes(env.label),
  );
  const blocked = targets.some(
    (env) =>
      env.connection.phase !== "connected" ||
      !env.serverConfig ||
      !writable.has(env.environmentId) ||
      props.keys.some((key) => isManagedSettingPath(env.serverConfig?.managedPolicy, key)),
  );
  return (
    <SettingReset
      label={props.label}
      disabled={
        !isReady ||
        props.disabled ||
        props.status.isSyncing ||
        props.status.deferredEnvironmentLabels.length > 0 ||
        blocked
      }
      {...(targets.length === 0
        ? {}
        : {
            scope: {
              id: JSON.stringify(targets.map((target) => target.environmentId)),
              environment: targets.map((target) => target.label).join(", "),
            },
          })}
      onReset={props.onReset}
    />
  );
}
