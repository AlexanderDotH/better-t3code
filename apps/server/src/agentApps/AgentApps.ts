import {
  AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS,
  AGENT_APP_LARGE_FILE_MAX_BYTES,
  AGENT_APP_MAX_AGENT_STARTS_PER_HOUR,
  AGENT_APP_MAX_FILES,
  AGENT_APP_MAX_RUNNING_AGENTS,
  AGENT_APP_REQUEST_DEFAULT_TIMEOUT_MS,
  AGENT_APP_REQUEST_MAX_TIMEOUT_MS,
  AGENT_APP_RESPONSE_MAX_BYTES,
  AGENT_APP_RESULT_MAX_CHARS,
  AGENT_APP_RPC_UPLOAD_MAX_BYTES,
  AGENT_APP_TOTAL_FILE_MAX_BYTES,
  isAgentAppZip,
  AgentAppAgentStartError,
  AgentAppCredentialMissingError,
  AgentAppFile,
  AgentAppHostNotAllowedError,
  AgentAppId,
  AgentAppJob,
  AgentAppInvalidError,
  type AgentAppSetPreferencesInput,
  AgentAppManifest,
  AgentAppNotFoundError,
  AgentAppRequestFailedError,
  AgentAppTooLargeError,
  type AgentAppClearCredentialInput,
  type AgentAppFileInput,
  type AgentAppReadFileTextInput,
  type AgentAppReadFileTextResult,
  type AgentAppRequestInput,
  type AgentAppRequestResult,
  type AgentAppSaveInput,
  type AgentAppSetCredentialInput,
  type AgentAppSummary,
  type AgentAppUploadFileInput,
  AgentArchiveError,
  type AgentAppPermission,
  type AgentAppAgentStatusInput,
  type AgentAppAgentStatusResult,
  type AgentAppDataInfo,
  type AgentAppDeleteRecordInput,
  type AgentAppDeleteRecordResult,
  type AgentAppListRecordsInput,
  type AgentAppRecord,
  type AgentAppSaveRecordInput,
  type AgentAppPrepareDownloadResult,
  type AgentAppPrepareExportInput,
  type AgentAppPrepareExportResult,
  type AgentAppPrepareUploadInput,
  type AgentAppPrepareUploadResult,
  type AgentAppStartAgentInput,
  ThreadId,
  type ProjectId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { stripAutoReasoning } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ArchiveDatabase from "../agentArchive/ArchiveDatabase.ts";
import { writeZip } from "../agentArchive/zipWriter.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as ServerConfig from "../config.ts";
import { openZipArchive } from "../zipArchive.ts";
import * as AgentAppData from "./AgentAppData.ts";
import { appExportEntries, exportFileName, exportTime, unpackAppExport } from "./agentAppExport.ts";
import { AgentAppThreads } from "./AgentAppThreads.ts";

export const AGENT_APP_UPLOAD_ROUTE_PREFIX = "/api/agent-apps/upload";
export const AGENT_APP_DOWNLOAD_ROUTE_PREFIX = "/api/agent-apps/download";
const TRANSFER_URL_TTL_MS = 10 * 60_000;

type AgentAppMutationError =
  | AgentAppNotFoundError
  | AgentAppInvalidError
  | AgentAppTooLargeError
  | AgentAppCredentialMissingError;

export class AgentApps extends Context.Service<
  AgentApps,
  {
    readonly list: Effect.Effect<ReadonlyArray<AgentAppSummary>>;
    readonly changes: Stream.Stream<ReadonlyArray<AgentAppSummary>>;
    readonly get: (id: string) => Effect.Effect<AgentAppManifest, AgentAppNotFoundError>;
    readonly save: (
      input: AgentAppSaveInput,
    ) => Effect.Effect<AgentAppManifest, AgentAppMutationError>;
    readonly delete: (id: string) => Effect.Effect<void, AgentAppNotFoundError>;
    readonly setCredential: (
      input: AgentAppSetCredentialInput,
    ) => Effect.Effect<void, AgentAppMutationError>;
    readonly clearCredential: (
      input: AgentAppClearCredentialInput,
    ) => Effect.Effect<void, AgentAppMutationError>;
    readonly listFiles: (
      id: string,
    ) => Effect.Effect<ReadonlyArray<AgentAppFile>, AgentAppNotFoundError>;
    readonly uploadFile: (
      input: AgentAppUploadFileInput,
    ) => Effect.Effect<AgentAppFile, AgentAppMutationError | AgentAppRequestFailedError>;
    readonly readFileText: (
      input: AgentAppReadFileTextInput,
    ) => Effect.Effect<AgentAppReadFileTextResult, AgentAppMutationError>;
    readonly deleteFile: (input: AgentAppFileInput) => Effect.Effect<void, AgentAppMutationError>;
    readonly request: (
      input: AgentAppRequestInput,
    ) => Effect.Effect<
      AgentAppRequestResult,
      | AgentAppNotFoundError
      | AgentAppInvalidError
      | AgentAppHostNotAllowedError
      | AgentAppCredentialMissingError
      | AgentAppRequestFailedError
      | AgentAppTooLargeError
    >;
    readonly prepareUpload: (
      input: AgentAppPrepareUploadInput,
    ) => Effect.Effect<AgentAppPrepareUploadResult, AgentAppMutationError>;
    readonly prepareDownload: (
      input: AgentAppFileInput,
    ) => Effect.Effect<AgentAppPrepareDownloadResult, AgentAppMutationError>;
    /** Streams a signed upload to disk; the body may end early or carry too much. */
    readonly receiveUpload: (
      token: string,
      body: Stream.Stream<Uint8Array, AgentAppInvalidError>,
    ) => Effect.Effect<AgentAppFile, AgentAppMutationError | AgentAppRequestFailedError>;
    /** A link to the app as one ZIP file, with its records and files when asked for, never its credentials. */
    readonly prepareExport: (
      input: AgentAppPrepareExportInput,
    ) => Effect.Effect<AgentAppPrepareExportResult, AgentAppMutationError>;
    /**
     * Takes over the records and files of an uploaded export and removes the upload. Only an app with
     * neither can, so nothing is mixed, and a refused export leaves the app as it was.
     */
    readonly importContents: (
      input: AgentAppFileInput,
    ) => Effect.Effect<void, AgentAppMutationError>;
    /** What a signed link to a file or an export sends. */
    readonly openDownload: (token: string) => Effect.Effect<
      {
        readonly name: string;
        readonly mimeType: string;
        /** Null for an export, which is written as it is sent. */
        readonly sizeBytes: number | null;
        readonly body: Stream.Stream<
          Uint8Array,
          PlatformError.PlatformError | AgentAppInvalidError
        >;
      },
      AgentAppNotFoundError
    >;
    readonly setPreferences: (
      input: AgentAppSetPreferencesInput,
    ) => Effect.Effect<void, AgentAppNotFoundError>;
    readonly cancelAgent: (
      input: AgentAppAgentStatusInput,
    ) => Effect.Effect<void, AgentAppNotFoundError>;
    readonly startAgent: (
      input: AgentAppStartAgentInput,
    ) => Effect.Effect<
      { readonly threadId: ThreadId },
      AgentAppNotFoundError | AgentAppAgentStartError,
      AgentAppThreads
    >;
    readonly agentStatus: (
      input: AgentAppAgentStatusInput,
    ) => Effect.Effect<AgentAppAgentStatusResult, AgentAppNotFoundError, AgentAppThreads>;
    /** The app's own records, kept in one SQLite file per app until they or the app are deleted. */
    readonly listRecords: (
      input: AgentAppListRecordsInput,
    ) => Effect.Effect<ReadonlyArray<AgentAppRecord>, AgentAppMutationError>;
    readonly saveRecord: (
      input: AgentAppSaveRecordInput,
    ) => Effect.Effect<AgentAppRecord, AgentAppMutationError>;
    readonly deleteRecord: (
      input: AgentAppDeleteRecordInput,
    ) => Effect.Effect<AgentAppDeleteRecordResult, AgentAppMutationError>;
    /** The records' collections, and the bytes they and the archive take together. */
    readonly dataInfo: (id: string) => Effect.Effect<AgentAppDataInfo, AgentAppMutationError>;
    /** Removes the records and the archive, after stopping what still works on it. */
    readonly clearData: (id: string) => Effect.Effect<void, AgentAppNotFoundError>;
    /** The app, when the user granted it `permission`. */
    readonly archiveAccess: (
      id: string,
      permission: AgentAppPermission,
    ) => Effect.Effect<AgentAppManifest, AgentAppNotFoundError | AgentArchiveError>;
    /** The project whose provider settings apply to the app's agents and archive. */
    readonly projectId: (
      id: string,
    ) => Effect.Effect<Option.Option<ProjectId>, AgentAppNotFoundError, AgentAppThreads>;
    /** A credential the app declares, when it is set. */
    readonly credential: (
      id: string,
      name: string,
    ) => Effect.Effect<Option.Option<string>, AgentAppNotFoundError>;
    /** A file the server writes for the app, replacing one of that name once it is complete. */
    readonly storeFile: (input: {
      readonly id: string;
      readonly name: string;
      readonly mimeType: string;
      readonly body: Stream.Stream<Uint8Array, AgentAppInvalidError>;
    }) => Effect.Effect<AgentAppFile, AgentAppMutationError | AgentAppRequestFailedError>;
    readonly filePath: (
      input: AgentAppFileInput,
    ) => Effect.Effect<
      { readonly file: AgentAppFile; readonly path: string },
      AgentAppNotFoundError | AgentAppInvalidError
    >;
  }
>()("t3/agentApps/AgentApps") {}

const APP_ID_PATTERN = /^[a-z0-9-]{1,64}$/;
const PLACEHOLDER_PATTERN = /\{\{([^{}]*)\}\}/g;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const RETURNED_HEADERS = new Set(["content-type", "content-length", "etag", "link", "retry-after"]);
const REDACTED = "[redacted]";

const PERMISSION_DENIED: Readonly<Record<AgentAppPermission, string>> = {
  archive: "This app may not keep an archive. Allow it in the app's settings first.",
  media:
    "This app may not send pictures, videos and documents to the model. Allow it in the app's settings, then try again.",
  transcription:
    "This app may not send audio for transcription. Allow it in the app's settings, then try again.",
  background:
    "This app may not work in the background. Allow it in the app's settings, then try again.",
};

const FileIndex = Schema.Array(AgentAppFile);
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(AgentAppManifest));
const decodeFileIndex = Schema.decodeUnknownEffect(Schema.fromJsonString(FileIndex));
const StartedAgents = Schema.Array(AgentAppJob);
const decodeStartedAgents = Schema.decodeUnknownEffect(Schema.fromJsonString(StartedAgents));
const MAX_REMEMBERED_AGENTS = 50;
const HOUR_MS = 60 * 60_000;

