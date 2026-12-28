import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const AGENT_APP_DOCUMENT_MAX_CHARS = 200_000;
/** The cap of the base64 `agentApps.uploadFile` RPC; larger files go through `agentApps.prepareUpload`. */
export const AGENT_APP_RPC_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** @deprecated The RPC upload cap, kept for version 1 clients; use `AGENT_APP_RPC_UPLOAD_MAX_BYTES`. */
export const AGENT_APP_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const AGENT_APP_LARGE_FILE_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const AGENT_APP_TOTAL_FILE_MAX_BYTES = 10 * 1024 * 1024 * 1024;
/** ZIP transfers use the streaming upload route. The base64 RPC keeps its own limit. */
export const isAgentAppZip = (name: string) => name.toLowerCase().endsWith(".zip");
export const AGENT_APP_MAX_FILES = 500;
export const AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS = 100_000;
export const AGENT_APP_REQUEST_DEFAULT_TIMEOUT_MS = 20_000;
export const AGENT_APP_REQUEST_MAX_TIMEOUT_MS = 60_000;
/** Allowed only with `saveAs` or `bodyFile`. */
export const AGENT_APP_TRANSFER_MAX_TIMEOUT_MS = 300_000;
export const AGENT_APP_RESPONSE_MAX_BYTES = 5 * 1024 * 1024;
const AGENT_APP_AGENT_PROMPT_MAX_CHARS = 20_000;
export const AGENT_APP_RESULT_MAX_CHARS = 1_000_000;
/** Everything an app's records may take on disk. */
export const AGENT_APP_DATA_MAX_BYTES = 100 * 1024 * 1024;
export const AGENT_APP_RECORD_MAX_CHARS = 1_000_000;
/** The most records one `listRecords` answers, and how many it answers without a `limit`. */
export const AGENT_APP_RECORDS_MAX_LIMIT = 1_000;
export const AGENT_APP_MAX_RUNNING_AGENTS = 3;
export const AGENT_APP_MAX_AGENT_STARTS_PER_HOUR = 30;

export const AgentAppId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("AgentAppId"),
);
export type AgentAppId = typeof AgentAppId.Type;

export const AgentAppCredentialName = Schema.String.check(Schema.isPattern(/^[A-Z0-9_]{1,64}$/));
export type AgentAppCredentialName = typeof AgentAppCredentialName.Type;

export const AgentAppCredentialSpec = Schema.Struct({
  name: AgentAppCredentialName,
  label: Schema.String.check(Schema.isMaxLength(120)),
});
export type AgentAppCredentialSpec = typeof AgentAppCredentialSpec.Type;

/** A host name such as `api.example.com`; subdomains are allowed too. */
const AgentAppHost = TrimmedNonEmptyString.check(Schema.isMaxLength(253));

const agentAppEditableFields = {
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  description: Schema.String.check(Schema.isMaxLength(300)),
  document: Schema.String.check(Schema.isMaxLength(AGENT_APP_DOCUMENT_MAX_CHARS)),
  hosts: Schema.Array(AgentAppHost).check(Schema.isMaxLength(20)),
  credentials: Schema.Array(AgentAppCredentialSpec).check(Schema.isMaxLength(20)),
};

/**
 * What the user allowed an app's archive to do. `archive` covers importing and reading it, `media` sending
 * pictures, video frames and documents to the model, `transcription` sending audio to AssemblyAI, and
 * `background` running confirmed work beyond the limits on agents.
 */
export const AgentAppPermission = Schema.Literals([
  "archive",
  "media",
  "transcription",
  "background",
]);
export type AgentAppPermission = typeof AgentAppPermission.Type;

/** Absent on apps saved before archives existed, which may not keep one. */
const AgentAppPermissions = Schema.Array(AgentAppPermission).pipe(
  Schema.withDecodingDefault(Effect.succeed([])),
);

/** Absent on apps saved before agents existed, which may not start any. */
const AgentAppAgentsAllowed = Schema.optional(Schema.Boolean).pipe(
  Schema.withDecodingDefault(Effect.succeed(false)),
);

const preferences = {
  pinned: Schema.optionalKey(Schema.Boolean),
  favorite: Schema.optionalKey(Schema.Boolean),
};
export const AgentAppSetPreferencesInput = Schema.Struct({
  id: AgentAppId,
  ...preferences,
  /** Omitted keeps the app's agent; null goes back to the default. */
  agentModel: Schema.optionalKey(Schema.NullOr(ModelSelection)),
});
export type AgentAppSetPreferencesInput = typeof AgentAppSetPreferencesInput.Type;

