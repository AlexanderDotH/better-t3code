// @effect-diagnostics nodeBuiltinImport:off -- one pass inflates, hashes, checks and writes each file, which needs Node streams.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeZlib from "node:zlib";

import { AgentArchiveError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Yauzl from "yauzl";

import { openZipArchive } from "../zipArchive.ts";

export interface ZipLimits {
  readonly entries: number;
  /** Limit expansion of untrusted data without charging for bytes already in the ZIP. */
  readonly expansionBytes: number;
  /** Applies from `ratioFromBytes` on; small files of repeated bytes compress far better than that. */
  readonly ratio: number;
  readonly ratioFromBytes: number;
}

const ZIP_LIMITS: ZipLimits = {
  entries: 100_000,
  expansionBytes: 20 * 1024 * 1024 * 1024,
  ratio: 200,
  ratioFromBytes: 10 * 1024 * 1024,
};

export interface ExtractedFile {
  /** The name in the archive, with its folders. Only data: it never becomes a path. */
  readonly name: string;
  /** The generated name under the target directory. */
  readonly storedAs: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

const UNIX_FILE_TYPE = 0o170000;
const UNIX_FILE = 0o100000;
const UNIX_DIRECTORY = 0o040000;
const UNIX_LINK = 0o120000;
const ENCRYPTED = 0x1 | 0x40;

const unreadable = (reason: string) => new AgentArchiveError({ code: "unreadable", reason });
const damaged = () =>
  unreadable(
    "This ZIP file is damaged or incomplete. Export the chat again and upload the new file.",
  );
const encrypted = () =>
  unreadable("This ZIP file is protected with a password. Upload the export without one.");

const openFailure = (_detail: string, cause: unknown) => {
  const message = cause instanceof Error ? cause.message : "";
  if (message.includes("encryption")) return encrypted();
  if (message.includes("not a zip file")) {
    return unreadable(
      "This file is not a complete ZIP file. Upload the ZIP file that the chat export created.",
    );
  }
  return damaged();
};

const UTF8_NAME = 0x800;
const UNICODE_PATH_FIELD = 0x7075;

const decodeName = (entry: Yauzl.Entry) => {
  const declared = Yauzl.getFileNameLowLevel(
    entry.generalPurposeBitFlag,
    entry.fileNameRaw,
    entry.extraFields,
    true,
  );
  if (
    (entry.generalPurposeBitFlag & UTF8_NAME) !== 0 ||
    entry.extraFields.some((field) => field.id === UNICODE_PATH_FIELD)
  ) {
    return declared;
  }
  // iOS writes UTF-8 names without the flag that says so.
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(entry.fileNameRaw);
  } catch {
    return declared;
  }
};

/** What the Finder and file managers add when somebody packs an export again. */
const isPackingLeftover = (name: string) =>
  /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i.test(name);

const isOutOfSpace = (cause: unknown) =>
  cause instanceof Error && "code" in cause && (cause.code === "ENOSPC" || cause.code === "EDQUOT");

const writeFailure = (cause: unknown) =>
  isOutOfSpace(cause)
    ? new AgentArchiveError({
        code: "failed",
        reason: "The disk is full. Free some space, then import the file again.",
      })
    : damaged();

const checkEntry = (entry: Yauzl.Entry, name: string, limits: ZipLimits) => {
  const isDirectory = name.endsWith("/");
  const type = (entry.externalFileAttributes >>> 16) & UNIX_FILE_TYPE;
  if ((entry.generalPurposeBitFlag & ENCRYPTED) !== 0) return encrypted();
  if (type === UNIX_LINK) {
    return unreadable(
      "This ZIP file contains links to other files. Upload the original chat export.",
    );
  }
  if (
    name === "" ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    Yauzl.validateFileName(name) !== null ||
    (type !== 0 && type !== (isDirectory ? UNIX_DIRECTORY : UNIX_FILE))
  ) {
    return unreadable(
      "This ZIP file contains a file with an unsafe name or type. Upload the original chat export.",
    );
  }
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    return unreadable(
      "This ZIP file uses a compression that is not supported. Upload the original chat export.",
    );
  }
  if (
    entry.uncompressedSize >= limits.ratioFromBytes &&
    entry.uncompressedSize > entry.compressedSize * limits.ratio
  ) {
    return unreadable(
      "A file in this ZIP file would unpack to an implausible size. Upload the original chat export.",
    );
  }
  return null;
};