const TransferClaims = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literals(["agent-app-upload", "agent-app-download", "agent-app-export"]),
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
  /** What an export takes along. */
  records: Schema.optionalKey(Schema.Boolean),
  files: Schema.optionalKey(Schema.Boolean),
});
type TransferClaims = typeof TransferClaims.Type;
const transferClaimsJson = Schema.fromJsonString(TransferClaims);
const encodeTransferClaims = Schema.encodeSync(transferClaimsJson);
const decodeTransferClaims = Schema.decodeUnknownOption(transferClaimsJson);

const decodeTransferPayload = (encoded: string) => {
  try {
    return Option.getOrUndefined(decodeTransferClaims(base64UrlDecodeUtf8(encoded)));
  } catch {
    return undefined;
  }
};

const isContinuationByte = (byte: number) => (byte & 0xc0) === 0x80;

/**
 * Up to `maxChars` of text from a window of a UTF-8 file. Skips a partial character at the
 * start, never splits one at the end, and reports how many window bytes the text covers.
 */
export function utf8TextChunk(
  window: Uint8Array,
  atEnd: boolean,
  maxChars: number,
  fatal: boolean,
): { readonly text: string; readonly consumedBytes: number } | undefined {
  let start = 0;
  while (start < window.length && start < 3 && isContinuationByte(window[start]!)) start += 1;
  let end = window.length;
  if (!atEnd) {
    let lead = end - 1;
    while (lead > start && end - lead < 4 && isContinuationByte(window[lead]!)) lead -= 1;
    const byte = window[lead] ?? 0;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    if (lead >= start && lead + length > end) end = lead;
  }
  const text = decodeUtf8(window.subarray(start, end), fatal);
  if (text === undefined) return undefined;
  if (text.length <= maxChars) return { text, consumedBytes: end };
  let cut = maxChars;
  const last = text.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut -= 1;
  const kept = text.slice(0, cut);
  return { text: kept, consumedBytes: start + new TextEncoder().encode(kept).byteLength };
}

/** One path segment: no separators, `..`, control characters or leading dot. */
export function sanitizeAgentAppFileName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > 120) return undefined;
  if (/[/\\\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  if (trimmed.startsWith(".") || trimmed.includes("..")) return undefined;
  return trimmed;
}

/** `https:` to a listed host or its subdomain; `http:` only to a listed loopback host. */
function isAgentAppUrlAllowed(url: URL, hosts: ReadonlyArray<string>): boolean {
  const host = url.hostname.toLowerCase();
  const listed = hosts.map((entry) => entry.trim().toLowerCase().replace(/\.$/, ""));
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(host) && listed.includes(host);
  if (url.protocol !== "https:") return false;
  return listed.some((entry) => entry.length > 0 && (host === entry || host.endsWith(`.${entry}`)));
}

const isTextMimeType = (mimeType: string) => {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  return (
    type.startsWith("text/") ||
    type.endsWith("+json") ||
    type.endsWith("+xml") ||
    [
      "application/json",
      "application/xml",
      "application/javascript",
      "application/yaml",
      "application/x-yaml",
      "application/csv",
      "application/x-ndjson",
    ].includes(type)
  );
};

const isJsonMimeType = (contentType: string) => {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
};

const redact = (text: string, secrets: ReadonlyArray<string>) =>
  secrets.reduce((current, secret) => current.split(secret).join(REDACTED), text);

const credentialSecretName = (id: string, name: string) => `agent-app-${id}-${name}`;

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
/** A file body is a factory so a redirect that keeps the body can send it again. */
type RequestBody = string | (() => ReadableStream<Uint8Array>);

const parseUrl = (text: string) => {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
};

/** Returns the offending header name when one is not valid. */
const buildHeaders = (entries: ReadonlyArray<readonly [string, string]>): Headers | string => {
  const headers = new Headers();
  for (const [key, value] of entries) {
    try {
      headers.set(key, value);
    } catch {
      return key;
    }
  }
  return headers;
};

const stringifyJson = (value: Schema.Json) => JSON.stringify(value);

const parseJson = (text: string): Schema.Json | undefined => {
  try {
    return JSON.parse(text) as Schema.Json;
  } catch {
    return undefined;
  }
};

const decodeUtf8 = (bytes: Uint8Array, fatal: boolean) => {
  try {
    return new TextDecoder("utf-8", { fatal }).decode(bytes);
  } catch {
    return undefined;
  }
};

/**
 * Follows redirects by hand so each hop is checked against the allow-list, and
 * credentials substituted for one host are never sent to another.
 */
async function sendRequest(
  doFetch: FetchLike,
  plan: {
    readonly method: string;
    readonly target: URL;
    readonly headers: Headers;
    readonly credentialHeaders: ReadonlySet<string>;
    readonly body: RequestBody | undefined;
    readonly bodyHasCredentials: boolean;
    readonly urlHasCredentials: boolean;
    readonly hosts: ReadonlyArray<string>;
    readonly signal: AbortSignal;
  },
) {
  let method = plan.method;
  let body = plan.body;
  let current = plan.target;
  const headers = new Headers(plan.headers);
  for (let hop = 0; ; hop += 1) {
    const sameHost = current.host === plan.target.host;
    if (!sameHost && plan.urlHasCredentials) {
      throw new Error("Refused a redirect to another host for a URL with credentials.");
    }
    if (!sameHost && body !== undefined && plan.bodyHasCredentials) {
      throw new Error("Refused to send a body with credentials to another host.");
    }
    const hopHeaders = new Headers(headers);
    if (!sameHost) for (const name of plan.credentialHeaders) hopHeaders.delete(name);
    const init: RequestInit & { duplex?: "half" } = {
      method,
      headers: hopHeaders,
      redirect: "manual",
      signal: plan.signal,
    };
    if (typeof body === "string") init.body = body;
    else if (body !== undefined) {
      init.body = body();
      init.duplex = "half";
    }
    const response = await doFetch(current.href, init);
    const location = response.headers.get("location");
    if (REDIRECT_STATUSES.has(response.status) && location !== null) {
      await response.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Error("Too many redirects.");
      const next = new URL(location, current);
      if (next.username !== "" || next.password !== "" || !isAgentAppUrlAllowed(next, plan.hosts)) {
        return { blockedHost: next.hostname } as const;
      }
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method === "POST")
      ) {
        method = method === "HEAD" ? "HEAD" : "GET";
        body = undefined;
        headers.delete("content-type");
      }
      current = next;
      continue;
    }
    return {
      status: response.status,
      headers: response.headers,
      body: method === "HEAD" ? null : response.body,
    } as const;
  }
}

