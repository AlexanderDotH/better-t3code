import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { mediaSnapshotDirectory } from "../../assets/MediaSnapshots.ts";
import * as ServerConfig from "../../config.ts";
import { referencedAttachmentIds } from "../../orchestration-v2/FrozenMessageHistory.ts";

interface Cleanup<E> {
  readonly cleanupPreviews: (threadId: string) => Effect.Effect<void, E>;
  readonly cleanupAttachments: (attachmentIds: ReadonlyArray<string>) => Effect.Effect<void, E>;
}

interface CleanupFailure {
  readonly operation: "preview" | "attachment";
  readonly threadId?: string;
  readonly cause: unknown;
}

/** Also removes a deleted thread's media copies, and keeps files another thread still shows. */
export const makeBetterT3Cleanup = Effect.fn("BetterT3ResourceCleanup.make")(function* <E>(
  toError: (failure: CleanupFailure) => E,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const sql = yield* SqlClient.SqlClient;

  return <Base extends Cleanup<E>>(cleanup: Base) => ({
    ...cleanup,
    cleanupPreviews: Effect.fn("BetterT3ResourceCleanup.cleanupPreviews")(function* (
      threadId: string,
    ) {
      yield* cleanup.cleanupPreviews(threadId);
      const snapshots = mediaSnapshotDirectory(path, config.attachmentsDir, threadId);
      if (snapshots === null) return;
      yield* fileSystem
        .remove(snapshots, { recursive: true, force: true })
        .pipe(Effect.mapError((cause) => toError({ operation: "preview", threadId, cause })));
    }),
    cleanupAttachments: Effect.fn("BetterT3ResourceCleanup.cleanupAttachments")(function* (
      attachmentIds: ReadonlyArray<string>,
    ) {
      const retained = yield* referencedAttachmentIds(attachmentIds).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError((cause) => toError({ operation: "attachment", cause })),
      );
      yield* cleanup.cleanupAttachments(attachmentIds.filter((id) => !retained.has(id)));
    }),
  });
});
