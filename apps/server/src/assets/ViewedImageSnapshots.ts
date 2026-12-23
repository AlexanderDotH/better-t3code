import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isWorkspaceImagePreviewPath, viewedImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../serverActivation.ts";
import { toHostDrivePath } from "../workspace/hostDrivePath.ts";
import { resolveCanonicalFile } from "./AssetAccess.ts";
import { openMediaFile } from "./MediaFile.ts";
import { mediaSnapshotPath, snapshotMediaFile } from "./MediaSnapshots.ts";

const snapshotViewedImage = Effect.fn("ViewedImageSnapshots.snapshotViewedImage")(function* (
  threadId: string,
  requestedPath: string,
) {
  const path = yield* Path.Path;
  if (
    !path.isAbsolute(requestedPath) ||
    isNetworkPath(requestedPath) ||
    !isWorkspaceImagePreviewPath(requestedPath)
  )
    return;
  const absolute = path.resolve(requestedPath);
  const canonical = yield* resolveCanonicalFile(absolute);
  if (!canonical || !isWorkspaceImagePreviewPath(canonical)) return;
  const file = yield* openMediaFile(canonical);
  if (!file) return;
  const config = yield* ServerConfig.ServerConfig;
  const snapshotPath = yield* mediaSnapshotPath({
    attachmentsDir: config.attachmentsDir,
    threadId,
    requestedPath: absolute,
  });
  if (snapshotPath) yield* snapshotMediaFile({ sourcePath: canonical, snapshotPath, file });
}, Effect.scoped);

// The source can disappear before a collapsed or virtualized tool row ever requests its URL.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const path = yield* Path.Path;
    const home = yield* HostProcess.HomeDirectory;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
        if (
          event.type !== "turn-item.updated" ||
          event.payload.type !== "dynamic_tool" ||
          event.payload.status !== "completed"
        )
          return Effect.void;
        const viewed = viewedImagePreviewPath(event.payload.viewedImagePath);
        if (!viewed) return Effect.void;
        return Effect.gen(function* () {
          if (/^file:/i.test(viewed) && !URL.canParse(viewed)) return;
          const local = /^file:/i.test(viewed)
            ? yield* path.fromFileUrl(new URL(viewed))
            : expandHomePath(yield* toHostDrivePath(viewed), home);
          if (path.isAbsolute(local)) return yield* snapshotViewedImage(event.threadId, local);
          const { thread } = yield* orchestrator.getThreadRecords(event.threadId, []);
          const root =
            thread.worktreePath ??
            Option.getOrNull(yield* projects.getShell(thread.projectId))?.workspaceRoot;
          if (root) yield* snapshotViewedImage(event.threadId, path.resolve(root, local));
        }).pipe(
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            () =>
              Effect.logWarning("Could not keep a copy of the viewed image.", {
                threadId: event.threadId,
              }),
          ),
        );
      }),
    );
  }),
);