async function readCapped(body: ReadableStream<Uint8Array> | null) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  if (body !== null) {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = AGENT_APP_RESPONSE_MAX_BYTES - size;
      if (value.byteLength > room) {
        chunks.push(value.subarray(0, room));
        size += room;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      size += value.byteLength;
    }
  }
  return { bytes: Buffer.concat(chunks), truncated };
}

export const makeAgentApps = Effect.fn("AgentApps.make")(function* (options: {
  readonly directory: string;
  readonly fetch?: FetchLike;
  readonly limits?: {
    readonly fileBytes: number;
    readonly totalBytes: number;
    readonly files: number;
  };
}) {
  const limits = options.limits ?? {
    fileBytes: AGENT_APP_LARGE_FILE_MAX_BYTES,
    totalBytes: AGENT_APP_TOTAL_FILE_MAX_BYTES,
    files: AGENT_APP_MAX_FILES,
  };
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const signer = yield* AssetSigner.AssetSigner;
  const archive = yield* ArchiveDatabase.ArchiveDatabase;
  // @effect-diagnostics-next-line globalFetch:off -- redirects are checked hop by hop, which needs fetch's manual mode.
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const scope = yield* Effect.scope;
  const running = new Map<ThreadId, { id: string; fiber: Fiber.Fiber<void> }>();
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (id: string) => {
    let lock = locks.get(id);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(id, lock);
    }
    return lock;
  };

  const appDir = (id: string) => path.join(options.directory, id);
  const manifestPath = (id: string) => path.join(appDir(id), "manifest.json");
  const filesDir = (id: string) => path.join(appDir(id), "files");
  const fileIndexPath = (id: string) => path.join(appDir(id), "files.json");
  const agentsPath = (id: string) => path.join(appDir(id), "agents.json");
  const dataPath = (id: string) => path.join(appDir(id), "data.sqlite");

  const writeJson = (filePath: string, value: unknown) =>
    writeFileStringAtomically({ filePath, contents: JSON.stringify(value, null, 2) }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.orDie,
    );

  const readManifest = (id: string) =>
    APP_ID_PATTERN.test(id)
      ? fs.readFileString(manifestPath(id)).pipe(
          Effect.flatMap(decodeManifest),
          Effect.mapError(() => new AgentAppNotFoundError({ id })),
        )
      : Effect.fail(new AgentAppNotFoundError({ id }));

  const readFileIndex = (id: string) =>
    fs.readFileString(fileIndexPath(id)).pipe(
      Effect.flatMap(decodeFileIndex),
      Effect.orElseSucceed((): ReadonlyArray<AgentAppFile> => []),
    );

  const readSecret = (id: string, name: string) =>
    secrets
      .get(credentialSecretName(id, name))
      .pipe(Effect.orDie, Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))));

  const readStartedAgents = (id: string) =>
    fs.readFileString(agentsPath(id)).pipe(
      Effect.flatMap(decodeStartedAgents),
      Effect.orElseSucceed((): typeof StartedAgents.Type => []),
      Effect.map((jobs) =>
        jobs.map((job): AgentAppJob =>
          job.status === "running" && !running.has(job.threadId)
            ? { ...job, status: "failed", error: "The server stopped before the job finished." }
            : job,
        ),
      ),
    );

  const resultPath = (id: string, key: ThreadId) =>
    path.join(appDir(id), "result-" + base64UrlEncode(key) + ".json");

  const summarize = Effect.fn("AgentApps.summarize")(function* (manifest: AgentAppManifest) {
    const { document: _document, ...rest } = manifest;
    const credentialStatus = yield* Effect.forEach(manifest.credentials, (spec) =>
      readSecret(manifest.id, spec.name).pipe(
        Effect.map((value) => ({ name: spec.name, set: Option.isSome(value) })),
      ),
    );
    const files = yield* readFileIndex(manifest.id);
    const jobs = (yield* readStartedAgents(manifest.id)).filter(
      (job, index) => index < 5 || job.status === "running",
    );
    return {
      ...rest,
      credentialStatus,
      fileCount: files.length,
      ...(jobs.length ? { jobs } : {}),
    } satisfies AgentAppSummary;
  });

  const loadAll = Effect.gen(function* () {
    const entries = yield* fs
      .readDirectory(options.directory)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const manifests = yield* Effect.forEach(entries, (id) => Effect.option(readManifest(id)));
    const summaries = yield* Effect.forEach(
      manifests.flatMap((manifest) => (Option.isSome(manifest) ? [manifest.value] : [])),
      summarize,
    );
    return summaries.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });

  yield* fs.makeDirectory(options.directory, { recursive: true }).pipe(Effect.orDie);
  const listRef = yield* SubscriptionRef.make<ReadonlyArray<AgentAppSummary>>(yield* loadAll);
  // Every mutation holds this app's lock. Updating just its summary keeps jobs from
  // rereading credentials and file indexes for every other app in the environment.
  const publish = Effect.fn("AgentApps.publish")(function* (id: string) {
    const manifest = yield* Effect.option(readManifest(id));
    const summary = Option.isSome(manifest) ? yield* summarize(manifest.value) : undefined;
    yield* SubscriptionRef.update(listRef, (current) => {
      const others = current.filter((entry) => entry.id !== id);
      return summary
        ? [summary, ...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : others;
    });
  });

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const setPreferences: AgentApps["Service"]["setPreferences"] = Effect.fn(
    "AgentApps.setPreferences",
  )(function* ({ id, pinned, favorite, agentModel }) {
    yield* Effect.gen(function* () {
      const { agentModel: previousModel, ...manifest } = yield* readManifest(id);
      const nextModel = agentModel === undefined ? previousModel : agentModel;
      yield* writeJson(manifestPath(id), {
        ...manifest,
        ...(pinned === undefined ? {} : { pinned }),
        ...(favorite === undefined ? {} : { favorite }),
        ...(nextModel == null ? {} : { agentModel: stripAutoReasoning(nextModel) }),
      });
      yield* publish(id);
    }).pipe(lockFor(id).withPermits(1));
  });

  const stopJobs = Effect.fn("AgentApps.stopJobs")(function* (
    id: string,
    jobs: ReadonlyArray<AgentAppJob>,
    only?: ThreadId,
  ) {
    const updatedAt = yield* now;
    const next = [...jobs];
    for (const [index, job] of jobs.entries()) {
      const active = running.get(job.threadId);
      if (active?.id !== id || (only !== undefined && job.threadId !== only)) continue;
      running.delete(job.threadId);
      yield* Fiber.interrupt(active.fiber);
      next[index] = { ...job, status: "cancelled", updatedAt };
    }
    yield* writeJson(agentsPath(id), next);
  });

  const save: AgentApps["Service"]["save"] = Effect.fn("AgentApps.save")(function* (input) {
    const names = input.credentials.map((spec) => spec.name);
    if (new Set(names).size !== names.length) {
      return yield* new AgentAppInvalidError({ reason: "Credential names must be unique." });
    }
    const timestamp = yield* now;
    const id = input.id ?? AgentAppId.make(yield* random.uuidV4().pipe(Effect.orDie));
    const { manifest, previous } = yield* Effect.gen(function* () {
      const previous = input.id === undefined ? undefined : yield* readManifest(input.id);
      const sourceThreadId = input.sourceThreadId ?? previous?.sourceThreadId;
      const agentProjectId =
        input.agentProjectId === undefined ? previous?.agentProjectId : input.agentProjectId;
      const manifest: AgentAppManifest = {
        id,
        name: input.name,
        description: input.description,
        document: input.document,
        hosts: input.hosts,
        credentials: input.credentials,
        ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
        agents: input.agents ?? previous?.agents ?? false,
        permissions: [...new Set(input.permissions ?? previous?.permissions ?? [])],
        ...(previous?.pinned ? { pinned: true } : {}),
        ...(previous?.favorite ? { favorite: true } : {}),
        ...(agentProjectId == null ? {} : { agentProjectId }),
        ...(previous?.agentModel === undefined ? {} : { agentModel: previous.agentModel }),
        createdAt: previous?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      if (
        previous?.agents &&
        (!manifest.agents ||
          previous.agentProjectId !== manifest.agentProjectId ||
          previous.sourceThreadId !== manifest.sourceThreadId)
      ) {
        yield* stopJobs(id, yield* readStartedAgents(id));
      }
      yield* writeJson(manifestPath(id), manifest);
      const kept = new Set(names);
      for (const spec of previous?.credentials ?? []) {
        if (!kept.has(spec.name)) {
          yield* secrets.remove(credentialSecretName(id, spec.name)).pipe(Effect.orDie);
        }
      }
      yield* publish(id);
      return { manifest, previous };
    }).pipe(lockFor(id).withPermits(1));
    // Outside the lock: work that is stopped here may still remove its uploaded file, which takes it.
    if (previous?.permissions.includes("archive") && !manifest.permissions.includes("archive")) {
      yield* archive.close(id);
    }
    return manifest;
  });

  const deleteApp: AgentApps["Service"]["delete"] = Effect.fn("AgentApps.delete")(function* (id) {
    yield* readManifest(id);
    // Outside the lock, for the same reason as in `save`.
    yield* archive.remove(id);
    yield* Effect.gen(function* () {
      const manifest = yield* readManifest(id);
      yield* stopJobs(id, yield* readStartedAgents(id));
      for (const spec of manifest.credentials) {
        yield* secrets.remove(credentialSecretName(id, spec.name)).pipe(Effect.orDie);
      }
      yield* fs.remove(appDir(id), { recursive: true }).pipe(Effect.orDie);
      yield* publish(id);
    }).pipe(lockFor(id).withPermits(1));
    // A command that passed its check just before may have opened the archive again.
    yield* archive.remove(id);
    locks.delete(id);
  });

  const declaredCredential = (manifest: AgentAppManifest, name: string) =>
    manifest.credentials.some((spec) => spec.name === name)
      ? Effect.void
      : Effect.fail(new AgentAppCredentialMissingError({ credential: name, declared: false }));

  const setCredential: AgentApps["Service"]["setCredential"] = Effect.fn("AgentApps.setCredential")(
    function* (input) {
      yield* Effect.gen(function* () {
        const manifest = yield* readManifest(input.id);
        yield* declaredCredential(manifest, input.name);
        yield* secrets
          .set(credentialSecretName(input.id, input.name), new TextEncoder().encode(input.value))
          .pipe(Effect.orDie);
        yield* publish(input.id);
      }).pipe(lockFor(input.id).withPermits(1));
    },
  );

  const clearCredential: AgentApps["Service"]["clearCredential"] = Effect.fn(
    "AgentApps.clearCredential",
  )(function* (input) {
    yield* Effect.gen(function* () {
      const manifest = yield* readManifest(input.id);
      yield* declaredCredential(manifest, input.name);
      yield* secrets.remove(credentialSecretName(input.id, input.name)).pipe(Effect.orDie);
      yield* publish(input.id);
    }).pipe(lockFor(input.id).withPermits(1));
  });

  const listFiles: AgentApps["Service"]["listFiles"] = Effect.fn("AgentApps.listFiles")(
    function* (id) {
      yield* readManifest(id);
      return yield* readFileIndex(id);
    },
  );

  const fileNameOf = (name: string) => {
    const safe = sanitizeAgentAppFileName(name);
    return safe === undefined
      ? Effect.fail(
          new AgentAppInvalidError({ reason: `File name ${JSON.stringify(name)} is not allowed.` }),
        )
      : Effect.succeed(safe);
  };

  const findFile = Effect.fn("AgentApps.findFile")(function* (id: string, rawName: string) {
    yield* readManifest(id);
    const name = yield* fileNameOf(rawName);
    const file = (yield* readFileIndex(id)).find((entry) => entry.name === name);
    if (file === undefined) return yield* new AgentAppNotFoundError({ id, file: name });
    return file;
  });

  const tooLarge = (reason: string) => new AgentAppTooLargeError({ reason });
  const GB = 1024 * 1024 * 1024;

  /** The most bytes `name` may hold next to the app's other files. */
  const roomFor = (files: ReadonlyArray<AgentAppFile>, name: string) => {
    const others = files.filter((file) => file.name !== name);
    if (others.length >= limits.files) {
      return Effect.fail(tooLarge(`An app can hold at most ${limits.files} files.`));
    }
    const used = others.reduce((sum, file) => sum + file.sizeBytes, 0);
    return Effect.succeed({
      others,
      room: Math.max(0, Math.min(limits.fileBytes, limits.totalBytes - used)),
    });
  };
  const roomReason = (room: number) =>
    room < limits.fileBytes
      ? `An app's files can total at most ${limits.totalBytes / GB} GB.`
      : `A file can be at most ${limits.fileBytes / GB} GB.`;

  /**
   * Streams bytes into a hidden temporary file and publishes it under its name only when
   * complete and within the limits; anything else leaves no file behind.
   */
  const storeIncoming = Effect.fn("AgentApps.storeIncoming")(function* (input: {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly body: Stream.Stream<
      Uint8Array,
      AgentAppInvalidError | AgentAppRequestFailedError | AgentAppTooLargeError
    >;
    readonly expectedBytes?: number;
    /** Only signed ZIP uploads and the server's own archive exports, never remote saveAs. */
    readonly archive?: boolean;
  }) {
    yield* readManifest(input.id);
    const { room } = yield* roomFor(yield* readFileIndex(input.id), input.name);
    if (!input.archive && input.expectedBytes !== undefined && input.expectedBytes > room) {
      return yield* tooLarge(roomReason(room));
    }
    const limit = input.expectedBytes ?? (input.archive ? Infinity : room);
    const directory = filesDir(input.id);
    yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.orDie);
    const tempPath = path.join(directory, `.${yield* random.uuidV4().pipe(Effect.orDie)}.part`);
    return yield* Effect.gen(function* () {
      let received = 0;
      yield* input.body.pipe(
        Stream.mapEffect((chunk) => {
          received += chunk.byteLength;
          if (received <= limit) return Effect.succeed(chunk);
          return Effect.fail(
            input.expectedBytes === undefined
              ? tooLarge(roomReason(room))
              : new AgentAppInvalidError({
                  reason: `The upload is larger than the ${input.expectedBytes} bytes it declared.`,
                }),
          );
        }),
        Stream.run(fs.sink(tempPath)),
        Effect.catchTags({ PlatformError: (error) => Effect.die(error) }),
      );
      if (input.expectedBytes !== undefined && received !== input.expectedBytes) {
        return yield* new AgentAppInvalidError({
          reason: `The upload ended after ${received} of ${input.expectedBytes} bytes.`,
        });
      }
      return yield* Effect.gen(function* () {
        const current = yield* roomFor(yield* readFileIndex(input.id), input.name);
        if (received > current.room) {
          if (!input.archive) return yield* tooLarge(roomReason(current.room));
          // A renamed file must not qualify for the archive exemption on its suffix alone.
          yield* openZipArchive(
            tempPath,
            () => new AgentAppInvalidError({ reason: "This file is not a readable ZIP archive." }),
          ).pipe(Effect.scoped);
        }
        yield* readManifest(input.id);
        yield* fs.rename(tempPath, path.join(directory, input.name)).pipe(Effect.orDie);
        const file: AgentAppFile = {
          name: input.name,
          sizeBytes: received,
          mimeType: input.mimeType.trim() || "application/octet-stream",
          uploadedAt: yield* now,
        };
        yield* writeJson(fileIndexPath(input.id), [...current.others, file]);
        yield* publish(input.id);
        return file;
      }).pipe(lockFor(input.id).withPermits(1));
    }).pipe(Effect.ensuring(fs.remove(tempPath, { force: true }).pipe(Effect.ignore)));
  });

  const uploadFile: AgentApps["Service"]["uploadFile"] = Effect.fn("AgentApps.uploadFile")(
    function* (input) {
      const name = yield* fileNameOf(input.name);
      const rpcLimit = `Files over ${AGENT_APP_RPC_UPLOAD_MAX_BYTES / 1024 / 1024} MB upload through prepareUpload.`;
      if (input.dataBase64.length > Math.ceil(AGENT_APP_RPC_UPLOAD_MAX_BYTES / 3) * 4 + 4) {
        return yield* tooLarge(rpcLimit);
      }
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.dataBase64)) {
        return yield* new AgentAppInvalidError({ reason: "The file data is not valid base64." });
      }
      const bytes = Buffer.from(input.dataBase64, "base64");
      if (bytes.byteLength > AGENT_APP_RPC_UPLOAD_MAX_BYTES) return yield* tooLarge(rpcLimit);
      return yield* storeIncoming({
        id: input.id,
        name,
        mimeType: input.mimeType,
        body: Stream.make(new Uint8Array(bytes)),
        expectedBytes: bytes.byteLength,
      });
    },
  );

  const storeFile: AgentApps["Service"]["storeFile"] = Effect.fn("AgentApps.storeFile")(
    function* (input) {
      const name = yield* fileNameOf(input.name);
      return yield* storeIncoming({ ...input, name, archive: isAgentAppZip(name) });
    },
  );

  const readFileText: AgentApps["Service"]["readFileText"] = Effect.fn("AgentApps.readFileText")(
    function* (input) {
      const file = yield* findFile(input.id, input.name);
      const offset = input.offset ?? 0;
      if (offset > file.sizeBytes) {
        return yield* new AgentAppInvalidError({
          reason: "The offset is past the end of the file.",
        });
      }
      const maxChars = input.maxChars ?? AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS;
      // A character is at most 4 bytes; 3 more cover a partial one skipped at the start.
      const windowBytes = Math.min(maxChars * 4 + 3, file.sizeBytes - offset);
      const window =
        windowBytes === 0
          ? new Uint8Array()
          : yield* Effect.scoped(
              fs
                .open(path.join(filesDir(input.id), file.name), { flag: "r" })
                .pipe(
                  Effect.flatMap((handle) =>
                    handle.readAlloc(windowBytes, { position: BigInt(offset) }),
                  ),
                ),
            ).pipe(Effect.orDie, Effect.map(Option.getOrElse(() => new Uint8Array())));
      const atEnd = offset + window.byteLength >= file.sizeBytes;
      const chunk = utf8TextChunk(window, atEnd, maxChars, !isTextMimeType(file.mimeType));
      if (chunk === undefined) {
        return yield* new AgentAppInvalidError({ reason: `File ${file.name} is not text.` });
      }
      const next = offset + chunk.consumedBytes;
      const nextOffset = next >= file.sizeBytes ? null : next;
      return { file, text: chunk.text, truncated: nextOffset !== null, nextOffset };
    },
  );

  const deleteFile: AgentApps["Service"]["deleteFile"] = Effect.fn("AgentApps.deleteFile")(
    function* (input) {
      yield* Effect.gen(function* () {
        const file = yield* findFile(input.id, input.name);
        yield* fs.remove(path.join(filesDir(input.id), file.name)).pipe(Effect.ignore);
        const rest = (yield* readFileIndex(input.id)).filter((entry) => entry.name !== file.name);
        yield* writeJson(fileIndexPath(input.id), rest);
        yield* publish(input.id);
      }).pipe(lockFor(input.id).withPermits(1));
    },
  );

  const request: AgentApps["Service"]["request"] = Effect.fn("AgentApps.request")(
    function* (input) {
      const manifest = yield* readManifest(input.id);
      const used = new Map<string, string>();
      const substitute = Effect.fn("AgentApps.substitute")(function* (text: string) {
        for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
          const name = match[1]!;
          if (used.has(name)) continue;
          yield* declaredCredential(manifest, name);
          const value = yield* readSecret(manifest.id, name);
          if (Option.isNone(value)) {
            return yield* new AgentAppCredentialMissingError({ credential: name, declared: true });
          }
          used.set(name, value.value);
        }
        return text.replace(PLACEHOLDER_PATTERN, (_, name: string) => used.get(name)!);
      });
      const substituteJson = (
        value: Schema.Json,
      ): Effect.Effect<Schema.Json, AgentAppCredentialMissingError> =>
        typeof value === "string"
          ? substitute(value)
          : Array.isArray(value)
            ? Effect.forEach(value, substituteJson)
            : value !== null && typeof value === "object"
              ? Effect.forEach(Object.entries(value), ([key, entry]) =>
                  substituteJson(entry).pipe(Effect.map((next) => [key, next] as const)),
                ).pipe(Effect.map(Object.fromEntries))
              : Effect.succeed(value);

      const saveAs = input.saveAs === undefined ? undefined : yield* fileNameOf(input.saveAs);
      if (saveAs !== undefined && input.method === "HEAD") {
        return yield* new AgentAppInvalidError({ reason: "A HEAD response has no body to save." });
      }
      if (
        (input.timeoutMs ?? 0) > AGENT_APP_REQUEST_MAX_TIMEOUT_MS &&
        saveAs === undefined &&
        input.bodyFile === undefined
      ) {
        return yield* new AgentAppInvalidError({
          reason: `Timeouts over ${AGENT_APP_REQUEST_MAX_TIMEOUT_MS / 1000} s need saveAs or bodyFile.`,
        });
      }
      if (input.body !== undefined && input.bodyFile !== undefined) {
        return yield* new AgentAppInvalidError({
          reason: "Send either body or bodyFile, not both.",
        });
      }
      const hasBody = input.body !== undefined || input.bodyFile !== undefined;
      if (hasBody && (input.method === "GET" || input.method === "HEAD")) {
        return yield* new AgentAppInvalidError({
          reason: `${input.method} requests have no body.`,
        });
      }

      const url = yield* substitute(input.url);
      const urlHasCredentials = url !== input.url;
      const headerEntries: Array<readonly [string, string]> = [];
      const credentialHeaders = new Set<string>();
      for (const [key, value] of Object.entries(input.headers ?? {})) {
        const substituted = yield* substitute(value);
        if (substituted !== value) credentialHeaders.add(key.toLowerCase());
        headerEntries.push([key, substituted]);
      }
      const headers = buildHeaders(headerEntries);
      if (typeof headers === "string") {
        return yield* new AgentAppInvalidError({ reason: `Header ${headers} is not valid.` });
      }

      let body: RequestBody | undefined;
      let bodyHasCredentials = false;
      if (typeof input.body === "string") {
        body = yield* substitute(input.body);
        bodyHasCredentials = body !== input.body;
      } else if (input.body !== undefined) {
        const substituted = yield* substituteJson(input.body);
        body = stringifyJson(substituted);
        bodyHasCredentials = body !== stringifyJson(input.body);
        if (!headers.has("content-type")) headers.set("content-type", "application/json");
      } else if (input.bodyFile !== undefined) {
        const file = yield* findFile(input.id, input.bodyFile);
        const filePath = path.join(filesDir(input.id), file.name);
        body = () => Stream.toReadableStream(fs.stream(filePath));
        if (!headers.has("content-type")) headers.set("content-type", file.mimeType);
      }

      const target = parseUrl(url);
      if (target === undefined) {
        return yield* new AgentAppInvalidError({ reason: "The URL is not valid." });
      }
      if (target.username !== "" || target.password !== "") {
        return yield* new AgentAppInvalidError({
          reason: "URLs cannot carry a user name or password.",
        });
      }
      if (!isAgentAppUrlAllowed(target, manifest.hosts)) {
        return yield* new AgentAppHostNotAllowedError({ host: target.hostname });
      }

      const secretValues = [...used.values()].filter((value) => value.length > 0);
      const timeoutMs = input.timeoutMs ?? AGENT_APP_REQUEST_DEFAULT_TIMEOUT_MS;
      const result = yield* Effect.tryPromise({
        try: (signal) =>
          sendRequest(doFetch, {
            method: input.method,
            target,
            headers,
            credentialHeaders,
            body,
            bodyHasCredentials,
            urlHasCredentials,
            hosts: manifest.hosts,
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          }),
        catch: (cause) =>
          new AgentAppRequestFailedError({
            reason: redact(
              cause instanceof Error &&
                (cause.name === "TimeoutError" || cause.name === "AbortError")
                ? `The request timed out after ${timeoutMs} ms.`
                : cause instanceof Error
                  ? cause.message
                  : "The request failed.",
              secretValues,
            ),
          }),
      });
      if ("blockedHost" in result) {
        return yield* new AgentAppHostNotAllowedError({ host: result.blockedHost });
      }
      const failed = (cause: unknown) =>
        new AgentAppRequestFailedError({
          reason: redact(
            cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")
              ? `The request timed out after ${timeoutMs} ms.`
              : cause instanceof Error
                ? cause.message
                : "The response could not be read.",
            secretValues,
          ),
        });

      const responseHeaders: Record<string, string> = {};
      result.headers.forEach((value, key) => {
        const name = key.toLowerCase();
        if (RETURNED_HEADERS.has(name) || name.startsWith("x-ratelimit-")) {
          responseHeaders[name] = redact(value, secretValues);
        }
      });
      const responseBody = result.body;
      if (
        saveAs !== undefined &&
        responseBody !== null &&
        result.status >= 200 &&
        result.status < 300
      ) {
        const savedFile = yield* storeIncoming({
          id: input.id,
          name: saveAs,
          mimeType: (result.headers.get("content-type") ?? "").split(";")[0]!,
          body: Stream.fromReadableStream({ evaluate: () => responseBody, onError: failed }),
        });
        return { status: result.status, headers: responseHeaders, savedFile, truncated: false };
      }
      const read = yield* Effect.tryPromise({ try: () => readCapped(responseBody), catch: failed });
      const text = redact(new TextDecoder().decode(read.bytes), secretValues);
      const bodyJson =
        !read.truncated &&
        text.length > 0 &&
        isJsonMimeType(result.headers.get("content-type") ?? "")
          ? parseJson(text)
          : undefined;
      return {
        status: result.status,
        headers: responseHeaders,
        ...(bodyJson !== undefined ? { bodyJson } : text.length > 0 ? { bodyText: text } : {}),
        truncated: read.truncated,
      };
    },
  );

  const signTransfer = Effect.fn("AgentApps.signTransfer")(function* (
    claims: Omit<TransferClaims, "v" | "expiresAt">,
    prefix: string,
  ) {
    const expiresAt = (yield* Clock.currentTimeMillis) + TRANSFER_URL_TTL_MS;
    const payload = base64UrlEncode(encodeTransferClaims({ v: 1, ...claims, expiresAt }));
    const signature = yield* signer.sign(payload).pipe(Effect.orDie);
    return { relativeUrl: `${prefix}/${payload}.${signature}`, expiresAt };
  });

  const verifyTransfer = Effect.fn("AgentApps.verifyTransfer")(function* (
    token: string,
    ...kinds: ReadonlyArray<TransferClaims["kind"]>
  ) {
    const [payload, signature, extra] = token.split(".");
    const verified =
      payload !== undefined &&
      signature !== undefined &&
      extra === undefined &&
      (yield* signer.verify(payload, signature).pipe(Effect.orElseSucceed(() => false)));
    const claims = verified ? decodeTransferPayload(payload) : undefined;
    const nowMs = yield* Clock.currentTimeMillis;
    if (claims === undefined || !kinds.includes(claims.kind) || claims.expiresAt <= nowMs) {
      return yield* new AgentAppNotFoundError({ id: claims?.id ?? "unknown" });
    }
    return claims;
  });

  const prepareUpload: AgentApps["Service"]["prepareUpload"] = Effect.fn("AgentApps.prepareUpload")(
    function* (input) {
      const name = yield* fileNameOf(input.name);
      yield* readManifest(input.id);
      const { room } = yield* roomFor(yield* readFileIndex(input.id), name);
      if (!isAgentAppZip(name) && input.sizeBytes > room) return yield* tooLarge(roomReason(room));
      const mimeType = input.mimeType.trim() || "application/octet-stream";
      const signed = yield* signTransfer(
        { kind: "agent-app-upload", id: input.id, name, mimeType, sizeBytes: input.sizeBytes },
        AGENT_APP_UPLOAD_ROUTE_PREFIX,
      );
      return { ...signed, method: "POST" as const, headers: { "content-type": mimeType } };
    },
  );

  const prepareDownload: AgentApps["Service"]["prepareDownload"] = Effect.fn(
    "AgentApps.prepareDownload",
  )(function* (input) {
    const file = yield* findFile(input.id, input.name);
    return yield* signTransfer(
      {
        kind: "agent-app-download",
        id: input.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      },
      AGENT_APP_DOWNLOAD_ROUTE_PREFIX,
    );
  });

  const receiveUpload: AgentApps["Service"]["receiveUpload"] = Effect.fn("AgentApps.receiveUpload")(
    function* (token, body) {
      const claims = yield* verifyTransfer(token, "agent-app-upload");
      return yield* storeIncoming({
        id: claims.id,
        name: claims.name,
        mimeType: claims.mimeType,
        body,
        expectedBytes: claims.sizeBytes,
        archive: isAgentAppZip(claims.name),
      });
    },
  );

  const recordCount = Effect.fn("AgentApps.recordCount")(function* (id: string) {
    const { collections } = yield* AgentAppData.dataInfo(dataPath(id));
    return collections.reduce((sum, { count }) => sum + count, 0);
  });

  const prepareExport: AgentApps["Service"]["prepareExport"] = Effect.fn("AgentApps.prepareExport")(
    function* ({ id, records, files }) {
      const manifest = yield* readManifest(id);
      const sizes = files ? (yield* readFileIndex(id)).map((file) => file.sizeBytes) : [];
      if (records) sizes.push((yield* AgentAppData.dataInfo(dataPath(id))).sizeBytes);
      const sizeBytes = sizes.reduce((sum, size) => sum + size, 0);
      const fileName = exportFileName(manifest.name, yield* exportTime);
      const signed = yield* signTransfer(
        {
          kind: "agent-app-export",
          id,
          name: fileName,
          mimeType: "application/zip",
          sizeBytes,
          records,
          files,
        },
        AGENT_APP_DOWNLOAD_ROUTE_PREFIX,
      );
      return { ...signed, fileName };
    },
  );

  const openExport = Effect.fn("AgentApps.openExport")(function* (claims: TransferClaims) {
    const missing = () => new AgentAppNotFoundError({ id: claims.id });
    const app = yield* readManifest(claims.id);
    const entries = appExportEntries({
      app,
      records: claims.records
        ? {
            database: dataPath(claims.id),
            count: yield* recordCount(claims.id).pipe(Effect.mapError(missing)),
          }
        : null,
      files: claims.files ? yield* readFileIndex(claims.id) : [],
      filesDirectory: filesDir(claims.id),
    });
    return Stream.fromAsyncIterable(
      writeZip(entries, DateTime.toDate(yield* exportTime)),
      () => new AgentAppInvalidError({ reason: "The app could not be exported. Try again." }),
    ).pipe(Stream.tapError(() => Effect.logError("An agent app export broke off", { id: app.id })));
  });

  const openDownload: AgentApps["Service"]["openDownload"] = Effect.fn("AgentApps.openDownload")(
    function* (token) {
      const claims = yield* verifyTransfer(token, "agent-app-download", "agent-app-export");
      if (claims.kind === "agent-app-export") {
        const { name, mimeType } = claims;
        return { name, mimeType, sizeBytes: null, body: yield* openExport(claims) };
      }
      const file = yield* findFile(claims.id, claims.name).pipe(
        Effect.mapError(() => new AgentAppNotFoundError({ id: claims.id, file: claims.name })),
      );
      return { ...file, body: fs.stream(path.join(filesDir(claims.id), file.name)) };
    },
  );

  const importContents: AgentApps["Service"]["importContents"] = Effect.fn(
    "AgentApps.importContents",
  )(function* ({ id, name }) {
    const upload = yield* findFile(id, name);
    const archivePath = path.join(filesDir(id), upload.name);
    const requireNewApp = Effect.gen(function* () {
      const others = (yield* readFileIndex(id)).filter((file) => file.name !== upload.name);
      if (others.length === 0 && (yield* recordCount(id)) === 0) return;
      return yield* new AgentAppInvalidError({
        reason: "Only a new app can take over what another one stored.",
      });
    });
    yield* requireNewApp;
    const directory = path.join(appDir(id), `.${yield* random.uuidV4().pipe(Effect.orDie)}.import`);
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(directory, { mode: 0o700 }).pipe(Effect.orDie);
      const { files, database } = yield* unpackAppExport({
        archivePath,
        directory,
        maxFiles: limits.files,
        maxBytes: limits.totalBytes,
        isFileName: (entry) => sanitizeAgentAppFileName(entry) === entry,
      });
      yield* Effect.gen(function* () {
        yield* findFile(id, upload.name);
        yield* requireNewApp;
        yield* fs.remove(archivePath, { force: true }).pipe(Effect.orDie);
        for (const entry of files) {
          yield* fs.rename(entry.path, path.join(filesDir(id), entry.file.name)).pipe(Effect.orDie);
        }
        if (database !== null) yield* fs.rename(database, dataPath(id)).pipe(Effect.orDie);
        yield* writeJson(
          fileIndexPath(id),
          files.map((entry) => entry.file),
        );
        yield* publish(id);
      }).pipe(Effect.uninterruptible, lockFor(id).withPermits(1));
    }).pipe(
      Effect.ensuring(fs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore)),
    );
  });

  const cancelAgent: AgentApps["Service"]["cancelAgent"] = Effect.fn("AgentApps.cancelAgent")(
    function* ({ id, threadId }) {
      yield* Effect.gen(function* () {
        yield* readManifest(id);
        const jobs = yield* readStartedAgents(id);
        if (!jobs.some((job) => job.threadId === threadId && job.status !== undefined)) {
          return yield* new AgentAppNotFoundError({ id, threadId });
        }
        if (running.get(threadId)?.id !== id) return;
        yield* stopJobs(id, jobs, threadId);
        yield* publish(id);
      }).pipe(lockFor(id).withPermits(1), Effect.uninterruptible);
    },
  );

  const finishJob = Effect.fn("AgentApps.finishJob")(
    function* (id: string, threadId: ThreadId, result: { text: string } | { error: string }) {
      if (running.get(threadId)?.id !== id) return;
      const jobs = yield* readStartedAgents(id);
      const updatedAt = yield* now;
      if ("text" in result) yield* writeJson(resultPath(id, threadId), result.text);
      yield* writeJson(
        agentsPath(id),
        jobs.map((job): AgentAppJob =>
          job.threadId !== threadId
            ? job
            : {
                ...job,
                updatedAt,
                ...("error" in result
                  ? { status: "failed", error: result.error }
                  : { status: "completed" }),
              },
        ),
      );
      running.delete(threadId);
      yield* publish(id);
    },
    (effect, id) => lockFor(id).withPermits(1)(effect),
  );

  const startFailure = (code: AgentAppAgentStartError["code"], reason: string) =>
    new AgentAppAgentStartError({ code, reason });

  const projectOf = Effect.fn("AgentApps.projectOf")(function* (manifest: AgentAppManifest) {
    const threads = yield* AgentAppThreads;
    const projectId =
      manifest.agentProjectId ??
      (manifest.sourceThreadId === undefined
        ? undefined
        : yield* threads.threadProjectId(manifest.sourceThreadId));
    return projectId !== undefined && (yield* threads.projectExists(projectId))
      ? projectId
      : undefined;
  });

  const startAgent: AgentApps["Service"]["startAgent"] = Effect.fn("AgentApps.startAgent")(
    function* (input) {
      const threads = yield* AgentAppThreads;
      return yield* Effect.gen(function* () {
        const manifest = yield* readManifest(input.id);
        if (!manifest.agents) {
          return yield* startFailure(
            "agents-not-allowed",
            "This app may not start agents. Allow it in the app's settings first.",
          );
        }
        const projectId = yield* projectOf(manifest);
        if (projectId === undefined) {
          return yield* startFailure(
            "project-required",
            "Choose a project for this app's agents in the app's settings.",
          );
        }
        const started = yield* readStartedAgents(input.id);
        const nowMs = yield* Clock.currentTimeMillis;
        if (
          started.filter((entry) => nowMs - entry.startedAt < HOUR_MS).length >=
          AGENT_APP_MAX_AGENT_STARTS_PER_HOUR
        ) {
          return yield* startFailure(
            "hourly-limit",
            `An app can start at most ${AGENT_APP_MAX_AGENT_STARTS_PER_HOUR} agents an hour. Try again later.`,
          );
        }
        const count = started.filter((job) => job.status === "running").length;
        if (count >= AGENT_APP_MAX_RUNNING_AGENTS) {
          return yield* startFailure(
            "too-many-running",
            "This app already has three agents running.",
          );
        }
        const work = yield* threads.prepare({
          projectId,
          prompt: input.prompt,
          modelSelection: manifest.agentModel,
        });
        const threadId = ThreadId.make(`app-job:${yield* random.uuidV4().pipe(Effect.orDie)}`);
        const job: AgentAppJob = {
          threadId,
          startedAt: nowMs,
          title: input.title ?? manifest.name,
          status: "running",
        };
        const jobs = [job, ...started];
        yield* Effect.gen(function* () {
          yield* writeJson(agentsPath(input.id), jobs.slice(0, MAX_REMEMBERED_AGENTS));
          const fiber = yield* work.pipe(
            Effect.matchCauseEffect({
              onFailure: (cause) =>
                finishJob(input.id, threadId, {
                  error:
                    Option.getOrUndefined(Cause.findErrorOption(cause))?.reason ??
                    "The app job failed.",
                }),
              onSuccess: (text) =>
                finishJob(
                  input.id,
                  threadId,
                  !text.trim() || text.length > AGENT_APP_RESULT_MAX_CHARS
                    ? { error: "The agent returned an empty or oversized answer." }
                    : { text },
                ),
            }),
            Effect.ensuring(
              Effect.sync(() => {
                running.delete(threadId);
              }),
            ),
            Effect.interruptible,
            Effect.forkIn(scope),
          );
          running.set(threadId, { id: input.id, fiber });
          for (const expired of jobs.slice(MAX_REMEMBERED_AGENTS)) {
            if (expired.status === "completed")
              yield* fs
                .remove(resultPath(input.id, expired.threadId), { force: true })
                .pipe(Effect.ignore);
          }
          yield* publish(input.id);
        }).pipe(Effect.uninterruptible);
        return { threadId };
      }).pipe(lockFor(input.id).withPermits(1));
    },
  );

  const agentStatus: AgentApps["Service"]["agentStatus"] = Effect.fn("AgentApps.agentStatus")(
    function* (input) {
      yield* readManifest(input.id);
      const started = yield* readStartedAgents(input.id);
      const job = started.find((entry) => entry.threadId === input.threadId);
      if (!job) {
        return yield* new AgentAppNotFoundError({ id: input.id, threadId: input.threadId });
      }
      if (!job.status) return yield* (yield* AgentAppThreads).status(input.threadId);
      const status = {
        status: job.status,
        title: job.title ?? "",
        updatedAt: job.updatedAt ?? DateTime.formatIso(DateTime.makeUnsafe(job.startedAt)),
        ...(job.error ? { error: job.error } : {}),
      };
      if (job.status !== "completed") return status;
      const text = yield* fs.readFileString(resultPath(input.id, job.threadId)).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.String))),
        Effect.orElseSucceed(() => undefined),
      );
      return text === undefined
        ? { ...status, status: "failed" as const, error: "The saved answer is unavailable." }
        : { ...status, lastAssistantText: text };
    },
  );

  const listRecords: AgentApps["Service"]["listRecords"] = Effect.fn("AgentApps.listRecords")(
    function* (input) {
      yield* readManifest(input.id);
      return yield* AgentAppData.listRecords(dataPath(input.id), input);
    },
  );

  const saveRecord: AgentApps["Service"]["saveRecord"] = Effect.fn("AgentApps.saveRecord")(
    function* (input) {
      const recordId = input.recordId ?? (yield* random.uuidV4().pipe(Effect.orDie));
      return yield* Effect.gen(function* () {
        yield* readManifest(input.id);
        return yield* AgentAppData.saveRecord(dataPath(input.id), {
          collection: input.collection,
          recordId,
          data: input.data,
          now: yield* now,
        });
      }).pipe(lockFor(input.id).withPermits(1));
    },
  );

  const deleteRecord: AgentApps["Service"]["deleteRecord"] = Effect.fn("AgentApps.deleteRecord")(
    function* (input) {
      return yield* Effect.gen(function* () {
        yield* readManifest(input.id);
        const deleted = yield* AgentAppData.deleteRecord(
          dataPath(input.id),
          input.collection,
          input.recordId,
        );
        return { deleted };
      }).pipe(lockFor(input.id).withPermits(1));
    },
  );

  const archiveSize = Effect.fn("AgentApps.archiveSize")(function* (id: string) {
    if (!(yield* archive.exists(id))) return 0;
    const { root } = archive.paths(id);
    const entries = yield* fs
      .readDirectory(root, { recursive: true })
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const sizes = yield* Effect.forEach(
      entries,
      (entry) =>
        fs.stat(path.join(root, entry)).pipe(
          Effect.map((info) => (info.type === "File" ? Number(info.size) : 0)),
          Effect.orElseSucceed(() => 0),
        ),
      { concurrency: 16 },
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  });

  const dataInfo: AgentApps["Service"]["dataInfo"] = Effect.fn("AgentApps.dataInfo")(
    function* (id) {
      yield* readManifest(id);
      const records = yield* AgentAppData.dataInfo(dataPath(id));
      return { ...records, sizeBytes: records.sizeBytes + (yield* archiveSize(id)) };
    },
  );

  const clearData: AgentApps["Service"]["clearData"] = Effect.fn("AgentApps.clearData")(
    function* (id) {
      yield* readManifest(id);
      // Outside the lock, for the same reason as in `save`.
      yield* archive.remove(id);
      yield* Effect.gen(function* () {
        yield* readManifest(id);
        // A journal a crash left behind would be replayed into the next file of this name.
        for (const file of [dataPath(id), `${dataPath(id)}-journal`]) {
          yield* fs.remove(file, { force: true }).pipe(Effect.orDie);
        }
      }).pipe(lockFor(id).withPermits(1));
    },
  );

  const archiveAccess: AgentApps["Service"]["archiveAccess"] = Effect.fn("AgentApps.archiveAccess")(
    function* (id, permission) {
      const manifest = yield* readManifest(id);
      if (manifest.permissions.includes(permission)) return manifest;
      return yield* new AgentArchiveError({
        code: "permission",
        permission,
        reason: PERMISSION_DENIED[permission],
      });
    },
  );

  const credential: AgentApps["Service"]["credential"] = Effect.fn("AgentApps.credential")(
    function* (id, name) {
      const manifest = yield* readManifest(id);
      return manifest.credentials.some((spec) => spec.name === name)
        ? yield* readSecret(id, name)
        : Option.none<string>();
    },
  );

  const filePath: AgentApps["Service"]["filePath"] = Effect.fn("AgentApps.filePath")(
    function* (input) {
      const file = yield* findFile(input.id, input.name);
      return { file, path: path.join(filesDir(input.id), file.name) };
    },
  );

  return AgentApps.of({
    list: SubscriptionRef.get(listRef),
    changes: SubscriptionRef.changes(listRef),
    get: Effect.fn("AgentApps.get")((id: string) => readManifest(id)),
    save,
    delete: deleteApp,
    setCredential,
    clearCredential,
    listFiles,
    uploadFile,
    readFileText,
    deleteFile,
    request,
    prepareUpload,
    prepareDownload,
    receiveUpload,
    prepareExport,
    importContents,
    openDownload,
    startAgent,
    setPreferences,
    cancelAgent,
    agentStatus,
    listRecords,
    saveRecord,
    deleteRecord,
    dataInfo,
    clearData,
    archiveAccess,
    projectId: Effect.fn("AgentApps.projectId")(function* (id: string) {
      return Option.fromUndefinedOr(yield* projectOf(yield* readManifest(id)));
    }),
    credential,
    storeFile,
    filePath,
  });
});

export const layer = Layer.effect(
  AgentApps,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return yield* makeAgentApps({ directory: path.join(config.stateDir, "agent-apps") });
  }),
);