/**
 * Unpacks every file into `directory` under a generated name. Looks at all entries first, so a
 * refused archive leaves nothing behind but the directory.
 */
export const extractZip = Effect.fn("zipExtract.extractZip")(function* (input: {
  readonly archivePath: string;
  /** Must exist and belong to this call alone. */
  readonly directory: string;
  readonly onProgress: (fraction: number) => Effect.Effect<void, AgentArchiveError>;
  readonly limits?: Partial<ZipLimits>;
}) {
  const limits = { ...ZIP_LIMITS, ...input.limits };
  const archive = yield* openZipArchive(input.archivePath, openFailure, { rawNames: true });
  const tooMany = unreadable(
    `This ZIP file contains more than ${limits.entries.toLocaleString("en-US")} files. Export the chat without other files.`,
  );
  if (archive.entryCount > limits.entries) return yield* tooMany;

  const archiveBytes = yield* Effect.tryPromise({
    try: () => NodeFS.promises.stat(input.archivePath).then((stats) => stats.size),
    catch: damaged,
  });
  const entries: Array<{ readonly entry: Yauzl.Entry; readonly name: string }> = [];
  const names = new Set<string>();
  let totalBytes = 0;
  let compressedBytes = 0;
  let expansionBytes = 0;
  for (;;) {
    const entry = yield* archive.next;
    if (entry === null) break;
    const name = decodeName(entry);
    const problem = checkEntry(entry, name, limits);
    if (problem !== null) return yield* problem;
    if (names.has(name)) {
      return yield* unreadable(
        "This ZIP file contains two files with the same name. Upload the original chat export.",
      );
    }
    names.add(name);
    totalBytes += entry.uncompressedSize;
    compressedBytes += entry.compressedSize;
    expansionBytes += Math.max(0, entry.uncompressedSize - entry.compressedSize);
    if (expansionBytes > limits.expansionBytes) {
      return yield* unreadable("The files in this ZIP would expand too much during import.");
    }
    // Entries that share their compressed bytes are how small archives unpack to huge ones.
    if (compressedBytes > archiveBytes) return yield* damaged();
    if (!name.endsWith("/") && !isPackingLeftover(name)) entries.push({ entry, name });
  }

  const disk = yield* Effect.promise(() =>
    NodeFS.promises.statfs(input.directory).catch(() => null),
  );
  if (disk && totalBytes > disk.bavail * disk.bsize) {
    return yield* new AgentArchiveError({
      code: "failed",
      reason: "There is not enough disk space to unpack the archive.",
    });
  }
  const files: ExtractedFile[] = [];
  let writtenBytes = 0;
  for (const { entry, name } of entries) {
    const storedAs = String(files.length + 1).padStart(6, "0");
    const hash = NodeCrypto.createHash("sha256");
    let crc = 0;
    let sizeBytes = 0;
    yield* Effect.gen(function* () {
      const readable = yield* archive.streamEntry(entry);
      yield* Effect.tryPromise({
        try: (signal) =>
          NodeStreamPromises.pipeline(
            readable,
            new NodeStream.Transform({
              transform(chunk: Buffer, _encoding, done) {
                hash.update(chunk);
                crc = NodeZlib.crc32(chunk, crc);
                sizeBytes += chunk.length;
                done(null, chunk);
              },
            }),
            NodeFS.createWriteStream(NodePath.join(input.directory, storedAs), {
              flags: "wx",
              mode: 0o600,
            }),
            { signal },
          ),
        catch: writeFailure,
      });
    }).pipe(Effect.scoped);
    if (crc !== entry.crc32) return yield* damaged();
    files.push({ name, storedAs, sha256: hash.digest("hex"), sizeBytes });
    writtenBytes += sizeBytes;
    yield* input.onProgress(totalBytes === 0 ? 1 : writtenBytes / totalBytes);
  }
  return files;
}, Effect.scoped);
