// @effect-diagnostics nodeBuiltinImport:off -- reads exported rows of any total size line by line, which needs Node streams.
import * as NodeFS from "node:fs";

/** Keeps the work between two batches, such as one transaction, well under 50 ms. */
const READ_BYTES = 96 * 1024;
const LINE_MAX_CHARS = 64 * 1024 * 1024;

/** The lines of a text file in small batches. */
export const fileLines = async function* (path: string): AsyncGenerator<ReadonlyArray<string>> {
  let rest = "";
  for await (const chunk of NodeFS.createReadStream(path, {
    encoding: "utf8",
    highWaterMark: READ_BYTES,
  })) {
    const lines = (rest + (chunk as string)).split("\n");
    rest = lines.pop()!;
    if (rest.length > LINE_MAX_CHARS) throw new Error("A line is too long.");
    if (lines.length > 0) yield lines;
  }
  if (rest !== "") yield [rest];
};