export const AgentAppManifest = Schema.Struct({
  id: AgentAppId,
  ...agentAppEditableFields,
  ...preferences,
  sourceThreadId: Schema.optionalKey(ThreadId),
  /** The user allowed this app to start agents. */
  agents: AgentAppAgentsAllowed,
  permissions: AgentAppPermissions,
  /** Where its agents run; else the project of `sourceThreadId`. */
  agentProjectId: Schema.optionalKey(ProjectId),
  /** Does the app's AI work; else the project's default model, and for an archive the one it names. */
  agentModel: Schema.optionalKey(ModelSelection),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AgentAppManifest = typeof AgentAppManifest.Type;

export const AgentAppCredentialStatus = Schema.Struct({
  name: AgentAppCredentialName,
  set: Schema.Boolean,
});
export type AgentAppCredentialStatus = typeof AgentAppCredentialStatus.Type;

export const AgentAppJob = Schema.Struct({
  threadId: ThreadId,
  startedAt: Schema.Number,
  title: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Literals(["running", "completed", "failed", "cancelled"])),
  error: Schema.optionalKey(Schema.String),
  updatedAt: Schema.optionalKey(IsoDateTime),
});
export type AgentAppJob = typeof AgentAppJob.Type;

export const AgentAppSummary = Schema.Struct({
  ...preferences,
  jobs: Schema.optionalKey(Schema.Array(AgentAppJob)),
  id: AgentAppId,
  name: agentAppEditableFields.name,
  description: agentAppEditableFields.description,
  hosts: agentAppEditableFields.hosts,
  credentials: agentAppEditableFields.credentials,
  sourceThreadId: Schema.optionalKey(ThreadId),
  agents: AgentAppAgentsAllowed,
  permissions: AgentAppPermissions,
  agentProjectId: Schema.optionalKey(ProjectId),
  agentModel: Schema.optionalKey(ModelSelection),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  credentialStatus: Schema.Array(AgentAppCredentialStatus),
  fileCount: NonNegativeInt,
});
export type AgentAppSummary = typeof AgentAppSummary.Type;

export const AgentAppFile = Schema.Struct({
  name: Schema.String,
  sizeBytes: NonNegativeInt,
  mimeType: Schema.String,
  uploadedAt: IsoDateTime,
});
export type AgentAppFile = typeof AgentAppFile.Type;

const AgentAppFileName = TrimmedNonEmptyString.check(Schema.isMaxLength(120));

export const AgentAppIdInput = Schema.Struct({ id: AgentAppId });
export type AgentAppIdInput = typeof AgentAppIdInput.Type;

/** Creates an app when `id` is absent; otherwise replaces its editable fields. */
export const AgentAppSaveInput = Schema.Struct({
  id: Schema.optionalKey(AgentAppId),
  ...agentAppEditableFields,
  sourceThreadId: Schema.optionalKey(ThreadId),
  /** Omitted keeps the app's current choice; a new app starts without agents. */
  agents: Schema.optionalKey(Schema.Boolean),
  /** Omitted keeps the app's current permissions; a new app starts with none. */
  permissions: Schema.optionalKey(Schema.Array(AgentAppPermission)),
  /** Omitted keeps the current project; null clears it. */
  agentProjectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
});
export type AgentAppSaveInput = typeof AgentAppSaveInput.Type;

export const AGENT_APP_EXPORT_VERSION = 1;
/**
 * The app itself, never with credential values. An exported ZIP file starts with it, under this name
 * and uncompressed, so a client can read it without unpacking the rest.
 */
export const AGENT_APP_EXPORT_ENTRY = "t3-app.json";
export const AgentAppExportContents = Schema.Struct({
  archive: Schema.Boolean,
  records: NonNegativeInt,
  files: NonNegativeInt,
});
export type AgentAppExportContents = typeof AgentAppExportContents.Type;
export const AgentAppExport = Schema.Struct({
  format: Schema.Literal("t3-app"),
  version: PositiveInt,
  ...agentAppEditableFields,
  agents: Schema.Boolean,
  permissions: Schema.Array(AgentAppPermission),
  /** What else the file holds. Absent in the first exports, which were all of archives. */
  contents: AgentAppExportContents.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({ archive: true, records: 0, files: 0 })),
  ),
});
export type AgentAppExport = typeof AgentAppExport.Type;

