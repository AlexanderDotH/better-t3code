import type { ArchiveMediaKind } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ProcessRunner from "../processRunner.ts";
import { type ArchivePaths, archiveMediaFile } from "./ArchiveDatabase.ts";

const INSTALL = {
  ffmpeg: "ffmpeg",
  ffprobe: "ffmpeg",
  pdftotext: "Poppler",
  pdftoppm: "Poppler",
  sips: "ffmpeg",
} as const;
type Tool = keyof typeof INSTALL;

export class ArchiveToolError extends Schema.TaggedError<ArchiveToolError>()("ArchiveToolError", {
  tool: Schema.Literals(["ffmpeg", "ffprobe", "pdftotext", "pdftoppm", "sips"]),
  reason: Schema.Literals(["missing", "timed-out", "unreadable"]),
  /** The tool said the file needs a password. */
  protected: Schema.optionalKey(Schema.Boolean),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "missing":
        return `${INSTALL[this.tool]} is missing on the computer that runs T3 Code. Install it there (on a Mac: brew install ${INSTALL[this.tool].toLowerCase()}), then retry.`;
      case "timed-out":
        return `${this.tool} took too long to read this file.`;
      case "unreadable":
        return `${this.tool} could not read this file. It may be damaged.`;
    }
  }
}

const MAX_TOOL_OUTPUT_BYTES = 4 * 1024 * 1024;

const runTool = Effect.fn("ArchiveMediaTools.runTool")(function* (
  tool: Tool,
  args: ReadonlyArray<string>,
  timeout: Duration.Input = "1 minute",
) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const command = yield* resolveCommandPath(tool);
  if (command === null) return yield* new ArchiveToolError({ tool, reason: "missing" });
  const result = yield* runner
    .run({
      command,
      args,
      timeout,
      maxOutputBytes: MAX_TOOL_OUTPUT_BYTES,
      outputMode: "truncate",
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new ArchiveToolError({
            tool,
            reason: cause._tag === "ProcessTimeoutError" ? "timed-out" : "unreadable",
            cause,
          }),
      ),
    );
  if (result.code !== 0) {
    return yield* new ArchiveToolError({
      tool,
      reason: "unreadable",
      ...(/password/i.test(result.stderr) ? { protected: true } : {}),
    });
  }
  return result.stdout;
});

// A playlist renamed to .mp4 would make ffmpeg open whatever it names, so only real media containers
// and local files are allowed.
const UNTRUSTED_INPUT = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,avi,mpeg,mpegts,flv,asf,ogg,gif,apng,webp_anim,webp_pipe,png_pipe,jpeg_pipe,bmp_pipe,tiff_pipe,jpegxl_pipe,image2,mp3,wav,aac,amr,flac,caf,aiff",
  "-max_pixels",
  "120000000",
] as const;

const ffmpeg = (
  input: {
    readonly source: string;
    readonly before?: ReadonlyArray<string>;
    readonly output: ReadonlyArray<string>;
  },
  timeout?: Duration.Input,
) =>
  runTool(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      ...(input.before ?? []),
      ...UNTRUSTED_INPUT,
      "-i",
      input.source,
      ...input.output,
    ],
    timeout,
  );

// ffmpeg 9 no longer converts to full range by itself, and older versions ask for the strict flag.
const JPEG_OUTPUT = ["-strict", "unofficial", "-q:v", "3", "-frames:v", "1"] as const;
const jpegFilter = (size: number) =>
  `scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease:out_range=full,format=yuv420p`;

/** ffmpeg ends well without writing anything when a moment lies behind the last frame. */
const requireFile = Effect.fn("ArchiveMediaTools.requireFile")(function* (
  tool: Tool,
  path: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const exists = yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false));
  if (!exists) return yield* new ArchiveToolError({ tool, reason: "unreadable" });
  return path;
});

const readBytes = Effect.fn("ArchiveMediaTools.readBytes")(function* (
  path: string,
  maxBytes: number,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const chunks = yield* fileSystem.stream(path, { bytesToRead: maxBytes }).pipe(Stream.runCollect);
  return Buffer.concat(chunks);
});

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  Buffer.from(bytes.subarray(start, end)).toString("latin1");

