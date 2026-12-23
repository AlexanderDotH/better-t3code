import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import sharp from "sharp";

export class DesktopIconGenerationError extends Schema.TaggedError<DesktopIconGenerationError>()(
  "DesktopIconGenerationError",
  {
    platform: Schema.Literal("mac"),
    sourcePath: Schema.String,
    targetPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Could not generate the Desktop macOS icon from ${this.sourcePath}`;
  }
}

// Small macOS renditions use planar ARGB with icon RLE, not PNG data.
function encodeMacArgbIcon(rgba: Buffer): Buffer {
  const pixelCount = rgba.length / 4;
  const chunks = [Buffer.from("ARGB")];
  for (const channel of [3, 0, 1, 2]) {
    const plane = Buffer.alloc(pixelCount);
    for (let index = 0; index < pixelCount; index++) {
      const value = rgba[index * 4 + channel]!;
      plane[index] = channel === 3 ? value : Math.round((value * rgba[index * 4 + 3]!) / 255);
    }
    let offset = 0;
    const repeatedLength = (start: number) => {
      let length = 1;
      while (
        length < 130 &&
        start + length < pixelCount &&
        plane[start + length] === plane[start]
      ) {
        length++;
      }
      return length;
    };
    while (offset < pixelCount) {
      const repeated = repeatedLength(offset);
      if (repeated >= 3) {
        chunks.push(Buffer.from([repeated + 125, plane[offset]!]));
        offset += repeated;
        continue;
      }
      const start = offset++;
      while (offset - start < 128 && offset < pixelCount && repeatedLength(offset) < 3) offset++;
      chunks.push(Buffer.from([offset - start - 1]), plane.subarray(start, offset));
    }
  }
  // Icon Services needs a sentinel after the final run to decode its last pixels.
  return Buffer.concat([...chunks, Buffer.alloc(1)]);
}

async function drawMacIconSet(sourcePng: string): Promise<Buffer> {
  const entries = await Promise.all(
    (
      [
        ["ic04", 16, "argb"],
        ["ic05", 32, "argb"],
        ["ic11", 32, "png"],
        ["ic12", 64, "png"],
        ["ic07", 128, "png"],
        ["ic13", 256, "png"],
        ["ic08", 256, "png"],
        ["ic14", 512, "png"],
        ["ic09", 512, "png"],
        ["ic10", 1024, "png"],
      ] as const
    ).map(async ([type, size, encoding]) => {
      const image = sharp(sourcePng)
        .resize(size, size, { fit: "fill" })
        .toColourspace("srgb")
        .ensureAlpha();
      return {
        type,
        data:
          encoding === "argb"
            ? encodeMacArgbIcon(await image.raw().toBuffer())
            : await image.png().toBuffer(),
      };
    }),
  );
  const totalLength = 8 + entries.reduce((length, entry) => length + 8 + entry.data.length, 0);
  const icns = Buffer.allocUnsafe(totalLength);
  icns.write("icns", 0, 4, "ascii");
  icns.writeUInt32BE(totalLength, 4);
  let offset = 8;
  for (const entry of entries) {
    icns.write(entry.type, offset, 4, "ascii");
    icns.writeUInt32BE(entry.data.length + 8, offset + 4);
    entry.data.copy(icns, offset + 8);
    offset += entry.data.length + 8;
  }
  return icns;
}

export const generateBetterT3MacIcons = Effect.fn("generateBetterT3MacIcons")(function* (input: {
  readonly sourcePng: string;
  readonly iconPngPath: string;
  readonly iconIcnsPath: string;
  readonly verbose: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const failedAt = (targetPath: string) => (cause: unknown) =>
    new DesktopIconGenerationError({
      platform: "mac",
      sourcePath: input.sourcePng,
      targetPath,
      cause,
    });

  yield* Effect.tryPromise({
    try: () =>
      sharp(input.sourcePng).resize(512, 512, { fit: "fill" }).png().toFile(input.iconPngPath),
    catch: failedAt(input.iconPngPath),
  });

  const icns = yield* Effect.tryPromise({
    try: () => drawMacIconSet(input.sourcePng),
    catch: failedAt(input.iconIcnsPath),
  });
  yield* fs.writeFile(input.iconIcnsPath, icns).pipe(Effect.mapError(failedAt(input.iconIcnsPath)));

  if (input.verbose) {
    yield* Effect.log("[desktop-artifact] Generated macOS PNG and ICNS icons.");
  }
});