export const AgentAppPrepareExportInput = Schema.Struct({
  id: AgentAppId,
  /** The entries the app stored. */
  records: Schema.Boolean,
  files: Schema.Boolean,
});
export type AgentAppPrepareExportInput = typeof AgentAppPrepareExportInput.Type;

/** The server writes the ZIP file while it is downloaded, and keeps none. */
export const AgentAppPrepareExportResult = Schema.Struct({
  relativeUrl: Schema.String,
  fileName: Schema.String,
  expiresAt: Schema.Number,
});
export type AgentAppPrepareExportResult = typeof AgentAppPrepareExportResult.Type;

export const AgentAppSetCredentialInput = Schema.Struct({
  id: AgentAppId,
  name: AgentAppCredentialName,
  value: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16_384)),
});
export type AgentAppSetCredentialInput = typeof AgentAppSetCredentialInput.Type;

export const AgentAppClearCredentialInput = Schema.Struct({
  id: AgentAppId,
  name: AgentAppCredentialName,
});
export type AgentAppClearCredentialInput = typeof AgentAppClearCredentialInput.Type;

export const AgentAppListFilesResult = Schema.Struct({ files: Schema.Array(AgentAppFile) });
export type AgentAppListFilesResult = typeof AgentAppListFilesResult.Type;

export const AgentAppUploadFileInput = Schema.Struct({
  id: AgentAppId,
  name: AgentAppFileName,
  mimeType: Schema.String.check(Schema.isMaxLength(200)),
  dataBase64: Schema.String,
});
export type AgentAppUploadFileInput = typeof AgentAppUploadFileInput.Type;

export const AgentAppFileInput = Schema.Struct({ id: AgentAppId, name: AgentAppFileName });
export type AgentAppFileInput = typeof AgentAppFileInput.Type;

export const AgentAppReadFileTextInput = Schema.Struct({
  id: AgentAppId,
  name: AgentAppFileName,
  /** A byte offset into the file, as a previous result's `nextOffset` gives it. */
  offset: Schema.optionalKey(NonNegativeInt),
  maxChars: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS }),
    ),
  ),
});
export type AgentAppReadFileTextInput = typeof AgentAppReadFileTextInput.Type;

export const AgentAppReadFileTextResult = Schema.Struct({
  file: AgentAppFile,
  text: Schema.String,
  truncated: Schema.Boolean,
  /** The byte offset to read on from, or null at the end. Version 1 servers omit it. */
  nextOffset: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
});
export type AgentAppReadFileTextResult = typeof AgentAppReadFileTextResult.Type;

export const AgentAppRequestMethod = Schema.Literals([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
]);
export type AgentAppRequestMethod = typeof AgentAppRequestMethod.Type;

/** The `http` tool. `{{NAME}}` in the URL, header values and string bodies becomes the stored credential. */
export const AgentAppRequestInput = Schema.Struct({
  id: AgentAppId,
  method: AgentAppRequestMethod,
  url: Schema.String.check(Schema.isMaxLength(8_192)),
  headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  body: Schema.optionalKey(Schema.Union([Schema.String, Schema.Json])),
  bodyFile: Schema.optionalKey(AgentAppFileName),
  /** Streams a successful response into this app file instead of returning it. */
  saveAs: Schema.optionalKey(AgentAppFileName),
  timeoutMs: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AGENT_APP_TRANSFER_MAX_TIMEOUT_MS })),
  ),
});
export type AgentAppRequestInput = typeof AgentAppRequestInput.Type;

export const AgentAppRequestResult = Schema.Struct({
  status: Schema.Int,
  headers: Schema.Record(Schema.String, Schema.String),
  bodyText: Schema.optionalKey(Schema.String),
  bodyJson: Schema.optionalKey(Schema.Json),
  /** Set instead of a body when `saveAs` stored the response. */
  savedFile: Schema.optionalKey(AgentAppFile),
  truncated: Schema.Boolean,
});
export type AgentAppRequestResult = typeof AgentAppRequestResult.Type;

const AgentAppCollection = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/));
/** Names a value inside a record; `id`, `createdAt` and `updatedAt` name the record's own. */
const AgentAppRecordField = Schema.String.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/));
const AgentAppRecordId = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