const HEIF_BRANDS = /^(?:hei[cxmsv]|hev[cx]|mif1|msf1|avi[fs])$/;

type PictureFormat = "png" | "jpeg" | "webp" | "animated-webp" | "gif" | "heif" | "unknown";

const pictureFormat = (header: Uint8Array): PictureFormat => {
  if (ascii(header, 1, 4) === "PNG") return "png";
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "jpeg";
  if (ascii(header, 0, 4) === "GIF8") return "gif";
  if (ascii(header, 0, 4) === "RIFF" && ascii(header, 8, 12) === "WEBP") {
    const animated = ascii(header, 12, 16) === "VP8X" && ((header[20] ?? 0) & 0x02) !== 0;
    return animated ? "animated-webp" : "webp";
  }
  if (ascii(header, 4, 8) === "ftyp" && HEIF_BRANDS.test(ascii(header, 8, 12))) return "heif";
  return "unknown";
};

const webpChunk = (type: string, data: Uint8Array) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
};

/**
 * The first frame of an animated WebP as a still one. ffmpeg learned to decode these only recently,
 * and most installed versions refuse them.
 */
const firstWebpFrame = (file: Uint8Array): Uint8Array | null => {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (ascii(bytes, offset, offset + 4) !== "ANMF") {
      offset = start + size + (size % 2);
      continue;
    }
    if (size <= 16 || start + size > bytes.length) return null;
    const frame = bytes.subarray(start + 16, start + size);
    const alpha = ascii(frame, 0, 4) === "ALPH";
    const extended = Buffer.alloc(10);
    extended[0] = 0x10;
    // Width and height minus one sit in the frame header as they do in the file header.
    bytes.copy(extended, 4, start + 6, start + 12);
    const body = Buffer.concat([
      Buffer.from("WEBP", "latin1"),
      ...(alpha ? [webpChunk("VP8X", extended)] : []),
      frame,
    ]);
    return webpChunk("RIFF", body);
  }
  return null;
};

const MODEL_PICTURE_SIZE = 2048;
const MOVING_PICTURE_FRAMES = 6;

interface PreparedPicture {
  /** PNG, JPEG or WebP files; several when the picture moves, in time order. */
  readonly paths: ReadonlyArray<string>;
}

/** Puts a picture into `directory` in a format models accept. */
export const preparePicture = Effect.fn("ArchiveMediaTools.preparePicture")(function* (input: {
  readonly source: string;
  readonly directory: string;
}): Effect.fn.Return<
  PreparedPicture,
  ArchiveToolError,
  FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unreadable = (cause: unknown) =>
    new ArchiveToolError({ tool: "ffmpeg", reason: "unreadable", cause });
  const format = pictureFormat(
    yield* readBytes(input.source, 64).pipe(Effect.mapError(unreadable)),
  );
  if (format === "png" || format === "jpeg" || format === "webp") {
    const target = path.join(input.directory, `picture.${format === "jpeg" ? "jpg" : format}`);
    yield* fileSystem.copyFile(input.source, target).pipe(Effect.mapError(unreadable));
    return { paths: [target] };
  }
  const still = path.join(input.directory, "picture.png");
  // Older ffmpeg versions return one tile of a tiled HEIC photo without an error.
  if (format === "heif" && (yield* HostProcess.Platform) === "darwin") {
    const converted = yield* runTool("sips", [
      "-s",
      "format",
      "png",
      "-Z",
      String(MODEL_PICTURE_SIZE),
      input.source,
      "--out",
      still,
    ]).pipe(
      Effect.andThen(requireFile("sips", still)),
      Effect.orElseSucceed(() => null),
    );
    if (converted !== null) return { paths: [converted] };
  }
  if (format !== "gif" && format !== "animated-webp") {
    yield* ffmpeg({
      source: input.source,
      output: [
        "-vf",
        `scale=w='min(${MODEL_PICTURE_SIZE},iw)':h='min(${MODEL_PICTURE_SIZE},ih)':force_original_aspect_ratio=decrease`,
        "-frames:v",
        "1",
        still,
      ],
    });
    return { paths: [yield* requireFile("ffmpeg", still)] };
  }
  const moving = ffmpeg({
    source: input.source,
    output: [
      "-vf",
      "fps=2",
      "-frames:v",
      String(MOVING_PICTURE_FRAMES),
      path.join(input.directory, "moment-%d.png"),
    ],
  }).pipe(
    Effect.andThen(fileSystem.readDirectory(input.directory).pipe(Effect.mapError(unreadable))),
    Effect.map((names) => names.filter((name) => name.startsWith("moment-")).toSorted()),
    Effect.filterOrFail((names) => names.length > 0, unreadable),
    Effect.map((names) => ({ paths: names.map((name) => path.join(input.directory, name)) })),
  );
  if (format === "gif") return yield* moving;
  return yield* moving.pipe(
    Effect.catchIf(
      (error) => error.reason === "unreadable",
      (error) =>
        Effect.gen(function* () {
          const frame = firstWebpFrame(
            yield* fileSystem.readFile(input.source).pipe(Effect.mapError(unreadable)),
          );
          if (frame === null) return yield* error;
          const target = path.join(input.directory, "picture.webp");
          yield* fileSystem.writeFile(target, frame).pipe(Effect.mapError(unreadable));
          return { paths: [target] };
        }),
    ),
  );
});

