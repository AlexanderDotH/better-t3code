import * as Equal from "effect/Equal";
import * as Struct from "effect/Struct";
import type {
  EnvironmentId,
  ExecutionEnvironmentCapabilities,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";

export interface SharedSettingsEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly syncEligible: boolean;
  readonly settings: ServerSettings | null;
  readonly capabilities?:
    | Pick<ExecutionEnvironmentCapabilities, "threadRestartContinuation">
    | undefined;
}

export function betterT3SharedSettings(shared: {
  readonly pickShared: (settings: ServerSettings) => ServerSettingsPatch;
  readonly filterSharedServerPatch: (
    patch: ServerSettingsPatch,
    settings?: ServerSettings,
    sourceSettings?: ServerSettings,
  ) => ServerSettingsPatch;
}) {
  const { pickShared, filterSharedServerPatch } = shared;

  function pickSharedServerSettings(settings: ServerSettings): ServerSettingsPatch {
    return filterSharedServerPatch(pickShared(settings), settings);
  }

  function findSharedSettingsMismatches(input: {
    readonly primaryEnvironmentId: EnvironmentId | null;
    readonly primarySettings: ServerSettings | null;
    readonly primaryCapabilities?:
      | Pick<ExecutionEnvironmentCapabilities, "threadRestartContinuation">
      | undefined;
    readonly environments: ReadonlyArray<SharedSettingsEnvironment>;
  }): ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }> {
    if (input.primaryEnvironmentId === null || input.primarySettings === null) {
      return [];
    }
    const primarySettings = pickSharedServerSettings(input.primarySettings);
    return input.environments.flatMap((environment) => {
      if (
        environment.environmentId === input.primaryEnvironmentId ||
        !environment.syncEligible ||
        environment.settings === null
      ) {
        return [];
      }
      const expected = filterSharedServerPatch(
        primarySettings,
        environment.settings,
        input.primarySettings ?? undefined,
      );
      let actual = filterSharedServerPatch(
        pickSharedServerSettings(environment.settings),
        environment.settings,
      );
      if (!expected.textGenerationModelSelection) {
        actual = Struct.omit(actual, ["textGenerationModelSelection"]);
      }
      return Equal.equals(actual, expected)
        ? []
        : [{ environmentId: environment.environmentId, label: environment.label }];
    });
  }

  return { pickSharedServerSettings, findSharedSettingsMismatches };
}
