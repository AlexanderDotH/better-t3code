import type * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Semaphore from "effect/Semaphore";

import { type ArchiveDatabase, archiveMediaFile, prepared } from "./ArchiveDatabase.ts";
import { LOOK_SIZE, type PictureLook, readPictureLook } from "./ArchiveMediaTools.ts";

// WhatsApp stores a photo sent in HD twice, small and large, and people send the same picture again.
// Such files differ in every byte. The hash only names candidates; the pictures themselves decide.

const HASH_SIZE = 16;
const CELL = LOOK_SIZE / HASH_SIZE;
const HASH_TOLERANCE = 24;
const MAX_CANDIDATES = 4;
const PICTURES_PER_TURN = 16;
const PICTURES_READ_AT_ONCE = 4;

/**
 * The most one point of two equal pictures may differ, of 255. The HD version of a photo often has
 * stronger colours, so colour may differ more than light. Without a change of size only the
 * compression differs, and a screenshot with one other digit must stay a picture of its own.
 */
const RESIZED = { light: 24, colour: 52 };
const SAME_SIZE = { light: 10, colour: 12 };
const ASPECT_TOLERANCE = 0.01;

const lightOf = (frame: Uint8Array, pixel: number) =>
  0.299 * frame[pixel * 3]! + 0.587 * frame[pixel * 3 + 1]! + 0.114 * frame[pixel * 3 + 2]!;

/** The mean light of 16 × 16 cells, one byte each, frame after frame. */
const hashPicture = ({ frames }: PictureLook): Uint8Array => {
  const hash = new Uint8Array(frames.length * HASH_SIZE * HASH_SIZE);
  for (const [index, frame] of frames.entries()) {
    for (let row = 0; row < HASH_SIZE; row++) {
      for (let column = 0; column < HASH_SIZE; column++) {
        let sum = 0;
        for (let y = 0; y < CELL; y++) {
          for (let x = 0; x < CELL; x++) {
            sum += lightOf(frame, (row * CELL + y) * LOOK_SIZE + column * CELL + x);
          }
        }
        hash[(index * HASH_SIZE + row) * HASH_SIZE + column] = Math.round(sum / CELL ** 2);
      }
    }
  }
  return hash;
};

/** The largest difference between two hashes, or null when they cannot belong to one picture. */
const hashDistance = (left: Uint8Array, right: Uint8Array): number | null => {
  if (left.length !== right.length || left.length === 0) return null;
  let largest = 0;
  for (let at = 0; at < left.length; at++) {
    const difference = Math.abs(left[at]! - right[at]!);
    if (difference > HASH_TOLERANCE) return null;
    if (difference > largest) largest = difference;
  }
  return largest;
};

const isSamePicture = (left: PictureLook, right: PictureLook): boolean => {
  if (left.frames.length !== right.frames.length) return false;
  if (left.width === null || left.height === null) return false;
  if (right.width === null || right.height === null) return false;
  const aspect = (left.width * right.height) / (left.height * right.width);
  if (Math.abs(aspect - 1) > ASPECT_TOLERANCE) return false;
  const most = left.width === right.width && left.height === right.height ? SAME_SIZE : RESIZED;
  return left.frames.every((frame, index) => {
    const other = right.frames[index]!;
    for (let pixel = 0; pixel < LOOK_SIZE * LOOK_SIZE; pixel++) {
      if (Math.abs(lightOf(frame, pixel) - lightOf(other, pixel)) > most.light) return false;
      for (let at = pixel * 3; at < pixel * 3 + 3; at++) {
        if (Math.abs(frame[at]! - other[at]!) > most.colour) return false;
      }
    }
    return true;
  });
};

/** Every picture that looks like this one, itself included, the one with the most detail first. */
export const twinsOf = (
  database: NodeSqlite.DatabaseSync,
  mediaId: string,
): ReadonlyArray<string> => {
  const rows = prepared(
    database,
    `SELECT f.id FROM pictures p JOIN media f ON f.id = p.media_id
     WHERE p.look = (SELECT look FROM pictures WHERE media_id = ?)
     ORDER BY p.width * p.height DESC, f.size_bytes DESC, f.id`,
  ).all(mediaId);
  return rows.length === 0 ? [mediaId] : rows.map((row) => row.id as string);
};