export const LOOK_SIZE = 64;

/** A picture scaled down to compare it with others. */
export interface PictureLook {
  readonly width: number | null;
  readonly height: number | null;
  /** `LOOK_SIZE` × `LOOK_SIZE` RGB pixels on grey; several when the picture moves. */
  readonly frames: ReadonlyArray<Uint8Array>;
}

const ontoGrey = (rgba: Uint8Array): Uint8Array => {
  const rgb = new Uint8Array(LOOK_SIZE * LOOK_SIZE * 3);
  for (let pixel = 0; pixel < LOOK_SIZE * LOOK_SIZE; pixel++) {
    const alpha = rgba[pixel * 4 + 3]! / 255;
    for (let channel = 0; channel < 3; channel++) {
      rgb[pixel * 3 + channel] = Math.round(alpha * rgba[pixel * 4 + channel]! + (1 - alpha) * 128);
    }
  }
  return rgb;
};

export const readPictureLook = Effect.fn("ArchiveMediaTools.readPictureLook")(function* (input: {
  readonly source: string;
  readonly directory: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const unreadable = (cause: unknown) =>
    new ArchiveToolError({ tool: "ffmpeg", reason: "unreadable", cause });
  const { paths } = yield* preparePicture(input);
  const { width, height } = yield* inspectMedia(paths[0]!);
  const frames = yield* Effect.forEach(paths, (source, index) => {
    const target = path.join(input.directory, `look-${index}.raw`);
    return ffmpeg({
      source,
      output: [
        "-vf",
        `scale=${LOOK_SIZE}:${LOOK_SIZE}:flags=area,format=rgba`,
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        target,
      ],
    }).pipe(
      Effect.andThen(fileSystem.readFile(target).pipe(Effect.mapError(unreadable))),
      Effect.filterOrFail((rgba) => rgba.length === LOOK_SIZE * LOOK_SIZE * 4, unreadable),
      Effect.map(ontoGrey),
    );
  });
  return { width, height, frames } satisfies PictureLook;
});

export const PictureRegion = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type PictureRegion = typeof PictureRegion.Type;

const MIN_REGION = 0.04;
const CROP_SIZE = 1280;

/** Enlarges one region, given in fractions of the picture from its upper left corner. */
export const cropPicture = Effect.fn("ArchiveMediaTools.cropPicture")(function* (input: {
  readonly source: string;
  readonly region: PictureRegion;
  readonly target: string;
}) {
  const within = (value: number, low: number, high: number) =>
    Math.min(high, Math.max(low, Number.isFinite(value) ? value : low));
  const width = within(input.region.width, MIN_REGION, 1);
  const height = within(input.region.height, MIN_REGION, 1);
  const x = within(input.region.x, 0, 1 - width);
  const y = within(input.region.y, 0, 1 - height);
  const part = (value: number) => value.toFixed(4);
  yield* ffmpeg({
    source: input.source,
    output: [
      "-vf",
      `crop=w=iw*${part(width)}:h=ih*${part(height)}:x=iw*${part(x)}:y=ih*${part(y)},scale=w=${CROP_SIZE}:h=${CROP_SIZE}:force_original_aspect_ratio=decrease:flags=lanczos:out_range=full,format=yuv420p`,
      ...JPEG_OUTPUT,
      input.target,
    ],
  });
  return yield* requireFile("ffmpeg", input.target);
});

const Probe = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          codec_type: Schema.optionalKey(Schema.String),
          width: Schema.optionalKey(Schema.Number),
          height: Schema.optionalKey(Schema.Number),
          duration: Schema.optionalKey(Schema.String),
          disposition: Schema.optionalKey(
            Schema.Struct({ attached_pic: Schema.optionalKey(Schema.Number) }),
          ),
          side_data_list: Schema.optionalKey(
            Schema.Array(Schema.Struct({ rotation: Schema.optionalKey(Schema.Number) })),
          ),
        }),
      ),
    ),
    format: Schema.optionalKey(Schema.Struct({ duration: Schema.optionalKey(Schema.String) })),
  }),
);
const decodeProbe = Schema.decodeEffect(Probe);

