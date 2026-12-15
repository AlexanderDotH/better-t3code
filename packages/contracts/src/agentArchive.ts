import * as Schema from "effect/Schema";

import { AgentAppId } from "./agentApps.ts";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The credential an app declares for transcription. */
export const AGENT_ARCHIVE_TRANSCRIPTION_CREDENTIAL = "ASSEMBLYAI_API_KEY";
export const AGENT_ARCHIVE_PAGE_MAX = 200;

const Text = Schema.String;
const PersonKey = Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,40}$/));
const ImportId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const SnapshotId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const ChatId = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
/** The SHA-256 of the file's bytes in hex. */
const MediaId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
/** Local wall-clock time as the export wrote it, `YYYY-MM-DDTHH:mm:ss`, without a zone. */
const LocalTime = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/),
);
const page = {
  offset: Schema.optionalKey(NonNegativeInt),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AGENT_ARCHIVE_PAGE_MAX })),
  ),
};

export const ArchiveMediaKind = Schema.Literals([
  "image",
  "sticker",
  "video",
  "audio",
  "document",
  "contact",
  "other",
]);
export type ArchiveMediaKind = typeof ArchiveMediaKind.Type;

/** A person the app knows; `match` suggests senders whose name contains one of these words. */
export const ArchivePerson = Schema.Struct({
  key: PersonKey,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  match: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(80)))),
});
export type ArchivePerson = typeof ArchivePerson.Type;

/** Everything personal about an analysis comes from the app document, never from this repository. */
export const ArchiveSettings = Schema.Struct({
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  reasoningEffort: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  language: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  people: Schema.Array(ArchivePerson).check(Schema.isMaxLength(20)),
  /** The app's rules for judging the conversation. */
  instructions: Schema.String.check(Schema.isMaxLength(8_000)),
});
export type ArchiveSettings = typeof ArchiveSettings.Type;

export const ArchiveImportStatus = Schema.Literals([
  "extracting",
  "parsing",
  "review",
  "importing",
  "completed",
  "failed",
  "cancelled",
]);
export type ArchiveImportStatus = typeof ArchiveImportStatus.Type;

const CountByKind = Schema.Struct({
  kind: ArchiveMediaKind,
  count: NonNegativeInt,
  bytes: NonNegativeInt,
});

export const ArchivePreview = Schema.Struct({
  platform: Schema.Literals(["android", "ios", "unknown"]),
  firstAt: Schema.NullOr(LocalTime),
  lastAt: Schema.NullOr(LocalTime),
  entries: NonNegativeInt,
  systemEntries: NonNegativeInt,
  senders: Schema.Array(
    Schema.Struct({ sender: Text, count: NonNegativeInt, person: Schema.NullOr(PersonKey) }),
  ),
  media: Schema.Array(CountByKind),
  /** Messages that point at an attachment, and how many of those files are in the export. */
  references: NonNegativeInt,
  referencesResolved: NonNegativeInt,
  omittedMedia: NonNegativeInt,
  missingFiles: Schema.Array(Text),
  missingFileCount: NonNegativeInt,
  unparsedLines: NonNegativeInt,
  /** Against everything stored so far. */
  newEntries: NonNegativeInt,
  knownEntries: NonNegativeInt,
  newMedia: NonNegativeInt,
  knownMedia: NonNegativeInt,
  /** What confirming sends to outside services. */
  external: Schema.Struct({
    model: NonNegativeInt,
    transcription: NonNegativeInt,
    images: NonNegativeInt,
    videos: NonNegativeInt,
    documents: NonNegativeInt,
    transcriptionBytes: NonNegativeInt,
  }),
  /** Set when the file is an archive another T3 Code exported: what comes with it already analysed. */
  archive: Schema.optionalKey(
    Schema.Struct({
      createdAt: Text,
      snapshots: NonNegativeInt,
      /** Pictures, videos and documents with a description, and recordings with a transcript. */
      described: NonNegativeInt,
      transcribed: NonNegativeInt,
      /** Analysed stretches of the chat, and the reports written from them. */
      sections: NonNegativeInt,
      reports: NonNegativeInt,
      chats: NonNegativeInt,
    }),
  ),
});
export type ArchivePreview = typeof ArchivePreview.Type;