interface Sorted {
  readonly look: string;
  readonly kind: string;
  readonly mediaId: string;
  readonly hash: Uint8Array;
}

/** Finds the pictures that look the same, for every picture of an archive that was not compared yet. */
export const makePictureSorter = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const turn = yield* Semaphore.make(1);

  const readUnsorted = (database: NodeSqlite.DatabaseSync) =>
    prepared(
      database,
      `SELECT f.id, f.kind FROM media f LEFT JOIN pictures p ON p.media_id = f.id
       WHERE f.kind IN ('image', 'sticker') AND p.media_id IS NULL ORDER BY f.id`,
    )
      .all()
      .map((row) => ({ mediaId: row.id as string, kind: row.kind as string }));

  const sortAll = Effect.fn("pictureTwins.sort")(function* (
    archive: ArchiveDatabase["Service"],
    appId: string,
  ) {
    const paths = archive.paths(appId);
    const look = (mediaId: string) =>
      fileSystem.makeTempDirectoryScoped({ prefix: "t3-archive-look-" }).pipe(
        Effect.flatMap((directory) =>
          readPictureLook({ source: archiveMediaFile(paths, mediaId), directory }),
        ),
        Effect.scoped,
      );
    /** Null for a picture nothing can read: it stays on its own. */
    const readableLook = (mediaId: string) =>
      look(mediaId).pipe(
        Effect.catchTags({
          PlatformError: () => Effect.succeed(null),
          ArchiveToolError: (error) =>
            error.reason === "missing" ? Effect.fail(error) : Effect.succeed(null),
        }),
      );

    const unsorted = yield* archive.use(appId, readUnsorted);
    if (unsorted.length === 0) return;
    const sorted: Sorted[] = yield* archive.use(appId, (database) =>
      prepared(
        database,
        "SELECT p.look, p.media_id, p.hash, f.kind FROM pictures p JOIN media f ON f.id = p.media_id",
      )
        .all()
        .map((row) => ({
          look: row.look as string,
          kind: row.kind as string,
          mediaId: row.media_id as string,
          hash: Buffer.from(row.hash as string, "base64"),
        })),
    );
    for (let start = 0; start < unsorted.length; start += PICTURES_PER_TURN) {
      const read = yield* Effect.forEach(
        unsorted.slice(start, start + PICTURES_PER_TURN),
        (picture) => readableLook(picture.mediaId).pipe(Effect.map((own) => ({ picture, own }))),
        { concurrency: PICTURES_READ_AT_ONCE },
      );
      const found: Array<Sorted & Pick<PictureLook, "width" | "height">> = [];
      for (const { picture, own } of read) {
        const hash = own === null ? new Uint8Array() : hashPicture(own);
        const candidates = sorted
          .flatMap((other) => {
            const distance = other.kind === picture.kind ? hashDistance(hash, other.hash) : null;
            return distance === null ? [] : [{ ...other, distance }];
          })
          .toSorted((left, right) => left.distance - right.distance)
          .slice(0, MAX_CANDIDATES);
        let same = picture.mediaId;
        for (const candidate of candidates) {
          const other = yield* readableLook(candidate.mediaId);
          if (own === null || other === null || !isSamePicture(own, other)) continue;
          same = candidate.look;
          break;
        }
        const entry = { ...picture, look: same, hash };
        sorted.push(entry);
        found.push({ ...entry, width: own?.width ?? null, height: own?.height ?? null });
      }
      yield* archive.transaction(appId, (database) => {
        const insert = prepared(
          database,
          `INSERT INTO pictures (media_id, look, hash, width, height)
           SELECT id, ?, ?, ?, ? FROM media WHERE id = ? ON CONFLICT (media_id) DO NOTHING`,
        );
        for (const { mediaId, look, hash, width, height } of found) {
          insert.run(look, Buffer.from(hash).toString("base64"), width, height, mediaId);
        }
      });
    }
  });

  /** Without ffmpeg nothing is compared, and every picture is looked at on its own as before. */
  return (archive: ArchiveDatabase["Service"], appId: string) =>
    sortAll(archive, appId).pipe(
      Effect.catchTags({ ArchiveToolError: () => Effect.void }),
      turn.withPermit,
    );
});