export interface MediaFacts {
  readonly durationMs: number | null;
  /** As shown, after the rotation a phone stores beside the picture. */
  readonly width: number | null;
  readonly height: number | null;
  readonly hasSound: boolean;
}

export const inspectMedia = Effect.fn("ArchiveMediaTools.inspectMedia")(function* (
  source: string,
): Effect.fn.Return<
  MediaFacts,
  ArchiveToolError,
  FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
> {
  const output = yield* runTool("ffprobe", [
    "-v",
    "error",
    ...UNTRUSTED_INPUT,
    "-show_entries",
    "format=duration:stream=codec_type,width,height,duration:stream_disposition=attached_pic:stream_side_data=rotation",
    "-of",
    "json",
    source,
  ]);
  const probe = yield* decodeProbe(output).pipe(
    Effect.mapError(
      (cause) => new ArchiveToolError({ tool: "ffprobe", reason: "unreadable", cause }),
    ),
  );
  const picture = probe.streams?.find(
    (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1,
  );
  const seconds = Number(probe.format?.duration ?? picture?.duration);
  const rotation = picture?.side_data_list?.find((data) => data.rotation !== undefined)?.rotation;
  const sideways = rotation !== undefined && Math.abs(rotation) % 180 === 90;
  const [width = null, height = null] = sideways
    ? [picture?.height, picture?.width]
    : [picture?.width, picture?.height];
  return {
    durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
    width,
    height,
    hasSound: probe.streams?.some((stream) => stream.codec_type === "audio") ?? false,
  };
});

const KEYFRAMES_ONLY_FROM_MS = 10 * 60_000;

/** When the picture changes abruptly. Long videos are scanned by their key frames only. */
export const findSceneChanges = Effect.fn("ArchiveMediaTools.findSceneChanges")(function* (
  source: string,
  durationMs: number,
) {
  const output = yield* ffmpeg(
    {
      source,
      before: durationMs > KEYFRAMES_ONLY_FROM_MS ? ["-skip_frame", "nokey"] : [],
      output: [
        "-an",
        "-sn",
        "-vf",
        "scale=w=320:h=-2,select='gt(scene,0.3)',metadata=mode=print:file=-",
        "-f",
        "null",
        "-",
      ],
    },
    "10 minutes",
  );
  return [...output.matchAll(/pts_time:(\d+(?:\.\d+)?)/g)].map((match) =>
    Math.round(Number(match[1]) * 1000),
  );
});

const SCENE_SETTLE_MS = 120;
const MIN_FRAME_DISTANCE_MS = 400;

/** One frame every two seconds at first, then ever fewer per second, and never more than 60. */
const videoFrameLimit = (durationMs: number): number => {
  const seconds = durationMs / 1000;
  return Math.round(
    Math.min(60, seconds <= 60 ? Math.max(6, seconds / 2) : 30 + (seconds - 60) / 10),
  );
};

/** Two thirds at regular distances, the rest at scene changes that no regular frame shows. */
export const planVideoFrames = (
  durationMs: number,
  sceneChangesMs: ReadonlyArray<number>,
): ReadonlyArray<number> => {
  const limit = videoFrameLimit(durationMs);
  const regularCount = Math.min(
    Math.ceil((limit * 2) / 3),
    Math.max(1, Math.floor(durationMs / MIN_FRAME_DISTANCE_MS)),
  );
  const step = durationMs / regularCount;
  const regular = Array.from({ length: regularCount }, (_, index) =>
    Math.round((index + 0.5) * step),
  );
  const scenes: number[] = [];
  for (const change of sceneChangesMs) {
    const at = change + SCENE_SETTLE_MS;
    if (
      at < durationMs &&
      [...regular, ...scenes.slice(-1)].every(
        (taken) => Math.abs(taken - at) >= MIN_FRAME_DISTANCE_MS,
      )
    ) {
      scenes.push(at);
    }
  }
  const room = limit - regularCount;
  const spread =
    scenes.length <= room
      ? scenes
      : Array.from(
          { length: room },
          (_, index) => scenes[Math.floor((index * scenes.length) / room)]!,
        );
  return [...regular, ...spread].toSorted((left, right) => left - right);
};

const FRAME_SIZE = 1024;

export const extractFrame = Effect.fn("ArchiveMediaTools.extractFrame")(function* (input: {
  readonly source: string;
  readonly atMs: number;
  readonly target: string;
  readonly size?: number;
}) {
  yield* ffmpeg({
    source: input.source,
    before: ["-ss", (input.atMs / 1000).toFixed(3)],
    output: [
      "-an",
      "-sn",
      "-vf",
      jpegFilter(input.size ?? FRAME_SIZE),
      ...JPEG_OUTPUT,
      input.target,
    ],
  });
  return yield* requireFile("ffmpeg", input.target);
});

// Ten hours is the longest recording the transcription service takes.
const MAX_SOUND_SECONDS = 10 * 60 * 60;

/** The sound track as 16 kHz mono FLAC: lossless for speech, and every ffmpeg can write it. */
export const extractSound = Effect.fn("ArchiveMediaTools.extractSound")(function* (input: {
  readonly source: string;
  readonly target: string;
}) {
  yield* ffmpeg(
    {
      source: input.source,
      output: [
        "-vn",
        "-sn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-t",
        String(MAX_SOUND_SECONDS),
        "-c:a",
        "flac",
        "-f",
        "flac",
        input.target,
      ],
    },
    "10 minutes",
  );
  return yield* requireFile("ffmpeg", input.target);
});

const THUMBNAIL_SIZE = 480;

/** Writes the medium's preview into the archive once; pictures, stickers and videos only. */
export const makeThumbnail = Effect.fn("ArchiveMediaTools.makeThumbnail")(function* (input: {
  readonly paths: ArchivePaths;
  readonly mediaId: string;
  readonly kind: ArchiveMediaKind;
}): Effect.fn.Return<
  { readonly path: string; readonly mimeType: string },
  ArchiveToolError,
  FileSystem.FileSystem | Path.Path | ProcessRunner.ProcessRunner
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Stickers are cut out, so theirs keeps the transparent background.
  const sticker = input.kind === "sticker";
  const extension = sticker ? "png" : "jpg";
  const result = {
    path: path.join(input.paths.thumbs, `${input.mediaId}.${extension}`),
    mimeType: sticker ? "image/png" : "image/jpeg",
  };
  if (yield* fileSystem.exists(result.path).pipe(Effect.orElseSucceed(() => false))) return result;
  const source = archiveMediaFile(input.paths, input.mediaId);
  const failed = (cause: unknown) =>
    new ArchiveToolError({ tool: "ffmpeg", reason: "unreadable", cause });
  yield* Effect.scoped(
    Effect.gen(function* () {
      const directory = yield* fileSystem
        .makeTempDirectoryScoped({ directory: input.paths.thumbs, prefix: ".new-" })
        .pipe(Effect.mapError(failed));
      const target = path.join(directory, `thumbnail.${extension}`);
      if (input.kind === "video") {
        const { durationMs } = yield* inspectMedia(source);
        const atMs = Math.min(1000, (durationMs ?? 0) / 10);
        yield* extractFrame({ source, atMs, target, size: THUMBNAIL_SIZE });
      } else {
        const [first] = (yield* preparePicture({ source, directory })).paths;
        yield* ffmpeg({
          source: first ?? source,
          output: sticker
            ? [
                "-vf",
                `scale=w='min(${THUMBNAIL_SIZE},iw)':h='min(${THUMBNAIL_SIZE},ih)':force_original_aspect_ratio=decrease`,
                "-frames:v",
                "1",
                target,
              ]
            : ["-vf", jpegFilter(THUMBNAIL_SIZE), ...JPEG_OUTPUT, target],
        });
        yield* requireFile("ffmpeg", target);
      }
      yield* fileSystem.rename(target, result.path).pipe(Effect.mapError(failed));
    }),
  );
  return result;
});

