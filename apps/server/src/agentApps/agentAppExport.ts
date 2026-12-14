// @effect-diagnostics nodeBuiltinImport:off -- an app's files stream between disk and one ZIP file.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  AGENT_APP_EXPORT_ENTRY,
  AGENT_APP_EXPORT_VERSION,
  AgentAppExport,
  type AgentAppExportContents,
  AgentAppFile,
  AgentAppInvalidError,
  type AgentAppManifest,
  type AgentArchiveError,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { fileLines } from "../agentArchive/fileLines.ts";
import { extractZip } from "../agentArchive/zipExtract.ts";
import type { ZipEntry } from "../agentArchive/zipWriter.ts";
import * as AgentAppData from "./AgentAppData.ts";

// An app as one ZIP file: the app itself, and on request its records as JSON lines and its files under
// their names. Rows instead of the database file: what comes in is another person's file, and SQLite
// should never open one.

const RECORDS = "records.jsonl";
const FILE_INDEX = "files.json";
const FILES = "files/";
const NAME_MAX_CHARS = 100;

const encodeApp = Schema.encodeSync(Schema.fromJsonString(AgentAppExport));
const FileIndex = Schema.fromJsonString(Schema.Array(AgentAppFile));
const encodeFileIndex = Schema.encodeSync(FileIndex);
const decodeFileIndex = Schema.decodeUnknownEffect(FileIndex);

export const exportTime = DateTime.withCurrentZoneLocal(DateTime.nowInCurrentZone);

export const exportFileName = (appName: string, at: DateTime.DateTime) => {
  const name = appName
    .replace(/[/\\:\s\p{Cc}]+/gu, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/^[\s.]+/, "")
    .slice(0, NAME_MAX_CHARS)
    .trim();
  const { year, month, day } = DateTime.toParts(at);
  const date = [year, month, day].map((part) => String(part).padStart(2, "0")).join("-");
  return `${name === "" ? "App" : name} ${date}.zip`;
};

/** The entry every export starts with. Projects, models and chats belong to the environment and stay out. */
export const exportedAppEntry = (
  app: AgentAppManifest,
  contents: AgentAppExportContents,
): ZipEntry => ({
  name: AGENT_APP_EXPORT_ENTRY,
  content: Buffer.from(
    encodeApp({
      format: "t3-app",
      version: AGENT_APP_EXPORT_VERSION,
      name: app.name,
      description: app.description,
      document: app.document,
      hosts: app.hosts,
      credentials: app.credentials,
      agents: app.agents ?? false,
      permissions: app.permissions,
      contents,
    }),
  ),
});

export const appExportEntries = async function* (input: {
  readonly app: AgentAppManifest;
  /** The app's database and how many records it holds, when they go along. */
  readonly records: { readonly database: string; readonly count: number } | null;
  readonly files: ReadonlyArray<AgentAppFile>;
  readonly filesDirectory: string;
}): AsyncGenerator<ZipEntry> {
  const { app, records, files, filesDirectory } = input;
  yield exportedAppEntry(app, {
    archive: false,
    records: records?.count ?? 0,
    files: files.length,
  });
  if (records !== null && records.count > 0) {
    yield {
      name: RECORDS,
      content: { chunks: AgentAppData.exportRecords(records.database), compress: true },
    };
  }
  if (files.length === 0) return;
  yield { name: FILE_INDEX, content: Buffer.from(encodeFileIndex(files)) };
  for (const { name, mimeType } of files) {
    const path = NodePath.join(filesDirectory, name);
    // Deleted since the export began.
    if (!NodeFS.existsSync(path)) continue;
    yield {
      name: `${FILES}${name}`,
      content: {
        chunks: NodeFS.createReadStream(path, { highWaterMark: 1024 * 1024 }),
        compress: /^text\/|json|xml/i.test(mimeType),
      },
    };
  }
};

const damaged = () =>
  new AgentAppInvalidError({
    reason: "This file is damaged or incomplete. Export the app again and use the new file.",
  });

/** The extractor explains its refusals in terms of chat exports; only a full disk reads the same here. */
const extractFailure = (error: AgentArchiveError) =>
  error.code === "failed" ? new AgentAppInvalidError({ reason: error.reason }) : damaged();

const isPlainMimeType = (mimeType: string) => /^[\x20-\x7e]{1,200}$/.test(mimeType);

/** Unpacks an exported app into `directory`, which belongs to this call alone, and checks all it holds. */
export const unpackAppExport = Effect.fn("agentAppExport.unpack")(function* (input: {
  readonly archivePath: string;
  readonly directory: string;
  readonly maxFiles: number;
  readonly maxBytes: number;
  readonly isFileName: (name: string) => boolean;
}) {
  const { directory, isFileName, maxBytes, maxFiles } = input;
  const extracted = yield* extractZip({
    archivePath: input.archivePath,
    directory,
    onProgress: () => Effect.void,
    // The app's own limits bound what unpacks, so a file of repeated bytes may compress as well as it likes.
    limits: { entries: maxFiles + 3, totalBytes: maxBytes, ratioFromBytes: Infinity },
  }).pipe(Effect.mapError(extractFailure));
  const pathOf = (storedAs: string) => NodePath.join(directory, storedAs);
  const byName = new Map(extracted.map((file) => [file.name, file]));
  if (!byName.has(AGENT_APP_EXPORT_ENTRY)) return yield* damaged();

  const index = byName.get(FILE_INDEX);
  const listed =
    index === undefined
      ? []
      : yield* Effect.tryPromise({
          try: () => NodeFS.promises.readFile(pathOf(index.storedAs), "utf8"),
          catch: damaged,
        }).pipe(Effect.flatMap(decodeFileIndex), Effect.mapError(damaged));
  const known = new Map(listed.map((file) => [file.name, file]));
  const files: Array<{ readonly file: AgentAppFile; readonly path: string }> = [];
  for (const { name: entry, storedAs, sizeBytes } of extracted) {
    if (!entry.startsWith(FILES)) continue;
    const name = entry.slice(FILES.length);
    const file = known.get(name);
    if (file === undefined || !isFileName(name)) return yield* damaged();
    files.push({
      file: {
        name,
        sizeBytes,
        mimeType: isPlainMimeType(file.mimeType) ? file.mimeType : "application/octet-stream",
        uploadedAt: file.uploadedAt,
      },
      path: pathOf(storedAs),
    });
  }

  const rows = byName.get(RECORDS);
  if (rows === undefined) return { files, database: null };
  const database = pathOf("records.sqlite");
  yield* AgentAppData.importRecords(
    database,
    Stream.fromAsyncIterable(fileLines(pathOf(rows.storedAs)), damaged),
    damaged,
  );
  return { files, database };
});
