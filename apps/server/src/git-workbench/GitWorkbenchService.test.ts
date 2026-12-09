import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { VcsDriver } from "../vcs/VcsDriver.ts";
import { VcsDriverRegistry } from "../vcs/VcsDriverRegistry.ts";
import { VcsStatusBroadcaster } from "../vcs/VcsStatusBroadcaster.ts";
import { TaskFolderStore } from "../workspace/TaskFolderStore.ts";
import { WorkspacePaths } from "../workspace/WorkspacePaths.ts";
import { GitRepositoryQueryService } from "./GitRepositoryQueryService.ts";
import { GitWorkbenchDriver } from "./GitWorkbenchDriver.ts";
import { GitWorkbenchOperations } from "./GitWorkbenchOperations.ts";
import { GitWorkbenchQueue } from "./GitWorkbenchQueueService.ts";
import { GitWorkbenchMutationScheduler } from "./GitWorkbenchRuntime.ts";
import * as Workbench from "./GitWorkbenchService.ts";
import { GitWorkbenchUndoService } from "./GitWorkbenchUndoService.ts";

it.effect("opens a tracked repository but refuses its tracked non-repository subfolder", () => {
  const projectId = ProjectId.make("project:workbench-root");
  const updatedAt = "2026-01-01T00:00:00.000Z";
  const dependencies = Layer.mergeAll(
    Layer.mock(GitWorkbenchDriver)({}),
    Layer.mock(GitWorkbenchOperations)({}),
    Layer.mock(GitWorkbenchQueue)({}),
    Layer.mock(GitWorkbenchUndoService)({}),
    Layer.mock(GitWorkbenchMutationScheduler)({}),
    Layer.mock(VcsStatusBroadcaster)({}),
    Layer.mock(ServerEnvironment)({}),
    Layer.mock(TaskFolderStore)({ findContaining: () => Effect.succeed(null) }),
    Layer.mock(WorkspacePaths)({ normalizeWorkspaceRoot: Effect.succeed }),
    Layer.mock(FileSystem.FileSystem)({ realPath: Effect.succeed }),
    Layer.mock(ProjectionStoreV2)({
      getShellSnapshot: () =>
        Effect.succeed({ schemaVersion: 1, snapshotSequence: 0, threads: [], archivedThreads: [] }),
    }),
    Layer.mock(ProjectStoreV2)({
      listShells: () =>
        Effect.succeed([
          {
            id: projectId,
            title: "Project",
            workspaceRoot: "/project",
            trackedFolders: [
              { name: "Service", path: "/work/service" },
              { name: "Docs", path: "/work/service/docs" },
            ],
            defaultModelSelection: null,
            scripts: [],
            createdAt: updatedAt,
            updatedAt,
          },
        ]),
    }),
    Layer.mock(GitRepositoryQueryService)({
      listHistory: () =>
        Effect.succeed({ snapshotOid: null, items: [], nextCursor: null, truncated: false }),
    }),
    Layer.mock(VcsDriverRegistry)({
      detect: () =>
        Effect.succeed({
          kind: "git",
          repository: {
            kind: "git",
            rootPath: "/work/service",
            metadataPath: "/work/service/.git",
            freshness: {
              source: "live-local",
              observedAt: DateTime.makeUnsafe(updatedAt),
              expiresAt: Option.none(),
            },
          },
          driver: VcsDriver.of({} as VcsDriver["Service"]),
        }),
    }),
  );
  return Effect.gen(function* () {
    const workbench = yield* Workbench.GitWorkbenchService;
    const history = yield* workbench.history({ cwd: "/work/service", limit: 1 });
    assert.deepEqual(history.items, []);
    const nested = yield* workbench.history({ cwd: "/work/service/docs", limit: 1 }).pipe(
      Effect.result,
    );
    assert.isTrue(Result.isFailure(nested));
    if (Result.isFailure(nested)) assert.equal(nested.failure._tag, "GitWorkbenchError");
  }).pipe(Effect.provide(Workbench.layer.pipe(Layer.provide(dependencies))));
});