export const ArchiveImport = Schema.Struct({
  importId: ImportId,
  fileName: Text,
  status: ArchiveImportStatus,
  /** 0–100 while extracting, parsing or importing. */
  percent: Schema.Number,
  error: Schema.NullOr(Text),
  preview: Schema.NullOr(ArchivePreview),
  snapshotId: Schema.NullOr(SnapshotId),
  createdAt: Text,
  updatedAt: Text,
});
export type ArchiveImport = typeof ArchiveImport.Type;

/** The export of a whole archive into one ZIP file among the app's files; the latest since the server started. */
export const ArchiveExport = Schema.Struct({
  status: Schema.Literals(["running", "completed", "failed"]),
  percent: Schema.Number,
  fileName: Text,
  error: Schema.NullOr(Text),
});
export type ArchiveExport = typeof ArchiveExport.Type;

export const ArchiveSnapshot = Schema.Struct({
  snapshotId: SnapshotId,
  /** 1, 2, 3, … in import order. */
  number: NonNegativeInt,
  fileName: Text,
  createdAt: Text,
  platform: Text,
  firstAt: Schema.NullOr(LocalTime),
  lastAt: Schema.NullOr(LocalTime),
  entries: NonNegativeInt,
  mediaCount: NonNegativeInt,
  /** Against the snapshot imported before it; null for the first. */
  added: NonNegativeInt,
  unchanged: NonNegativeInt,
  missing: NonNegativeInt,
});
export type ArchiveSnapshot = typeof ArchiveSnapshot.Type;

export const ArchiveMessageMedia = Schema.Struct({
  mediaId: Schema.NullOr(MediaId),
  name: Text,
  kind: ArchiveMediaKind,
  mimeType: Text,
  state: Schema.Literals(["present", "missing", "omitted"]),
  /** The AI description or transcript in short, once there is one. */
  summary: Schema.NullOr(Text),
});

export const ArchiveMessage = Schema.Struct({
  messageId: NonNegativeInt,
  position: NonNegativeInt,
  sentAt: LocalTime,
  sender: Schema.NullOr(Text),
  person: Schema.NullOr(PersonKey),
  /** The person's name, else the sender as exported; empty for system entries. */
  name: Text,
  kind: Schema.Literals(["message", "system"]),
  text: Text,
  media: Schema.NullOr(ArchiveMessageMedia),
  /** With a search: the matching excerpt, hits wrapped in `**`. */
  excerpt: Schema.NullOr(Text),
});
export type ArchiveMessage = typeof ArchiveMessage.Type;

/** A clickable reference to one message of the snapshot an answer is about. */
export const ArchiveSource = Schema.Struct({
  messageId: NonNegativeInt,
  position: NonNegativeInt,
  sentAt: LocalTime,
  name: Text,
  excerpt: Text,
  mediaId: Schema.NullOr(MediaId),
});
export type ArchiveSource = typeof ArchiveSource.Type;

export const ArchiveTranscript = Schema.Struct({
  text: Text,
  language: Schema.NullOr(Text),
  segments: Schema.Array(
    Schema.Struct({ startMs: NonNegativeInt, endMs: NonNegativeInt, text: Text }),
  ),
  /** False when the provider did not confirm deleting its copy. */
  providerDeleted: Schema.Boolean,
});
export type ArchiveTranscript = typeof ArchiveTranscript.Type;

