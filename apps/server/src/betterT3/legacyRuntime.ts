import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

import type { PinnedRuntimePaths } from "../cloud/pinnedRuntime.ts";

/** Points at the npm package an older install left, as long as no executable replaced it. */
export const usablePaths = Effect.fn("BetterT3LegacyRuntime.usablePaths")(function* (
  input: {
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly version: string;
    readonly nodeExecutablePath?: string | undefined;
  },
  paths: PinnedRuntimePaths,
) {
  const { fs, nodeExecutablePath } = input;
  if (nodeExecutablePath === undefined || (yield* fs.exists(paths.entryPath))) return paths;
  const sentinel = yield* fs.readFileString(paths.sentinelPath).pipe(Effect.option);
  if (Option.isNone(sentinel) || sentinel.value.trim() !== input.version) return paths;
  const entryPath = input.path.join(paths.versionDir, "node_modules", "t3", "dist", "bin.mjs");
  return (yield* fs.exists(entryPath)) ? { ...paths, entryPath, nodeExecutablePath } : paths;
});
