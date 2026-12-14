// @effect-diagnostics nodeBuiltinImport:off -- checks for the host's ffmpeg before a test runs.
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import { inspectMedia, planVideoFrames, preparePicture } from "./ArchiveMediaTools.ts";

const hasFfmpeg = ["ffmpeg", "ffprobe"].every(
  (tool) => NodeChildProcess.spawnSync(tool, ["-version"], { stdio: "ignore" }).status === 0,
);
const layer = ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer));

it.effect.runIf(hasFfmpeg)("does not let a media file open other files of this computer", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fileSystem.makeTempDirectoryScoped();
    const inside = (name: string) => path.join(directory, name);
    NodeChildProcess.execFileSync("ffmpeg", [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=s=64x64:d=1",
      "-frames:v",
      "1",
      inside("other.png"),
      inside("other.ts"),
    ]);
    const source = inside("media");
    const playlists = {
      concat: `ffconcat version 1.0\nfile '${inside("other.png")}'\n`,
      hls: `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${inside("other.ts")}\n#EXT-X-ENDLIST\n`,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><image href="${inside("other.png")}" width="64" height="64"/></svg>`,
    };
    for (const playlist of Object.values(playlists)) {
      yield* fileSystem.writeFileString(source, playlist);
      expect(yield* inspectMedia(source).pipe(Effect.flip)).toMatchObject({ reason: "unreadable" });
      expect(yield* preparePicture({ source, directory }).pipe(Effect.flip)).toMatchObject({
        reason: "unreadable",
      });
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.each([
  { durationMs: 300, scenesMs: [], most: 1 },
  {
    durationMs: 45_000,
    scenesMs: Array.from({ length: 400 }, (_, index) => index * 100),
    most: 23,
  },
  { durationMs: 3 * 3_600_000, scenesMs: [5_000, 7_200_000], most: 60 },
])("plans few, ordered and different moments for a $durationMs ms video", (input) => {
  const frames = planVideoFrames(input.durationMs, input.scenesMs);
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.length).toBeLessThanOrEqual(input.most);
  expect(frames).toEqual([...new Set(frames)].toSorted((left, right) => left - right));
  expect(frames.at(-1)).toBeLessThan(input.durationMs);
});
