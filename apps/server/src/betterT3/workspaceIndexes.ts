import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";

import type { WorkspaceEntriesError } from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceSearchIndex from "../workspace/WorkspaceSearchIndex.ts";

export interface WorkspaceIndexMembers {
  readonly invalidate: (cwd: string) => Effect.Effect<void, WorkspaceEntriesError>;
  /** Records a search another service ran on this root's index, so `refresh` keeps that index. */
  readonly markSearched: (
    cwd: string,
    variant: WorkspaceSearchIndex.WorkspaceSearchIndexVariant,
  ) => Effect.Effect<void>;
}

export const make = (entries: {
  readonly indexes: WorkspaceSearchIndex.WorkspaceSearchIndexMap["Service"];
  readonly normalizeWorkspaceRoot: (cwd: string) => Effect.Effect<string, WorkspaceEntriesError>;
  readonly markSearched: (indexKey: string, now: number) => void;
}): WorkspaceIndexMembers => {
  const invalidate: WorkspaceIndexMembers["invalidate"] = Effect.fn("WorkspaceEntries.invalidate")(
    function* (cwd) {
      const normalizedCwd = yield* entries.normalizeWorkspaceRoot(cwd);
      for (const variant of WorkspaceSearchIndex.WORKSPACE_SEARCH_INDEX_VARIANTS) {
        const indexKey = WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, variant);
        if (yield* RcMap.has(entries.indexes.rcMap, indexKey)) {
          yield* entries.indexes.invalidate(indexKey);
        }
      }
    },
  );

  const markSearched: WorkspaceIndexMembers["markSearched"] = Effect.fn(
    "WorkspaceEntries.markSearched",
  )(function* (cwd, variant) {
    const normalizedCwd = yield* entries
      .normalizeWorkspaceRoot(cwd)
      .pipe(Effect.orElseSucceed(() => cwd));
    entries.markSearched(
      WorkspaceSearchIndex.workspaceSearchIndexKey(normalizedCwd, variant),
      yield* Clock.currentTimeMillis,
    );
  });

  return { invalidate, markSearched };
};
