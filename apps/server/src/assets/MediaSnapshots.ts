import { AssetWorkspaceAssetNotFoundError, type AssetResource } from "@t3tools/contracts";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { toSafeThreadAttachmentSegment } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { mediaFileRevision, streamMediaFile, type OpenMediaFile } from "./MediaFile.ts";

// Agents save chat screenshots to temp folders that a reboot clears, so T3 keeps its own copy.
const MEDIA_SNAPSHOT_MAX_BYTES = 32 * 1024 * 1024;
const MEDIA_SNAPSHOT_MIME = /^(?:image|video|audio)\//;

export const mediaSnapshotDirectory = (
  path: Path.Path,
  attachmentsDir: string,
  threadId: string,
): string | null => {
  const segment = toSafeThreadAttachmentSegment(threadId);
  return segment === null ? null : path.join(attachmentsDir, "media-snapshots", segment);
};

export const mediaSnapshotPath = Effect.fn("MediaSnapshots.mediaSnapshotPath")(function* (input: {
  readonly attachmentsDir: string;
  readonly threadId: string;
  readonly requestedPath: string;
}) {
  const path = yield* Path.Path;
  const directory = mediaSnapshotDirectory(path, input.attachmentsDir, input.threadId);
  if (directory === null) return null;
  const digest = yield* (yield* Digest.Digest).digest(
    Digest.sha256,
    new TextEncoder().encode(input.requestedPath),
  );
  return path.join(directory, Hex.encode(digest).slice(0, 40), path.basename(input.requestedPath));
});

const isSnapshotMedia = (path: Path.Path, filePath: string): boolean =>
  MEDIA_SNAPSHOT_MIME.test(hostPreviewMimeTypeFromExtension(path.extname(filePath)) ?? "");

export const snapshotMediaFile = Effect.fn("MediaSnapshots.snapshotMediaFile")(function* (input: {
  readonly sourcePath: string;
  readonly snapshotPath: string;
  readonly file: OpenMediaFile;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!isSnapshotMedia(path, input.sourcePath)) return;
  const { size } = input.file.info;
  if (size <= 0n || size > BigInt(MEDIA_SNAPSHOT_MAX_BYTES)) return;
  const fileRevision = mediaFileRevision(input.file.info);
  const directory = path.dirname(input.snapshotPath);
  const revisionPath = path.join(directory, ".revision");
  const stored = yield* fileSystem
    .readFileString(revisionPath)
    .pipe(Effect.orElseSucceed(() => null));
  if (stored === fileRevision && (yield* fileSystem.exists(input.snapshotPath))) return;
  // Read the checked handle even if the agent has already moved or replaced the path.
  const bytes = streamMediaFile(input.file, 0n, size);
  if (!bytes) return;
  yield* fileSystem.makeDirectory(directory, { recursive: true });
  const partial = yield* fileSystem.makeTempFileScoped({ directory, prefix: ".snapshot-" });
  yield* Stream.run(bytes, fileSystem.sink(partial));
  if (BigInt((yield* fileSystem.stat(partial)).size) !== size) return;
  yield* fileSystem.rename(partial, input.snapshotPath);
  yield* fileSystem.writeFileString(revisionPath, fileRevision);
});

/** A failed copy only costs the fallback later, so the media is still shown. */
export const snapshotShownMedia = (
  sourcePath: string,
  file: OpenMediaFile | null,
  snapshotPath: string | null | undefined,
) =>
  file && snapshotPath
    ? snapshotMediaFile({ sourcePath, snapshotPath, file }).pipe(
        Effect.tapError(() => Effect.logWarning("Failed to keep a copy of chat media.")),
        Effect.ignore,
      )
    : Effect.void;

const isNotFound = Schema.is(AssetWorkspaceAssetNotFoundError);

/** Shows a chat's media from T3's own copy once the original is gone. */
export const withSnapshot = Effect.fn("MediaSnapshots.withSnapshot")(function* <
  Input extends {
    readonly requestedPath: string;
    readonly workspaceRoot: string | undefined;
    readonly resource: Extract<AssetResource, { readonly _tag: "media-file" }>;
  },
  A,
  E,
  R,
>(
  finalize: (
    input: Input & { readonly snapshotPath?: string | null },
  ) => Effect.Effect<A, E | AssetWorkspaceAssetNotFoundError, R>,
  input: Input,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const snapshotPath =
    input.resource.disposition === "attachment"
      ? null
      : yield* mediaSnapshotPath({
          attachmentsDir: config.attachmentsDir,
          threadId: input.resource.threadId,
          requestedPath: path.resolve(input.requestedPath),
        }).pipe(Effect.orElseSucceed(() => null));
  return yield* finalize({ ...input, snapshotPath }).pipe(
    Effect.catchIf(isNotFound, (error) =>
      snapshotPath === null
        ? Effect.fail(error)
        : fileSystem.exists(snapshotPath).pipe(
            Effect.orElseSucceed(() => false),
            Effect.flatMap((exists) =>
              exists
                ? finalize({
                    ...input,
                    requestedPath: snapshotPath,
                    workspaceRoot: undefined,
                  }).pipe(Effect.mapError(() => error))
                : Effect.fail(error),
            ),
          ),
    ),
  );
});