const MAX_PDF_PAGES = 500;

/** The text of each page; a page without any is a scan or empty. */
export const readPdfPages = Effect.fn("ArchiveMediaTools.readPdfPages")(function* (source: string) {
  const text = yield* runTool("pdftotext", [
    "-enc",
    "UTF-8",
    "-l",
    String(MAX_PDF_PAGES),
    source,
    "-",
  ]);
  const pages = text.split("\f").map((page) => page.trim());
  return pages.length > 1 && pages.at(-1) === "" ? pages.slice(0, -1) : pages;
});

export const renderPdfPage = Effect.fn("ArchiveMediaTools.renderPdfPage")(function* (input: {
  readonly source: string;
  readonly page: number;
  readonly directory: string;
}) {
  const path = yield* Path.Path;
  const target = path.join(input.directory, `page-${input.page}`);
  yield* runTool("pdftoppm", [
    "-f",
    String(input.page),
    "-l",
    String(input.page),
    "-singlefile",
    "-scale-to",
    "1600",
    "-jpeg",
    input.source,
    target,
  ]);
  return yield* requireFile("pdftoppm", `${target}.jpg`);
});

const CONTACT_FIELDS: Readonly<Record<string, string>> = {
  FN: "Name",
  NICKNAME: "Nickname",
  ORG: "Organisation",
  TITLE: "Job title",
  TEL: "Phone",
  EMAIL: "Email",
  ADR: "Address",
  URL: "Website",
  BDAY: "Birthday",
  NOTE: "Note",
  IMPP: "Messenger",
};

