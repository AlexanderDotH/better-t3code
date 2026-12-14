import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { viewedImagePreviewPath } from "@t3tools/shared/mediaPreview";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../serverActivation.ts";
import { toHostDrivePath } from "../workspace/hostDrivePath.ts";
import { snapshotViewedImage } from "./AssetAccess.ts";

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