export const ArchiveMediaAnalysis = Schema.Struct({
  summary: Text,
  description: Text,
  observations: Schema.Array(Text),
  interpretations: Schema.Array(Text),
  unreadable: Schema.Array(Text),
  visibleText: Text,
  conversation: Text,
  /** Videos only: the scenes that were looked at, in order. */
  timeline: Schema.Array(
    Schema.Struct({ startMs: NonNegativeInt, endMs: NonNegativeInt, description: Text }),
  ),
  /** What the analysis could not cover, such as moments between video frames. */
  gaps: Schema.Array(Text),
  model: Text,
});
export type ArchiveMediaAnalysis = typeof ArchiveMediaAnalysis.Type;

export const ArchiveJobState = Schema.Literals([
  "none",
  "queued",
  "running",
  "done",
  "failed",
  "blocked",
  "cancelled",
]);
export type ArchiveJobState = typeof ArchiveJobState.Type;

export const ArchiveMedia = Schema.Struct({
  mediaId: MediaId,
  name: Text,
  kind: ArchiveMediaKind,
  mimeType: Text,
  sizeBytes: NonNegativeInt,
  durationMs: Schema.NullOr(NonNegativeInt),
  references: NonNegativeInt,
  firstAt: Schema.NullOr(LocalTime),
  firstMessageId: Schema.NullOr(NonNegativeInt),
  /** Who sent it first. */
  senderName: Text,
  analysisState: ArchiveJobState,
  transcriptState: ArchiveJobState,
  error: Schema.NullOr(Text),
  summary: Schema.NullOr(Text),
});
export type ArchiveMedia = typeof ArchiveMedia.Type;

export const ArchiveMediaDetail = Schema.Struct({
  ...ArchiveMedia.fields,
  analysis: Schema.NullOr(ArchiveMediaAnalysis),
  transcript: Schema.NullOr(ArchiveTranscript),
  /** Text read locally from a PDF or contact card. */
  extractedText: Schema.NullOr(Text),
  sources: Schema.Array(ArchiveSource),
});
export type ArchiveMediaDetail = typeof ArchiveMediaDetail.Type;

export const ArchiveJobKind = Schema.Literals([
  "image",
  "video",
  "audio",
  "document",
  "other",
  "issue",
  "plan",
  "section",
  "period",
  "report",
  "chat",
]);
export type ArchiveJobKind = typeof ArchiveJobKind.Type;

export const ArchiveQueue = Schema.Struct({
  paused: Schema.Boolean,
  total: NonNegativeInt,
  done: NonNegativeInt,
  queued: NonNegativeInt,
  running: NonNegativeInt,
  failed: NonNegativeInt,
  blocked: NonNegativeInt,
  cancelled: NonNegativeInt,
  percent: Schema.Number,
  /** Epoch ms the queue waits for, after a provider limit. */
  waitingUntil: Schema.NullOr(Schema.Number),
  waitingReason: Schema.NullOr(Text),
  kinds: Schema.Array(
    Schema.Struct({
      kind: ArchiveJobKind,
      total: NonNegativeInt,
      done: NonNegativeInt,
      queued: NonNegativeInt,
      running: NonNegativeInt,
      failed: NonNegativeInt,
      blocked: NonNegativeInt,
      cancelled: NonNegativeInt,
    }),
  ),
  /** The latest distinct problems, newest first, at most 20. */
  problems: Schema.Array(
    Schema.Struct({
      kind: ArchiveJobKind,
      state: ArchiveJobState,
      reason: Text,
      count: NonNegativeInt,
    }),
  ),
});
export type ArchiveQueue = typeof ArchiveQueue.Type;

const PersonStat = Schema.Struct({
  person: Schema.NullOr(PersonKey),
  name: Text,
  messages: NonNegativeInt,
  words: NonNegativeInt,
  media: NonNegativeInt,
  audio: NonNegativeInt,
  /** Conversations this person opened after a silence of six hours or more. */
  started: NonNegativeInt,
  medianReplyMinutes: Schema.NullOr(Schema.Number),
});