const decodeQuotedPrintable = (value: string) => {
  try {
    return decodeURIComponent(value.replaceAll("%", "%25").replace(/=([0-9A-F]{2})/gi, "%$1"));
  } catch {
    return value;
  }
};

/** Joins the lines a vCard folds: by a leading space, or by a trailing `=` in quoted-printable values. */
const unfoldCard = (file: string): ReadonlyArray<string> => {
  const lines: string[] = [];
  for (const line of file.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const open = lines.at(-1);
    if (open !== undefined && open.endsWith("=") && /QUOTED-PRINTABLE/i.test(open)) {
      lines[lines.length - 1] = open.slice(0, -1) + line;
    } else if (open !== undefined && /^[ \t]/.test(line)) {
      lines[lines.length - 1] = open + line.slice(1);
    } else {
      lines.push(line);
    }
  }
  return lines;
};

/** A vCard file as plain text: one block per contact, one `Label: value` line per field. */
export const readContactCards = (file: string): string => {
  const contacts: string[][] = [];
  for (const line of unfoldCard(file)) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      contacts.push([]);
      continue;
    }
    const match = /^(?:[\w-]+\.)?([\w-]+)((?:;[^:]*)?):(.*)$/.exec(line);
    if (match === null) continue;
    const [, name = "", parameters = "", raw = ""] = match;
    const label = CONTACT_FIELDS[name.toUpperCase()];
    if (label === undefined) continue;
    const value = (/QUOTED-PRINTABLE/i.test(parameters) ? decodeQuotedPrintable(raw) : raw)
      .split(/(?<!\\);/)
      .map((part) =>
        part
          .replaceAll(/\\n/gi, " ")
          .replaceAll(/\\([,;\\])/g, "$1")
          .trim(),
      )
      .filter((part) => part !== "")
      .join(", ");
    if (value !== "") contacts.at(-1)?.push(`${label}: ${value}`);
  }
  return contacts
    .filter((fields) => fields.length > 0)
    .map((fields) => fields.join("\n"))
    .join("\n\n");
};

