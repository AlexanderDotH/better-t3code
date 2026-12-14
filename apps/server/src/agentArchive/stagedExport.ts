// @effect-diagnostics nodeBuiltinImport:off -- the files sit beside node:sqlite's, and hashing needs Node streams.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";

import { AgentArchiveError, type ArchiveIssue, type ArchiveMediaKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  type ChatExportEntry,
  type ChatExportFormat,
  type ChatExportLayout,
  type ChatExportUnparsed,
  comparableFileName,
  entryIdentityParts,
  exportShape,
  layoutFromFormat,
  makeChatExportParser,
  makeLayoutScanner,
  mediaTypeOf,
} from "./chatExportParser.ts";
import { BACKUP_ENTRY } from "./archiveBackup.ts";
import { extractZip, type ExtractedFile } from "./zipExtract.ts";

const FILES = "files";
const MANIFEST = "manifest.json";
/** About a million messages. The text is the only part of an export that is held in memory. */
const CHAT_MAX_BYTES = 100 * 1024 * 1024;
const PROBE_BYTES = 64 * 1024;
/** Under 10 ms of work between two turns of the event loop. */
const LINES_PER_TURN = 2_000;
const CONTEXT_MAX_CHARS = 300;

const StagedFile = Schema.Struct({
  name: Schema.String,
  storedAs: Schema.String.check(Schema.isPattern(/^\d+$/)),
  sha256: Schema.String,
  sizeBytes: Schema.Number,
});
const Manifest = Schema.fromJsonString(
  Schema.Struct({
    /** Of the uploaded ZIP file. */
    sha256: Schema.String,
    /** Null for an archive another T3 Code exported. */
    chat: Schema.NullOr(StagedFile),
    files: Schema.Array(StagedFile),
  }),
);
const decodeManifest = Schema.decodeUnknownEffect(Manifest);
const encodeManifest = Schema.encodeSync(Manifest);

export interface ExportMedium {
  /** The SHA-256 of its bytes. */
  readonly id: string;
  readonly name: string;
  readonly kind: ArchiveMediaKind;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Where the unpacked file waits. */
  readonly path: string;
}

export interface ExportMessage {
  readonly entry: ChatExportEntry;
  readonly media: {
    readonly id: string | null;
    readonly name: string | null;
    readonly kind: ArchiveMediaKind;
    readonly state: "present" | "missing" | "omitted";
  } | null;
}

export interface ExportIssue {
  readonly kind: ArchiveIssue["kind"];
  readonly raw: string;
  readonly sentAt: string | null;
  /** Index of the message it is about. */
  readonly message: number | null;
  readonly context: {
    /** The files it is about: the candidates, or the one nobody refers to. */
    readonly mediaIds: ReadonlyArray<string>;
    /** The entries around an unreadable line. */
    readonly before?: string;
    readonly after?: string;
  };
}

export interface ChatExport {
  readonly sha256: string;
  readonly platform: ChatExportLayout["platform"];
  readonly messages: ReadonlyArray<ExportMessage>;
  /** Every distinct file, whether a message points at it or not. */
  readonly media: ReadonlyMap<string, ExportMedium>;
  readonly issues: ReadonlyArray<ExportIssue>;
  readonly unparsedLines: number;
}

const gone = () =>
  new AgentArchiveError({
    code: "failed",
    reason: "The unpacked export is no longer complete. Import the file again.",
  });

const hashFile = (path: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const hash = NodeCrypto.createHash("sha256");
      await NodeStreamPromises.pipeline(NodeFS.createReadStream(path), hash, { signal });
      return hash.digest("hex");
    },
    catch: () =>
      new AgentArchiveError({
        code: "failed",
        reason: "The uploaded file could not be read. Upload it again.",
      }),
  });

const readText = Effect.fn("stagedExport.readText")(function* (path: string, maxBytes: number) {
  return yield* Effect.tryPromise({
    try: async () => {
      const file = await NodeFS.promises.open(path);
      try {
        const buffer = Buffer.alloc(Math.min(maxBytes, (await file.stat()).size));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        return new TextDecoder("utf-8").decode(buffer.subarray(0, bytesRead));
      } finally {
        await file.close();
      }
    },
    catch: gone,
  });
});