export const ArchiveOverview = Schema.Struct({
  snapshot: Schema.NullOr(ArchiveSnapshot),
  snapshotCount: NonNegativeInt,
  messages: NonNegativeInt,
  systemEntries: NonNegativeInt,
  activeDays: NonNegativeInt,
  people: Schema.Array(PersonStat),
  media: Schema.Array(CountByKind),
  /** One row per month and person, `YYYY-MM`. */
  months: Schema.Array(Schema.Struct({ month: Text, name: Text, messages: NonNegativeInt })),
  /** Messages by local hour 0–23 and person. */
  hours: Schema.Array(
    Schema.Struct({ hour: NonNegativeInt, name: Text, messages: NonNegativeInt }),
  ),
  queue: ArchiveQueue,
});
export type ArchiveOverview = typeof ArchiveOverview.Type;

export const ArchiveReport = Schema.Struct({
  reportId: Text,
  /** `topics`, `changes`, `affection`, `conflict`, `needs`, `profile` or `period`. */
  kind: Text,
  title: Text,
  person: Schema.NullOr(PersonKey),
  state: ArchiveJobState,
  /** Markdown; statements that go beyond the messages are marked as interpretation. */
  body: Text,
  evidence: Schema.Array(Schema.Struct({ claim: Text, sources: Schema.Array(ArchiveSource) })),
  counterEvidence: Schema.Array(
    Schema.Struct({ claim: Text, sources: Schema.Array(ArchiveSource) }),
  ),
  uncertainties: Schema.Array(Text),
  from: Schema.NullOr(LocalTime),
  to: Schema.NullOr(LocalTime),
  /** Older than the newest analysed content of the snapshot. */
  outdated: Schema.Boolean,
  /** While it is being written: how many parts of the chat were read for it. Older servers omit it. */
  reading: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ done: NonNegativeInt, total: NonNegativeInt })),
  ),
  updatedAt: Text,
});
export type ArchiveReport = typeof ArchiveReport.Type;

export const ArchiveChat = Schema.Struct({
  chatId: ChatId,
  title: Text,
  snapshotId: Schema.NullOr(SnapshotId),
  snapshotNumber: Schema.NullOr(NonNegativeInt),
  messageCount: NonNegativeInt,
  createdAt: Text,
  updatedAt: Text,
});
export type ArchiveChat = typeof ArchiveChat.Type;

export const ArchiveChatMessage = Schema.Struct({
  chatMessageId: Text,
  role: Schema.Literals(["user", "assistant"]),
  /** Markdown. Assistant text cites `[1]`, `[2]`, … into `sources`. */
  text: Text,
  state: Schema.Literals(["done", "pending", "failed", "cancelled"]),
  /** What the agent is doing while pending, for example "Durchsucht Nachrichten". */
  progress: Schema.NullOr(Text),
  error: Schema.NullOr(Text),
  sources: Schema.Array(ArchiveSource),
  createdAt: Text,
});
export type ArchiveChatMessage = typeof ArchiveChatMessage.Type;

export const ArchiveIssue = Schema.Struct({
  issueId: NonNegativeInt,
  kind: Schema.Literals(["unparsed-line", "missing-file", "ambiguous-file", "unreferenced-file"]),
  /** The export's own text, never changed. */
  raw: Text,
  state: Schema.Literals(["open", "resolved", "unresolvable"]),
  note: Schema.NullOr(Text),
  sentAt: Schema.NullOr(LocalTime),
});
export type ArchiveIssue = typeof ArchiveIssue.Type;

export const ArchiveChange = Schema.Literals(["added", "unchanged", "missing"]);
export type ArchiveChange = typeof ArchiveChange.Type;

const snapshot = { snapshotId: Schema.optionalKey(SnapshotId) };