export const AgentAppRecord = Schema.Struct({
  id: AgentAppRecordId,
  data: Schema.Record(Schema.String, Schema.Json),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AgentAppRecord = typeof AgentAppRecord.Type;

/** Records of one collection, oldest first unless `orderBy` says otherwise. */
export const AgentAppListRecordsInput = Schema.Struct({
  id: AgentAppId,
  collection: AgentAppCollection,
  /** Every field must equal its value; null also matches a record without the field. */
  where: Schema.optionalKey(
    Schema.Record(
      AgentAppRecordField,
      Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]),
    ),
  ),
  orderBy: Schema.optionalKey(AgentAppRecordField),
  descending: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AGENT_APP_RECORDS_MAX_LIMIT })),
  ),
  offset: Schema.optionalKey(NonNegativeInt),
});
export type AgentAppListRecordsInput = typeof AgentAppListRecordsInput.Type;

export const AgentAppListRecordsResult = Schema.Struct({ records: Schema.Array(AgentAppRecord) });
export type AgentAppListRecordsResult = typeof AgentAppListRecordsResult.Type;

/** Creates a record, or changes just the given fields of the one that has `recordId`. */
export const AgentAppSaveRecordInput = Schema.Struct({
  id: AgentAppId,
  collection: AgentAppCollection,
  recordId: Schema.optionalKey(AgentAppRecordId),
  data: Schema.Record(Schema.String, Schema.Json),
});
export type AgentAppSaveRecordInput = typeof AgentAppSaveRecordInput.Type;

export const AgentAppDeleteRecordInput = Schema.Struct({
  id: AgentAppId,
  collection: AgentAppCollection,
  recordId: AgentAppRecordId,
});
export type AgentAppDeleteRecordInput = typeof AgentAppDeleteRecordInput.Type;

export const AgentAppDeleteRecordResult = Schema.Struct({ deleted: Schema.Boolean });
export type AgentAppDeleteRecordResult = typeof AgentAppDeleteRecordResult.Type;

export const AgentAppDataInfo = Schema.Struct({
  collections: Schema.Array(Schema.Struct({ name: Schema.String, count: NonNegativeInt })),
  sizeBytes: NonNegativeInt,
});
export type AgentAppDataInfo = typeof AgentAppDataInfo.Type;

export const AgentAppPrepareUploadInput = Schema.Struct({
  id: AgentAppId,
  name: AgentAppFileName,
  mimeType: Schema.String.check(Schema.isMaxLength(200)),
  sizeBytes: NonNegativeInt,
});
export type AgentAppPrepareUploadInput = typeof AgentAppPrepareUploadInput.Type;

/** Send the file's exact bytes to `relativeUrl` on the environment's HTTP origin. */
export const AgentAppPrepareUploadResult = Schema.Struct({
  relativeUrl: Schema.String,
  method: Schema.Literal("POST"),
  headers: Schema.Record(Schema.String, Schema.String),
  /** Epoch milliseconds; the upload must start before then. */
  expiresAt: Schema.Number,
});
export type AgentAppPrepareUploadResult = typeof AgentAppPrepareUploadResult.Type;

export const AgentAppPrepareDownloadResult = Schema.Struct({
  relativeUrl: Schema.String,
  expiresAt: Schema.Number,
});
export type AgentAppPrepareDownloadResult = typeof AgentAppPrepareDownloadResult.Type;

export const AgentAppStartAgentInput = Schema.Struct({
  id: AgentAppId,
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(AGENT_APP_AGENT_PROMPT_MAX_CHARS)),
  title: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type AgentAppStartAgentInput = typeof AgentAppStartAgentInput.Type;

/** For compatibility the opaque job key is still called threadId. It is not a chat. */
export const AgentAppStartAgentResult = Schema.Struct({ threadId: ThreadId });
export type AgentAppStartAgentResult = typeof AgentAppStartAgentResult.Type;

export const AgentAppAgentStatusInput = Schema.Struct({ id: AgentAppId, threadId: ThreadId });
export type AgentAppAgentStatusInput = typeof AgentAppAgentStatusInput.Type;

export const AgentAppAgentStatus = Schema.Literals([
  "running",
  "waiting",
  "cancelled",
  "completed",
  "failed",
  "unknown",
]);
export type AgentAppAgentStatus = typeof AgentAppAgentStatus.Type;

export const AgentAppAgentStatusResult = Schema.Struct({
  status: AgentAppAgentStatus,
  title: Schema.String,
  error: Schema.optionalKey(Schema.String),
  lastAssistantText: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(AGENT_APP_RESULT_MAX_CHARS)),
  ),
  updatedAt: IsoDateTime,
});
export type AgentAppAgentStatusResult = typeof AgentAppAgentStatusResult.Type;