const baseName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** The chat itself, not a text file somebody sent in it. */
const findChat = Effect.fn("stagedExport.findChat")(function* (
  directory: string,
  files: ReadonlyArray<ExtractedFile>,
) {
  const ranked = [];
  for (const file of files) {
    const name = comparableFileName(baseName(file.name));
    if (!/\.txt$/i.test(name)) continue;
    const scanner = makeLayoutScanner();
    const head = yield* readText(NodePath.join(directory, file.storedAs), PROBE_BYTES);
    for (const line of head.split("\n")) scanner.push(line);
    ranked.push({
      file,
      score:
        (scanner.finish() === null ? 0 : 2) +
        (/^(?:_chat\.txt$|WhatsApp[ -]Chat )/i.test(name) ? 1 : 0),
    });
  }
  ranked.sort(
    (left, right) => right.score - left.score || right.file.sizeBytes - left.file.sizeBytes,
  );
  return ranked[0]?.file;
});

/** Unpacks an uploaded export into `directory`, which must not exist yet. */
export const stageExport = Effect.fn("stagedExport.stageExport")(function* (input: {
  readonly archivePath: string;
  readonly directory: string;
  readonly onProgress: (fraction: number) => Effect.Effect<void, AgentArchiveError>;
}) {
  const files = NodePath.join(input.directory, FILES);
  yield* Effect.tryPromise({
    try: () => NodeFS.promises.mkdir(files, { recursive: true, mode: 0o700 }),
    catch: gone,
  });
  const extracted = yield* extractZip({
    archivePath: input.archivePath,
    directory: files,
    onProgress: (fraction) => input.onProgress(fraction * 0.95),
  });
  const isBackup = extracted.some((file) => file.name === BACKUP_ENTRY);
  const chat = isBackup ? null : yield* findChat(files, extracted);
  if (chat === undefined) {
    return yield* new AgentArchiveError({
      code: "unreadable",
      reason:
        "This ZIP file holds no chat. Export the chat in WhatsApp and upload the ZIP file it creates.",
    });
  }
  if (chat !== null && chat.sizeBytes > CHAT_MAX_BYTES) {
    return yield* new AgentArchiveError({
      code: "unreadable",
      reason: `The chat's text is larger than ${CHAT_MAX_BYTES / 1024 / 1024} MB, which is the most an import can read.`,
    });
  }
  const manifest = encodeManifest({
    sha256: yield* hashFile(input.archivePath),
    chat,
    files: extracted.filter((file) => file !== chat),
  });
  yield* Effect.tryPromise({
    try: () =>
      NodeFS.promises.writeFile(NodePath.join(input.directory, MANIFEST), manifest, {
        mode: 0o600,
      }),
    catch: gone,
  });
});

const readManifest = Effect.fn("stagedExport.readManifest")(function* (directory: string) {
  const text = yield* Effect.tryPromise({
    try: () => NodeFS.promises.readFile(NodePath.join(directory, MANIFEST), "utf8"),
    catch: gone,
  });
  return yield* decodeManifest(text).pipe(Effect.mapError(gone));
});

const readChatManifest = Effect.fnUntraced(function* (directory: string) {
  const { chat, ...manifest } = yield* readManifest(directory);
  return chat === null ? yield* gone() : { ...manifest, chat };
});

/** The unpacked files of an exported archive; null when the upload was a chat. */
export const readStagedBackup = Effect.fn("stagedExport.readStagedBackup")(function* (
  directory: string,
) {
  const { chat, files } = yield* readManifest(directory);
  if (chat !== null) return null;
  return files.map((file) => ({ ...file, path: NodePath.join(directory, FILES, file.storedAs) }));
});

const eachLine = Effect.fnUntraced(function* (text: string, push: (line: string) => void) {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (let count = 1; at < text.length; count++) {
    const end = text.indexOf("\n", at);
    const next = end === -1 ? text.length : end;
    push(text.slice(at, text.charCodeAt(next - 1) === 13 && next > at ? next - 1 : next));
    at = next + 1;
    if (count % LINES_PER_TURN === 0) yield* Effect.yieldNow;
  }
});

/** What the first lines look like, for a model that names the format. Holds no word of the chat. */
export const readExportShape = Effect.fn("stagedExport.readExportShape")(function* (
  directory: string,
) {
  const { chat } = yield* readChatManifest(directory);
  const text = yield* readText(NodePath.join(directory, FILES, chat.storedAs), PROBE_BYTES);
  return exportShape(text.split("\n").filter((line) => line.trim() !== ""));
});

const nonBlankLines = (text: string) =>
  text.split("\n").filter((line) => line.trim() !== "").length;