const SIGNATURES: ReadonlyArray<readonly [signature: string, offset: number, type: string]> = [
  ["%PDF-", 0, "PDF document"],
  ["PK\u0003\u0004", 0, "ZIP archive, which Word, Excel, PowerPoint and Pages files also are"],
  ["Rar!", 0, "RAR archive"],
  ["7z¼¯", 0, "7-Zip archive"],
  ["\u001f\u008b", 0, "gzip archive"],
  ["ÐÏ\u0011à", 0, "older Microsoft Office document"],
  ["SQLite format 3", 0, "SQLite database"],
  ["{\\rtf", 0, "RTF document"],
  ["MZ", 0, "Windows program"],
  ["\u007fELF", 0, "Linux program"],
  ["Ïúíþ", 0, "macOS program"],
  ["OggS", 0, "Ogg audio"],
  ["ID3", 0, "MP3 audio"],
  ["fLaC", 0, "FLAC audio"],
  ["RIFF", 0, "RIFF media file"],
  ["ftyp", 4, "MP4 or QuickTime media file"],
];

const READ_BYTES = 512 * 1024;
const MIN_STRING_CHARS = 6;

const decodeText = (bytes: Uint8Array, complete: boolean): string | null => {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  try {
    const text = new TextDecoder(utf16 ? "utf-16le" : "utf-8", { fatal: true }).decode(bytes, {
      stream: !complete,
    });
    return /[\u0000-\u0008\u000e-\u001a]/.test(text) ? null : text;
  } catch {
    return null;
  }
};

interface FileFacts {
  readonly type: string;
  readonly sizeBytes: number;
  /** The whole text of a text file, or the readable strings of a binary one, as far as it was read. */
  readonly text: string;
  readonly isText: boolean;
  readonly complete: boolean;
}

/** Reads the start of any file as data: its type by signature, and what is readable in it. */
export const readFileFacts = Effect.fn("ArchiveMediaTools.readFileFacts")(function* (
  source: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const sizeBytes = Number((yield* fileSystem.stat(source)).size);
  const bytes = yield* readBytes(source, READ_BYTES);
  const complete = sizeBytes <= READ_BYTES;
  const head = ascii(bytes, 0, 64);
  const signature = SIGNATURES.find(([mark, offset]) => head.startsWith(mark, offset));
  const text = decodeText(bytes, complete);
  const isText = text !== null && signature?.[2] !== "PDF document";
  return {
    type: signature?.[2] ?? (isText ? "text file" : "unknown binary file"),
    sizeBytes,
    text: isText
      ? text
      : (
          bytes
            .toString("utf8")
            .match(new RegExp(`[\\p{L}\\p{N}\\p{P}\\p{Zs}]{${MIN_STRING_CHARS},}`, "gu")) ?? []
        ).join("\n"),
    isText,
    complete,
  } satisfies FileFacts;
});

export const isPdf = (facts: FileFacts) => facts.type === "PDF document";
export const isContactCard = (facts: FileFacts) =>
  facts.isText && /^﻿?\s*BEGIN:VCARD/i.test(facts.text);
