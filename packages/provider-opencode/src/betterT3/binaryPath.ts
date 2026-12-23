import type { OpenCodeSettings } from "@t3tools/contracts";
import { resolveProviderMaintenanceCapabilitiesEffect } from "@t3tools/provider-core/server/maintenanceResolver";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";

/** The curl installer's own binary when the default command is missing from the PATH. */
export const resolveBetterT3BinaryPath = Effect.fn("OpenCodeRuntime.resolveOpenCodeBinaryPath")(
  function* (binaryPath: string, environment: NodeJS.ProcessEnv | undefined) {
    const platform = yield* HostProcess.Platform;
    if (binaryPath !== "opencode" || platform === "win32") return binaryPath;

    const env = environment ?? (yield* HostProcess.Environment);
    const resolveExecutable = yield* SpawnExecutableResolution;
    const nativePath = expandHomePath("~/.opencode/bin/opencode", yield* HostProcess.HomeDirectory);
    const available = yield* Effect.promise(
      async () =>
        (await resolveExecutable(nativePath, platform, env)) !== undefined &&
        (await resolveExecutable(binaryPath, platform, env)) === undefined,
    );
    return available ? nativePath : binaryPath;
  },
);

type ResolveMaintenance = typeof resolveProviderMaintenanceCapabilitiesEffect;

export const resolveBetterT3Maintenance = Effect.fnUntraced(function* (
  settings: Pick<OpenCodeSettings, "serverUrl">,
  resolver: Parameters<ResolveMaintenance>[0],
  options: NonNullable<Parameters<ResolveMaintenance>[1]> & { readonly binaryPath: string },
) {
  const binaryPath =
    settings.serverUrl.trim().length > 0
      ? options.binaryPath
      : yield* resolveBetterT3BinaryPath(options.binaryPath, options.env);
  return yield* resolveProviderMaintenanceCapabilitiesEffect(resolver, { ...options, binaryPath });
});