export class AgentAppNotFoundError extends Schema.TaggedError<AgentAppNotFoundError>()(
  "AgentAppNotFoundError",
  {
    id: Schema.String,
    file: Schema.optionalKey(Schema.String),
    /** A thread this app did not start. */
    threadId: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.threadId !== undefined
      ? `Agent app ${this.id} did not start job ${this.threadId}.`
      : this.file === undefined
        ? `Agent app ${this.id} was not found.`
        : `File ${this.file} of agent app ${this.id} was not found.`;
  }
}

export class AgentAppInvalidError extends Schema.TaggedError<AgentAppInvalidError>()(
  "AgentAppInvalidError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export class AgentAppHostNotAllowedError extends Schema.TaggedError<AgentAppHostNotAllowedError>()(
  "AgentAppHostNotAllowedError",
  { host: Schema.String },
) {
  override get message(): string {
    return `Host ${this.host} is not in this app's allowed hosts.`;
  }
}

export class AgentAppCredentialMissingError extends Schema.TaggedError<AgentAppCredentialMissingError>()(
  "AgentAppCredentialMissingError",
  { credential: Schema.String, declared: Schema.Boolean },
) {
  override get message(): string {
    return this.declared
      ? `Credential ${this.credential} is not set.`
      : `Credential ${this.credential} is not declared by this app.`;
  }
}

export class AgentAppTooLargeError extends Schema.TaggedError<AgentAppTooLargeError>()(
  "AgentAppTooLargeError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export class AgentAppRequestFailedError extends Schema.TaggedError<AgentAppRequestFailedError>()(
  "AgentAppRequestFailedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export const AgentAppAgentStartFailure = Schema.Literals([
  "agents-not-allowed",
  "project-required",
  "too-many-running",
  "hourly-limit",
  "launch-failed",
]);
export type AgentAppAgentStartFailure = typeof AgentAppAgentStartFailure.Type;

export class AgentAppAgentStartError extends Schema.TaggedError<AgentAppAgentStartError>()(
  "AgentAppAgentStartError",
  { code: AgentAppAgentStartFailure, reason: Schema.String },
) {
  override get message(): string {
    return this.reason;
  }
}

export const AgentAppError = Schema.Union([
  AgentAppNotFoundError,
  AgentAppInvalidError,
  AgentAppHostNotAllowedError,
  AgentAppCredentialMissingError,
  AgentAppTooLargeError,
  AgentAppRequestFailedError,
  AgentAppAgentStartError,
]);
export type AgentAppError = typeof AgentAppError.Type;

export const AGENT_APPS_WS_METHODS = {
  subscribe: "agentApps.subscribe",
  get: "agentApps.get",
  save: "agentApps.save",
  delete: "agentApps.delete",
  setCredential: "agentApps.setCredential",
  clearCredential: "agentApps.clearCredential",
  listFiles: "agentApps.listFiles",
  uploadFile: "agentApps.uploadFile",
  readFileText: "agentApps.readFileText",
  deleteFile: "agentApps.deleteFile",
  request: "agentApps.request",
  prepareUpload: "agentApps.prepareUpload",
  prepareDownload: "agentApps.prepareDownload",
  prepareExport: "agentApps.prepareExport",
  importContents: "agentApps.importContents",
  setPreferences: "agentApps.setPreferences",
  cancelAgent: "agentApps.cancelAgent",
  startAgent: "agentApps.startAgent",
  agentStatus: "agentApps.agentStatus",
  listRecords: "agentApps.listRecords",
  saveRecord: "agentApps.saveRecord",
  deleteRecord: "agentApps.deleteRecord",
  dataInfo: "agentApps.dataInfo",
  clearData: "agentApps.clearData",
  archiveQuery: "agentApps.archiveQuery",
  archiveCommand: "agentApps.archiveCommand",
} as const;
