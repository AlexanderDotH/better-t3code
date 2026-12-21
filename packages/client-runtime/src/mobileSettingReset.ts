import {
  DEFAULT_SERVER_SETTINGS,
  isManagedSettingPath,
  managedRuntimeModeDenial,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type EnvironmentId,
  type ProjectId,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import type { EnvironmentServerConfig } from "./connection/presentation.ts";

interface Target {
  readonly environment: {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly connection: { readonly phase: string };
    readonly serverConfig: Pick<EnvironmentServerConfig, "settings" | "managedPolicy">;
  };
  readonly projectId: ProjectId | null;
}

export function mobileResetScope(targets: readonly Target[]) {
  return {
    id: JSON.stringify(
      targets.map(({ environment, projectId }) => [environment.environmentId, projectId]),
    ),
    environment: [...new Set(targets.map(({ environment }) => environment.label))].join(", "),
  };
}

export function planMobileSettingReset(
  targets: readonly Target[],
  key: keyof ServerSettings,
  canWrite: boolean,
) {
  const project = targets[0]?.projectId != null;
  const projectKey = PROJECT_SCOPED_SERVER_SETTING_KEYS.find((candidate) => candidate === key);
  if (!targets.length || (project && !projectKey)) return null;
  const changed = targets.some(({ environment, projectId }) => {
    const settings = environment.serverConfig.settings;
    if (projectId !== null) {
      return (
        projectKey !== undefined &&
        settings.projectSettingsOverrides[projectId]?.[projectKey] !== undefined
      );
    }
    return settings[key] !== DEFAULT_SERVER_SETTINGS[key];
  });
  if (!changed) return null;
  const disabled =
    !canWrite ||
    targets.some(({ environment, projectId }) => {
      const { managedPolicy, settings } = environment.serverConfig;
      return (
        environment.connection.phase !== "connected" ||
        (projectId !== null) !== project ||
        isManagedSettingPath(managedPolicy, key) ||
        (key === "defaultRuntimeMode" &&
          managedRuntimeModeDenial(
            managedPolicy,
            (project ? settings : DEFAULT_SERVER_SETTINGS).defaultRuntimeMode,
          ) !== undefined)
      );
    });

  // Clearing an override inherits its environment, including an explicit null default.
  return {
    scope: mobileResetScope(targets),
    disabled,
    action:
      project && projectKey
        ? { kind: "clear" as const, key: projectKey }
        : {
            kind: "write" as const,
            patch: { [key]: DEFAULT_SERVER_SETTINGS[key] } as ServerSettingsPatch,
          },
  };
}