/** Reads the staged chat and finds the file behind every attachment. */
export const readExport = Effect.fn("stagedExport.readExport")(function* (
  directory: string,
  format: ChatExportFormat | null,
): Effect.fn.Return<ChatExport, AgentArchiveError> {
  const manifest = yield* readChatManifest(directory);
  const text = yield* readText(
    NodePath.join(directory, FILES, manifest.chat.storedAs),
    CHAT_MAX_BYTES,
  );
  let layout = format === null ? null : layoutFromFormat(format);
  if (format === null) {
    const scanner = makeLayoutScanner();
    yield* eachLine(text, scanner.push);
    layout = scanner.finish();
  }

  const media = new Map<string, ExportMedium>();
  const byName = new Map<string, Set<string>>();
  for (const file of manifest.files) {
    const name = baseName(file.name);
    const key = comparableFileName(name);
    const known = byName.get(key);
    if (known === undefined) byName.set(key, new Set([file.sha256]));
    else known.add(file.sha256);
    if (media.has(file.sha256)) continue;
    media.set(file.sha256, {
      id: file.sha256,
      name,
      ...mediaTypeOf(name),
      sizeBytes: file.sizeBytes,
      path: NodePath.join(directory, FILES, file.storedAs),
    });
  }

  const messages: ExportMessage[] = [];
  const issues: ExportIssue[] = [];
  const unparsed: Array<{ readonly lines: ChatExportUnparsed; readonly next: number }> = [];
  const seen = new Set<string>();
  const mediaOf = (entry: ChatExportEntry): ExportMessage["media"] => {
    if (entry.omitted !== null) {
      return { id: null, name: null, kind: entry.omitted, state: "omitted" };
    }
    if (entry.attachment === null) return null;
    const name = comparableFileName(entry.attachment);
    const candidates = [...(byName.get(name) ?? [])];
    for (const id of candidates) seen.add(id);
    if (candidates.length === 1) {
      const id = candidates[0]!;
      return { id, name, kind: media.get(id)!.kind, state: "present" };
    }
    issues.push({
      kind: candidates.length === 0 ? "missing-file" : "ambiguous-file",
      raw: entry.raw,
      sentAt: entry.sentAt,
      message: messages.length,
      context: { mediaIds: candidates },
    });
    return { id: null, name, kind: mediaTypeOf(name).kind, state: "missing" };
  };
  const parser = makeChatExportParser(layout, {
    entry: (entry) => {
      messages.push({ entry, media: mediaOf(entry) });
    },
    unparsed: (lines) => {
      unparsed.push({ lines, next: messages.length });
    },
  });
  yield* eachLine(text, parser.push);
  parser.finish();

  const around = (index: number) => {
    const raw = messages[index]?.entry.raw;
    return raw === undefined ? undefined : raw.slice(0, CONTEXT_MAX_CHARS);
  };
  for (const { lines, next } of unparsed) {
    const before = around(next - 1);
    const after = around(next);
    issues.push({
      kind: "unparsed-line",
      raw: lines.raw,
      sentAt: null,
      message: null,
      context: {
        mediaIds: [],
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      },
    });
  }
  for (const medium of media.values()) {
    if (seen.has(medium.id)) continue;
    issues.push({
      kind: "unreferenced-file",
      raw: medium.name,
      sentAt: null,
      message: null,
      context: { mediaIds: [medium.id] },
    });
  }
  return {
    sha256: manifest.sha256,
    platform: layout?.platform ?? "unknown",
    messages,
    media,
    issues,
    unparsedLines: unparsed.reduce((sum, { lines }) => sum + nonBlankLines(lines.raw), 0),
  };
});

/** Identical messages are told apart by their order. */
const makeIdentityOf = (personOf: (sender: string) => string | null) => {
  const occurrences = new Map<string, number>();
  return ({ entry, media }: ExportMessage) => {
    const parts = entryIdentityParts({
      entry,
      person: entry.sender === null ? null : personOf(entry.sender),
      mediaId: media?.id ?? null,
    });
    const key = JSON.stringify(parts);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return NodeCrypto.hash("sha256", JSON.stringify([...parts, occurrence]), "hex");
  };
};

/** The identity of every message, by which a later export recognises it. */
export const identify = Effect.fn("stagedExport.identify")(function* (
  messages: ReadonlyArray<ExportMessage>,
  personOf: (sender: string) => string | null,
) {
  const identityOf = makeIdentityOf(personOf);
  const identities: string[] = [];
  for (const message of messages) {
    identities.push(identityOf(message));
    if (identities.length % LINES_PER_TURN === 0) yield* Effect.yieldNow;
  }
  return identities;
});
