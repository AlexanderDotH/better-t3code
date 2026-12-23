import type { CheckpointRef, DeepPlanReviewDiff } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as CheckpointStore from "../../checkpointing/CheckpointStore.ts";
import {
  isGitImport,
  parseTurnDiffFilesFromNumstat,
  type TurnDiffFileSummary,
} from "../../checkpointing/Diffs.ts";
import type { CheckpointStoreError } from "../../checkpointing/Errors.ts";
import type { ProjectionCheckpointContext } from "../../orchestration-v2/ProjectionStore.ts";
import type * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";

const REVIEW_PATCH_MAX_BYTES = 32_000;
const REVIEW_MAX_FILES = 200;

export interface BetterT3ReviewDiffs {
  readonly hasReviewDiff: (range: DeepPlanReviewDiff) => Effect.Effect<boolean>;

  readonly getReviewDiff: (
    range: DeepPlanReviewDiff,
    changedFiles?: ReadonlyArray<string>,
  ) => Effect.Effect<{
    readonly files: ReadonlyArray<TurnDiffFileSummary>;
    readonly patch: string;
  } | null>;
}

interface ReviewComparison {
  readonly cwd: string;
  readonly fromCheckpointRef: CheckpointRef;
  readonly toCheckpointRef: CheckpointRef;
  readonly fallbackFromToHead: false;
  readonly ignoreWhitespace: boolean;
}

function filePathsOf(file: TurnDiffFileSummary): ReadonlyArray<string> {
  return file.previousPath === undefined ? [file.path] : [file.previousPath, file.path];
}

// Agents submit absolute, "./"-prefixed or directory paths; git reports paths relative to the root.
function reviewPathspecs(cwd: string, changedFiles: ReadonlyArray<string>): ReadonlyArray<string> {
  const root = cwd.replaceAll("\\", "/").replace(/\/+$/, "");
  const pathspecs = changedFiles.flatMap((changed) => {
    const path = changed.trim().replaceAll("\\", "/");
    const relative = path.startsWith(`${root}/`)
      ? path.slice(root.length + 1)
      : path.startsWith("/") || /^[A-Za-z]:\//.test(path)
        ? ""
        : path;
    const pathspec = relative.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
    return pathspec === "" || pathspec === "." ? [] : [pathspec];
  });
  return Array.from(new Set(pathspecs));
}

const isWithinPathspec = (path: string, pathspec: string) =>
  path === pathspec || path.startsWith(`${pathspec}/`);

function rootCheckpointAt(
  projection: ProjectionCheckpointContext,
  turnCount: number,
  allowBaseline: boolean,
) {
  const roots = new Map(
    projection.checkpointScopes
      .filter((scope) => scope.kind === "root_run")
      .map((scope) => [scope.id, scope]),
  );
  const checkpoint = projection.checkpoints.find(
    (checkpoint) =>
      checkpoint.status === "ready" &&
      roots.has(checkpoint.scopeId) &&
      (checkpoint.appRunOrdinal === turnCount ||
        (allowBaseline &&
          checkpoint.runId === null &&
          checkpoint.ordinalWithinScope === turnCount)),
  );
  const cwd = checkpoint === undefined ? undefined : roots.get(checkpoint.scopeId)?.cwd;
  return checkpoint !== undefined && cwd !== undefined ? { ref: checkpoint.ref, cwd } : null;
}

/** The diff a plan's reviewer reads. `patchBetween` takes the files to show, null shows them all. */
export function makeBetterT3ReviewDiffs(input: {
  readonly threads: ThreadManagement.ThreadManagementService["Service"];
  readonly checkpointStore: CheckpointStore.CheckpointStore["Service"];
  readonly batchFilePaths: (files: ReadonlyArray<TurnDiffFileSummary>) => string[][];
  readonly patchBetween: (
    comparison: ReviewComparison,
    maxBytes: number,
    files: ReadonlyArray<TurnDiffFileSummary> | null,
  ) => Effect.Effect<string, CheckpointStoreError>;
}): BetterT3ReviewDiffs {
  const { threads, checkpointStore, batchFilePaths, patchBetween } = input;

  const resolveReviewComparison = Effect.fn("CheckpointDiffQuery.resolveReviewComparison")(
    function* (range: DeepPlanReviewDiff) {
      const from = yield* threads
        .getCheckpointContext(range.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (from === null) return null;
      const to =
        range.toThreadId === undefined || range.toThreadId === range.threadId
          ? from
          : yield* threads
              .getCheckpointContext(range.toThreadId)
              .pipe(Effect.orElseSucceed(() => null));
      if (
        to === null ||
        !to.runs.some((run) => run.ordinal === range.toTurnCount && run.status === "completed")
      )
        return null;
      const start = rootCheckpointAt(from, range.fromTurnCount, true);
      const end = rootCheckpointAt(to, range.toTurnCount, false);
      if (start === null || end === null || start.cwd !== end.cwd) return null;
      return {
        cwd: end.cwd,
        fromCheckpointRef: start.ref,
        toCheckpointRef: end.ref,
        fallbackFromToHead: false,
        ignoreWhitespace: false,
      } satisfies ReviewComparison;
    },
  );

  const getReviewDiff = Effect.fn("CheckpointDiffQuery.getReviewDiff")(
    function* (range: DeepPlanReviewDiff, changedFiles?: ReadonlyArray<string>) {
      const comparison = yield* resolveReviewComparison(range);
      if (comparison === null) return null;
      const listFiles = Effect.fnUntraced(function* (pathspecs?: ReadonlyArray<string>) {
        const files: TurnDiffFileSummary[] = [];
        const batches =
          pathspecs === undefined
            ? [undefined]
            : batchFilePaths(pathspecs.map((path) => ({ path, additions: 0, deletions: 0 })));
        for (const filePaths of batches) {
          const numstat = yield* checkpointStore.diffCheckpoints({
            ...comparison,
            ...(filePaths === undefined ? {} : { filePaths }),
            format: "numstat",
          });
          files.push(...parseTurnDiffFilesFromNumstat(numstat));
        }
        return files;
      });
      const pathspecs =
        changedFiles === undefined ? [] : reviewPathspecs(comparison.cwd, changedFiles);
      const scoped =
        pathspecs.length === 0
          ? []
          : (yield* listFiles(pathspecs)).filter((file) =>
              filePathsOf(file).some((path) =>
                pathspecs.some((pathspec) => isWithinPathspec(path, pathspec)),
              ),
            );
      // Lanes share one worktree, so an unmatched submission still shows the whole diff.
      const files = scoped.length > 0 ? scoped : yield* listFiles();
      const authoredPaths = yield* checkpointStore
        .listAuthoredPaths(comparison)
        .pipe(Effect.orElseSucceed(() => null));
      const retained = files.filter((file) => !isGitImport(file, authoredPaths));
      const listed = retained.slice(0, REVIEW_MAX_FILES);
      const patch = yield* patchBetween(
        comparison,
        REVIEW_PATCH_MAX_BYTES,
        scoped.length === 0 && listed.length === files.length ? null : listed,
      );
      const omitted = retained.length - listed.length;
      return {
        files: listed,
        patch: omitted === 0 ? patch : `${patch}\n\n[${omitted} more changed files are not listed]`,
      };
    },
    Effect.orElseSucceed(() => null),
  );

  return {
    getReviewDiff,
    hasReviewDiff: Effect.fn("CheckpointDiffQuery.hasReviewDiff")((range) =>
      resolveReviewComparison(range).pipe(Effect.map((comparison) => comparison !== null)),
    ),
  };
}