export const ArchiveQuery = Schema.Union([
  Schema.Struct({ view: Schema.Literal("imports") }),
  Schema.Struct({ view: Schema.Literal("overview"), ...snapshot }),
  Schema.Struct({
    view: Schema.Literal("messages"),
    ...snapshot,
    query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    person: Schema.optionalKey(PersonKey),
    mediaKind: Schema.optionalKey(ArchiveMediaKind),
    from: Schema.optionalKey(LocalTime),
    to: Schema.optionalKey(LocalTime),
    /** Ignores the filters and answers the page that holds this message. */
    around: Schema.optionalKey(NonNegativeInt),
    ...page,
  }),
  Schema.Struct({
    view: Schema.Literal("media"),
    ...snapshot,
    kind: Schema.optionalKey(ArchiveMediaKind),
    person: Schema.optionalKey(PersonKey),
    query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    ...page,
  }),
  Schema.Struct({ view: Schema.Literal("media-item"), ...snapshot, mediaId: MediaId }),
  Schema.Struct({
    view: Schema.Literal("media-url"),
    mediaId: MediaId,
    variant: Schema.optionalKey(Schema.Literals(["original", "thumbnail"])),
  }),
  Schema.Struct({ view: Schema.Literal("queue") }),
  Schema.Struct({ view: Schema.Literal("reports"), ...snapshot }),
  Schema.Struct({ view: Schema.Literal("chats") }),
  Schema.Struct({ view: Schema.Literal("chat"), chatId: ChatId }),
  Schema.Struct({
    view: Schema.Literal("compare"),
    from: SnapshotId,
    to: SnapshotId,
    change: Schema.optionalKey(ArchiveChange),
    ...page,
  }),
  Schema.Struct({ view: Schema.Literal("issues"), ...snapshot, ...page }),
]);
export type ArchiveQuery = typeof ArchiveQuery.Type;
export const AgentAppArchiveQueryInput = Schema.Struct({ id: AgentAppId, query: ArchiveQuery });
export type AgentAppArchiveQueryInput = typeof AgentAppArchiveQueryInput.Type;

