import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { toSafeThreadAttachmentSegment } from "../attachmentStore.ts";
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