const paged = { total: NonNegativeInt, offset: NonNegativeInt };
export const ArchiveQueryResult = Schema.Union([
  Schema.Struct({
    view: Schema.Literal("imports"),
    current: Schema.NullOr(ArchiveImport),
    snapshots: Schema.Array(ArchiveSnapshot),
    /** Servers before `agentAppsVersion` 7 omit it. */
    export: Schema.optionalKey(Schema.NullOr(ArchiveExport)),
  }),
  Schema.Struct({ view: Schema.Literal("overview"), ...ArchiveOverview.fields }),
  Schema.Struct({
    view: Schema.Literal("messages"),
    ...paged,
    items: Schema.Array(ArchiveMessage),
  }),
  Schema.Struct({ view: Schema.Literal("media"), ...paged, items: Schema.Array(ArchiveMedia) }),
  Schema.Struct({ view: Schema.Literal("media-item"), media: ArchiveMediaDetail }),
  Schema.Struct({
    view: Schema.Literal("media-url"),
    relativeUrl: Text,
    mimeType: Text,
    kind: ArchiveMediaKind,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({ view: Schema.Literal("queue"), queue: ArchiveQueue }),
  Schema.Struct({ view: Schema.Literal("reports"), reports: Schema.Array(ArchiveReport) }),
  Schema.Struct({ view: Schema.Literal("chats"), chats: Schema.Array(ArchiveChat) }),
  Schema.Struct({
    view: Schema.Literal("chat"),
    chat: ArchiveChat,
    messages: Schema.Array(ArchiveChatMessage),
    pending: Schema.Boolean,
  }),
  Schema.Struct({
    view: Schema.Literal("compare"),
    ...paged,
    counts: Schema.Struct({
      added: NonNegativeInt,
      unchanged: NonNegativeInt,
      missing: NonNegativeInt,
    }),
    items: Schema.Array(Schema.Struct({ change: ArchiveChange, message: ArchiveMessage })),
  }),
  Schema.Struct({ view: Schema.Literal("issues"), ...paged, items: Schema.Array(ArchiveIssue) }),
]);
export type ArchiveQueryResult = typeof ArchiveQueryResult.Type;

export const ArchiveCommand = Schema.Union([
  /** Unpacks an uploaded app file locally and reads it. Sends nothing anywhere. */
  Schema.Struct({
    action: Schema.Literal("preview"),
    file: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
    people: Schema.Array(ArchivePerson).check(Schema.isMaxLength(20)),
  }),
  /** Sends only the shape of the first lines (digits as 9, letters as x) to the model. */
  Schema.Struct({
    action: Schema.Literal("detect-format"),
    importId: ImportId,
    settings: ArchiveSettings,
  }),
  Schema.Struct({
    action: Schema.Literal("assign"),
    importId: ImportId,
    sender: Text,
    person: Schema.NullOr(PersonKey),
  }),
  /** Stores the snapshot and starts the analysis, including the outside services. */
  Schema.Struct({
    action: Schema.Literal("confirm"),
    importId: ImportId,
    settings: ArchiveSettings,
  }),
  Schema.Struct({ action: Schema.Literal("cancel"), importId: ImportId }),
  Schema.Struct({ action: Schema.Literal("delete-snapshot"), snapshotId: SnapshotId }),
  /**
   * Writes the archive with its media and results, and the app's document, into a ZIP file among the
   * app's files. `preview` takes that file too. Questions and answers are left out unless `chats`.
   */
  Schema.Struct({
    action: Schema.Literal("export"),
    chats: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ action: Schema.Literal("cancel-export") }),
  Schema.Struct({
    action: Schema.Literal("queue"),
    /** `cancel` stops what is left; `retry` queues failed, blocked and cancelled work again. */
    control: Schema.Literals(["pause", "resume", "cancel", "retry"]),
    kind: Schema.optionalKey(ArchiveJobKind),
  }),
  /** Reads the chat again for one report, or for all, and replaces them once they are written. */
  Schema.Struct({
    action: Schema.Literal("rewrite-reports"),
    reportId: Schema.optionalKey(Text),
    ...snapshot,
  }),
  Schema.Struct({
    action: Schema.Literal("ask"),
    chatId: Schema.optionalKey(ChatId),
    snapshotId: Schema.optionalKey(SnapshotId),
    question: TrimmedNonEmptyString.check(Schema.isMaxLength(8_000)),
  }),
  Schema.Struct({ action: Schema.Literal("stop-answer"), chatId: ChatId }),
  Schema.Struct({
    action: Schema.Literal("rename-chat"),
    chatId: ChatId,
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  }),
  Schema.Struct({ action: Schema.Literal("delete-chat"), chatId: ChatId }),
]);
export type ArchiveCommand = typeof ArchiveCommand.Type;
export const AgentAppArchiveCommandInput = Schema.Struct({
  id: AgentAppId,
  command: ArchiveCommand,
});
export type AgentAppArchiveCommandInput = typeof AgentAppArchiveCommandInput.Type;

export const ArchiveCommandResult = Schema.Struct({
  importId: Schema.optionalKey(ImportId),
  snapshotId: Schema.optionalKey(SnapshotId),
  chatId: Schema.optionalKey(ChatId),
});
export type ArchiveCommandResult = typeof ArchiveCommandResult.Type;

export const AgentArchiveErrorCode = Schema.Literals([
  "not-found",
  "invalid",
  /** The app lacks a permission; `permission` names it. */
  "permission",
  /** The archive is damaged, encrypted or not a chat export. */
  "unreadable",
  "busy",
  "failed",
]);
export class AgentArchiveError extends Schema.TaggedError<AgentArchiveError>()(
  "AgentArchiveError",
  {
    code: AgentArchiveErrorCode,
    reason: Schema.String,
    permission: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return this.reason;
  }
}
