import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS,
  AGENT_APP_RECORDS_MAX_LIMIT,
  AGENT_APP_TRANSFER_MAX_TIMEOUT_MS,
  AGENT_ARCHIVE_PAGE_MAX,
  ArchiveCommand,
  ArchiveQuery,
  type AgentAppAgentStatusResult,
  type AgentAppArchiveCommandInput,
  type AgentAppArchiveQueryInput,
  type AgentAppDeleteRecordInput,
  type AgentAppId,
  type AgentAppJob,
  type AgentAppListRecordsInput,
  type AgentAppReadFileTextInput,
  type AgentAppReadFileTextResult,
  type AgentAppRecord,
  type AgentAppRequestInput,
  type AgentAppRequestMethod,
  type AgentAppRequestResult,
  type AgentAppSaveRecordInput,
  type AgentAppStartAgentInput,
  type ArchiveCommandResult,
  type ArchiveMedia,
  type ArchiveMediaKind,
  type ArchiveMessage,
  type ArchiveQueryResult,
  type ArchiveSource,
  type ServerProvider,
} from "@t3tools/contracts";

// How a document's tool calls map to `agentApps.*` inputs and back. Web and mobile both use these,
// so a saved app behaves the same on every client. The model is told these shapes in agentUiLibrary.

/** Legacy documents may still contain this action. Jobs have no chat to open. */
export const AGENT_UI_OPEN_THREAD_ACTION = "OpenThread";

export function isAgentThreadButton(action: unknown) {
  const steps = (action as { steps?: ReadonlyArray<{ type: string; name?: string }> } | undefined)
    ?.steps;
  return (
    steps?.length === 1 &&
    steps[0]?.type === "custom_action" &&
    steps[0].name === AGENT_UI_OPEN_THREAD_ACTION
  );
}

/** Restore only an unambiguous status binding. Independent queries must not share a job. */
export function agentAppInitialState(
  document: string,
  state: Record<string, unknown> | undefined,
  jobs: ReadonlyArray<AgentAppJob> | undefined,
) {
  const job = jobs?.find((item) => item.status !== "cancelled" && item.status !== "failed");
  if (!job) return state;
  const bindings = new Set(
    Array.from(
      document.matchAll(
        /\bQuery\s*\(\s*"agent_status"\s*,\s*\{\s*"?threadId"?\s*:\s*(\$\w+)\s*\}/g,
      ),
      (match) => match[1],
    ),
  );
  if (bindings.size !== 1) return state;
  const [binding] = bindings;
  if (!binding || state?.[binding] === job.threadId) return state;
  return { ...state, [binding]: job.threadId };
}

/** Generated documents poll on a timer even after the job finishes. */
export function agentAppStatusReader(read: (id: string) => Promise<AgentAppAgentStatusResult>) {
  const results = new Map<string, AgentAppAgentStatusResult>();
  return async (id: string) => {
    const cached = results.get(id);
    if (cached) return cached;
    const result = await read(id);
    if (
      result.status === "completed" ||
      result.status === "failed" ||
      result.status === "cancelled"
    ) {
      if (results.size >= 5) results.delete(results.keys().next().value!);
      results.set(id, result);
    }
    return result;
  };
}

const REQUEST_METHODS: ReadonlySet<string> = new Set<AgentAppRequestMethod>([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
]);

type JsonValue = NonNullable<AgentAppRequestInput["body"]>;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const positiveInt = (value: unknown, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.min(Math.floor(value), max)
    : null;

/** `http({method, url, headers?, body?, bodyFile?, saveAs?, timeoutMs?})`; null when unreadable. */
export function agentUiRequestInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppRequestInput | null {
  const method = typeof args.method === "string" ? args.method.trim().toUpperCase() : "GET";
  const url = text(args.url);
  if (!REQUEST_METHODS.has(method) || url === "") return null;
  const headers: Record<string, string> = {};
  if (args.headers !== null && typeof args.headers === "object" && !Array.isArray(args.headers)) {
    for (const [name, value] of Object.entries(args.headers)) {
      if (value === null || value === undefined) continue;
      headers[name] = typeof value === "string" ? value : JSON.stringify(value);
    }
  }
  const bodyFile = text(args.bodyFile);
  const saveAs = text(args.saveAs);
  const timeoutMs = positiveInt(args.timeoutMs, AGENT_APP_TRANSFER_MAX_TIMEOUT_MS);
  return {
    id,
    method: method as AgentAppRequestMethod,
    url,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(args.body === null || args.body === undefined ? {} : { body: args.body as JsonValue }),
    ...(bodyFile ? { bodyFile } : {}),
    ...(saveAs ? { saveAs } : {}),
    ...(timeoutMs === null ? {} : { timeoutMs }),
  };
}

/** What `http` returns: `{status, json, text}`, plus `savedFile` when `saveAs` stored the body. */
export function agentUiHttpResult(result: AgentAppRequestResult) {
  return {
    status: result.status,
    json: result.bodyJson ?? null,
    text: result.bodyText ?? (result.bodyJson === undefined ? "" : JSON.stringify(result.bodyJson)),
    ...(result.savedFile ? { savedFile: result.savedFile } : {}),
  };
}

/** `file_text({name, offset?, maxChars?})`; null without a name. */
export function agentUiFileTextInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppReadFileTextInput | null {
  const name = text(args.name);
  if (name === "") return null;
  const offset =
    typeof args.offset === "number" && Number.isFinite(args.offset) && args.offset > 0
      ? Math.floor(args.offset)
      : null;
  const maxChars = positiveInt(args.maxChars, AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS);
  return {
    id,
    name,
    ...(offset === null ? {} : { offset }),
    ...(maxChars === null ? {} : { maxChars }),
  };
}

/**
 * `file_text` returns the text itself, as it always has; a call with `offset` or `maxChars` reads
 * a range and gets `{text, nextOffset}` (null at the end) to continue from.
 */
export function agentUiFileTextResult(
  result: AgentAppReadFileTextResult,
  args: Record<string, unknown>,
) {
  if (args.offset === undefined && args.maxChars === undefined) return result.text;
  return { text: result.text, nextOffset: result.nextOffset ?? null };
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const collectionName = (value: unknown) => {
  const name = text(value);
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) ? name : null;
};
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * `records({collection, where?, orderBy?, descending?, limit?, offset?})`; null when unreadable.
 */
function listRecordsInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppListRecordsInput | null {
  const collection = collectionName(args.collection);
  if (collection === null) return null;
  const where: Record<string, string | number | boolean | null> = {};
  for (const [field, value] of isPlainObject(args.where) ? Object.entries(args.where) : []) {
    if (value === undefined) continue;
    if (!FIELD_NAME.test(field) || (value !== null && typeof value === "object")) return null;
    where[field] = value as string | number | boolean | null;
  }
  const orderBy = text(args.orderBy);
  if (orderBy !== "" && !FIELD_NAME.test(orderBy)) return null;
  const limit = positiveInt(args.limit, AGENT_APP_RECORDS_MAX_LIMIT);
  const offset = positiveInt(args.offset, Number.MAX_SAFE_INTEGER);
  return {
    id,
    collection,
    ...(Object.keys(where).length > 0 ? { where } : {}),
    ...(orderBy ? { orderBy } : {}),
    ...(args.descending === true ? { descending: true } : {}),
    ...(limit === null ? {} : { limit }),
    ...(offset === null ? {} : { offset }),
  };
}

/** A record as a document sees it: its fields beside `id`, `createdAt` and `updatedAt`. */
function documentRecord({ data, id, createdAt, updatedAt }: AgentAppRecord) {
  return { ...data, id, createdAt, updatedAt };
}

/** `record_save({collection, id?, data})`; an empty id creates. Null when unreadable. */
function saveRecordInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppSaveRecordInput | null {
  const collection = collectionName(args.collection);
  const recordId = text(args.id);
  if (collection === null || recordId.length > 200 || !isPlainObject(args.data)) return null;
  // JSON drops what the socket cannot carry, such as undefined.
  const data = JSON.parse(JSON.stringify(args.data)) as AgentAppSaveRecordInput["data"];
  return { id, collection, ...(recordId ? { recordId } : {}), data };
}

/** `record_delete({collection, id})`; null without either. */
function deleteRecordInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppDeleteRecordInput | null {
  const collection = collectionName(args.collection);
  const recordId = text(args.id);
  return collection === null || recordId === "" || recordId.length > 200
    ? null
    : { id, collection, recordId };
}

/** The version of `agentAppsVersion` an environment needs to store records. */
export const AGENT_UI_RECORDS_VERSION = 4;

/** The tools a document keeps its own data with, over each client's `agentApps.*` commands. */
export function createAgentUiRecordTools(input: {
  readonly appId: AgentAppId;
  /** Throws when the environment cannot store records yet. */
  readonly assertSupported: () => void;
  readonly unreadable: () => never;
  readonly list: (
    input: AgentAppListRecordsInput,
  ) => Promise<{ readonly records: ReadonlyArray<AgentAppRecord> }>;
  readonly save: (input: AgentAppSaveRecordInput) => Promise<AgentAppRecord>;
  readonly remove: (input: AgentAppDeleteRecordInput) => Promise<{ readonly deleted: boolean }>;
}) {
  const { appId, assertSupported, unreadable } = input;
  return {
    records: async (args: Record<string, unknown>) => {
      assertSupported();
      const { records } = await input.list(listRecordsInput(appId, args) ?? unreadable());
      return records.map(documentRecord);
    },
    record_save: async (args: Record<string, unknown>) => {
      assertSupported();
      return documentRecord(await input.save(saveRecordInput(appId, args) ?? unreadable()));
    },
    record_delete: async (args: Record<string, unknown>) => {
      assertSupported();
      return await input.remove(deleteRecordInput(appId, args) ?? unreadable());
    },
  };
}

/** The version of `agentAppsVersion` an environment needs to keep archives. */
export const AGENT_UI_ARCHIVE_VERSION = 5;
/** The version of `agentAppsVersion` an environment needs to let the user choose an app's agent. */
export const AGENT_APP_AGENT_CHOICE_VERSION = 6;
/** The version of `agentAppsVersion` an environment needs to export apps as ZIP files and import them. */
export const AGENT_APP_ZIP_VERSION = 8;
/** The version of `agentAppsVersion` whose providers report `supportsAgentApps`. */
const AGENT_APP_PROVIDER_FLAG_VERSION = 9;

/** Whether a provider on a server of this `agentAppsVersion` can run an app's jobs; older servers ran them only on Codex and Claude. */
export const canWorkForApps = (
  provider: Pick<ServerProvider, "driver" | "supportsAgentApps"> | undefined,
  agentAppsVersion: number,
) =>
  provider !== undefined &&
  (agentAppsVersion >= AGENT_APP_PROVIDER_FLAG_VERSION
    ? provider.supportsAgentApps === true
    : provider.driver === "codex" || provider.driver === "claudeAgent");

export const agentAppUsesArchive = (document: string) => /"archive(?:_do)?"/.test(document);

/**
 * The AI models an app's archive sends to, to show before the user allows it: the one `chosen` for
 * the app, else those its document names.
 */
export const agentAppModelNames = (document: string, chosen?: { readonly model: string }) =>
  chosen !== undefined
    ? [chosen.model]
    : [
        ...new Set(
          Array.from(
            document.matchAll(/[{,\s]"?model"?\s*:\s*"([^"\n]{1,120})"/g),
            (match) => match[1]!,
          ),
        ),
      ];

const decodeArchiveQuery = Schema.decodeUnknownOption(ArchiveQuery);
const decodeArchiveCommand = Schema.decodeUnknownOption(ArchiveCommand);

/** Members of `archive` and `archive_do` that say nothing: an unset `$state`, an empty field. */
const givenArchiveArgs = (args: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(args).filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    ),
  );

/** What a view cannot be read without. A document has none of these before something is chosen. */
const ARCHIVE_VIEW_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "media-item": ["mediaId"],
  "media-url": ["mediaId"],
  chat: ["chatId"],
  compare: ["from", "to"],
};

/** `archive({view, ...})`: "idle" while nothing is chosen to read, null when unreadable. */
export function agentUiArchiveQuery(args: Record<string, unknown>): ArchiveQuery | "idle" | null {
  const given = givenArchiveArgs(args);
  if (given.view === undefined) return "idle";
  const keys = ARCHIVE_VIEW_KEYS[String(given.view)];
  if (keys?.some((key) => given[key] === undefined)) return "idle";
  return Option.getOrNull(
    decodeArchiveQuery({
      ...given,
      ...(typeof given.limit === "number"
        ? { limit: positiveInt(given.limit, AGENT_ARCHIVE_PAGE_MAX) ?? 1 }
        : {}),
      ...(typeof given.offset === "number"
        ? { offset: Math.max(0, Math.floor(given.offset)) }
        : {}),
    }),
  );
}

/** `archive_do({action, ...})`; null when unreadable. */
export function agentUiArchiveCommand(args: Record<string, unknown>): ArchiveCommand | null {
  const given = givenArchiveArgs(args);
  // Here an empty person is an answer: the sender is nobody the app knows.
  return Option.getOrNull(
    decodeArchiveCommand(given.action === "assign" ? { person: null, ...given } : given),
  );
}

/** Work goes on in the archive, so what a document shows will change soon. */
function archiveIsBusy(result: ArchiveQueryResult): boolean {
  switch (result.view) {
    case "imports":
      return (
        result.export?.status === "running" ||
        ["extracting", "parsing", "importing"].includes(result.current?.status ?? "")
      );
    case "overview":
    case "queue": {
      const { paused, queued, running, waitingUntil } = result.queue;
      return running > 0 || (queued > 0 && !paused && waitingUntil === null);
    }
    case "chat":
      return result.pending;
    case "media-item":
      return [result.media.analysisState, result.media.transcriptState].some(
        (state) => state === "queued" || state === "running",
      );
    default:
      return false;
  }
}

const ARCHIVE_IDLE_MS = 15_000;
const ARCHIVE_ANSWERS_KEPT = 40;

export interface AgentUiArchiveFailure {
  readonly view: "error";
  readonly message: string;
}

interface ArchiveAnswer {
  readonly value:
    | ArchiveQueryResult
    | (Extract<ArchiveQueryResult, { view: "messages" | "media" }> & { query: ArchiveQuery })
    | AgentUiArchiveFailure;
  readonly busy: boolean;
  readonly error: unknown;
  at: number;
}

/**
 * The tools a document reads and changes its archive with. A document polls at one fixed rate, so
 * while nothing runs its queries are answered from the last result, and asked again every 15 s.
 * A failed query keeps what it last showed, or answers `{view: "error"}`: it never blanks the rest.
 */
export function createAgentUiArchiveTools(input: {
  readonly appId: AgentAppId;
  /** Throws when the environment cannot keep archives yet. */
  readonly assertSupported: () => void;
  readonly unreadable: () => never;
  readonly query: (input: AgentAppArchiveQueryInput) => Promise<ArchiveQueryResult>;
  readonly command: (input: AgentAppArchiveCommandInput) => Promise<ArchiveCommandResult>;
  readonly errorText: (error: unknown) => string;
  /** Called after every query with a failure that still stands, or null. */
  readonly onFailure: (error: unknown) => void;
  readonly now: () => number;
}) {
  const { appId, now } = input;
  const answers = new Map<string, ArchiveAnswer>();
  let generation = 0;
  const expire = () => {
    for (const answer of answers.values()) answer.at = -Infinity;
  };
  const isFresh = (answer: ArchiveAnswer) => now() - answer.at < ARCHIVE_IDLE_MS;
  const standing = () => [...answers.values()].filter(isFresh);
  /** The next call of every query asks the server. */
  const refresh = () => {
    generation += 1;
    expire();
  };

  return {
    refresh,
    tools: {
      archive: async (args: Record<string, unknown>) => {
        const query = agentUiArchiveQuery(args);
        if (query === "idle") return null;
        const key = JSON.stringify(query ?? args);
        const last = answers.get(key);
        if (last && isFresh(last) && !standing().some((answer) => answer.busy)) return last.value;
        const started = generation;
        const keep = (answer: Omit<ArchiveAnswer, "at">) => {
          // What finished changed the other views too.
          if (last?.busy && !answer.busy) expire();
          answers.delete(key);
          answers.set(key, { ...answer, at: started === generation ? now() : -Infinity });
          if (answers.size > ARCHIVE_ANSWERS_KEPT) answers.delete(answers.keys().next().value!);
          input.onFailure(standing().find(({ error }) => error !== null)?.error ?? null);
          return answer.value;
        };
        try {
          input.assertSupported();
          const asked = query ?? input.unreadable();
          const value = await input.query({ id: appId, query: asked });
          return keep({
            // Messages and Gallery read the pages before and after this one with the same query.
            value:
              value.view === "messages" || value.view === "media"
                ? { ...value, query: asked }
                : value,
            busy: archiveIsBusy(value),
            error: null,
          });
        } catch (error) {
          return keep({
            value: last?.value ?? { view: "error", message: input.errorText(error) },
            busy: false,
            error,
          });
        }
      },
      archive_do: async (args: Record<string, unknown>) => {
        input.assertSupported();
        const command = agentUiArchiveCommand(args) ?? input.unreadable();
        try {
          return await input.command({ id: appId, command });
        } finally {
          refresh();
        }
      },
    },
  };
}

export type ArchiveMediaVariant = "original" | "thumbnail";
export interface ArchiveMediaLink {
  readonly url: string;
  readonly mimeType: string;
  readonly kind: ArchiveMediaKind;
  readonly expiresAt: number;
}

const LINK_MARGIN_MS = 30_000;
const ARCHIVE_LINKS_KEPT = 500;

/** Signed links to archived files: one request per file, reused until shortly before it expires. */
export function createArchiveMediaLinks(input: {
  readonly read: (mediaId: string, variant: ArchiveMediaVariant) => Promise<ArchiveMediaLink>;
  readonly now: () => number;
}) {
  const links = new Map<string, Promise<ArchiveMediaLink>>();
  return async (mediaId: string, variant: ArchiveMediaVariant, renew = false) => {
    const key = `${variant}:${mediaId}`;
    const pending = renew ? undefined : links.get(key);
    if (pending) {
      const known = await pending.catch(() => undefined);
      if (known && known.expiresAt - input.now() > LINK_MARGIN_MS) return known;
    }
    const link = input.read(mediaId, variant);
    links.delete(key);
    links.set(key, link);
    if (links.size > ARCHIVE_LINKS_KEPT) links.delete(links.keys().next().value!);
    return await link;
  };
}

/** An option is text or {value, label}; `["", @Each(...)]` nests a list, which is meant flat. */
export function agentUiSelectOptions(
  options: unknown,
): ReadonlyArray<{ readonly value: string; readonly label: string }> {
  return (Array.isArray(options) ? options.flat() : []).flatMap((option: unknown) => {
    if (option !== null && typeof option === "object") {
      const { value, label } = option as { value?: unknown; label?: unknown };
      if (value === undefined || value === null) return [];
      return [{ value: String(value), label: String(label ?? value) }];
    }
    return option === null || option === undefined
      ? []
      : [{ value: String(option), label: String(option) }];
  });
}

const isArchiveItem = (item: unknown): item is ArchiveSource =>
  isPlainObject(item) && typeof item.messageId === "number" && typeof item.sentAt === "string";

/** The `sources` a document passes to Sources; anything else is left out. */
export const archiveSources = (items: unknown): ReadonlyArray<ArchiveSource> =>
  Array.isArray(items) ? items.filter(isArchiveItem) : [];

export type ArchiveMessageRow =
  | { readonly kind: "day"; readonly key: string; readonly day: string }
  | {
      readonly kind: "message";
      readonly key: string;
      readonly message: ArchiveMessage;
      /** Where the message is in the list the document passed. */
      readonly index: number;
      /** The message before it is from the same person, so the name is not repeated. */
      readonly isContinued: boolean;
    };

/** The archive messages a document passes to Messages, in its order, with a row before each day. */
export function archiveMessageRows(items: unknown): ReadonlyArray<ArchiveMessageRow> {
  const rows: ArchiveMessageRow[] = [];
  const keys = new Set<string>();
  let previous: ArchiveMessage | null = null;
  for (const [index, item] of archiveSources(items).entries()) {
    const key = String(item.messageId);
    // Pages read at different times can overlap, when a search finds more in the meantime.
    if (keys.has(key)) continue;
    keys.add(key);
    // A source is a message without the rest; every field a row reads has a default there.
    const message = item as unknown as ArchiveMessage;
    const day = message.sentAt.slice(0, 10);
    const isNewDay = previous?.sentAt.slice(0, 10) !== day;
    if (isNewDay) {
      const dayKey = keys.has(day) ? `${day}:${key}` : day;
      keys.add(dayKey);
      rows.push({ kind: "day", key: dayKey, day });
    }
    rows.push({
      kind: "message",
      key,
      message,
      index,
      isContinued:
        !isNewDay &&
        message.kind !== "system" &&
        previous?.kind !== "system" &&
        previous?.name === message.name,
    });
    previous = message;
  }
  return rows;
}

/** The media a document passes to Gallery, each once. */
export function archiveMediaItems(items: unknown): ReadonlyArray<ArchiveMedia> {
  const found = new Map<string, ArchiveMedia>();
  for (const item of Array.isArray(items) ? items : []) {
    if (!isPlainObject(item) || typeof item.mediaId !== "string" || found.has(item.mediaId)) {
      continue;
    }
    found.set(item.mediaId, item as unknown as ArchiveMedia);
  }
  return [...found.values()];
}

export interface ArchiveTextPart {
  readonly text: string;
  readonly isHit: boolean;
}

/**
 * A message's text split at what a search found. `elsewhere` is the excerpt when the hit is not in
 * the text but, for example, in the transcript of its recording.
 */
export function archiveSearchHits(message: Pick<ArchiveMessage, "text" | "excerpt">): {
  readonly text: ReadonlyArray<ArchiveTextPart>;
  readonly elsewhere: ReadonlyArray<ArchiveTextPart> | null;
} {
  const excerpt = (message.excerpt ?? "")
    .split("**")
    .map((text, index) => ({ text, isHit: index % 2 === 1 }))
    .filter((part) => part.text !== "");
  const hits = excerpt.filter((part) => part.isHit).map((part) => part.text);
  const plain = { text: message.text, isHit: false };
  if (hits.length === 0) return { text: [plain], elsewhere: null };
  const pattern = [...new Set(hits)]
    .sort((left, right) => right.length - left.length)
    .map((hit) => hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const found = message.text.split(new RegExp(`((?<![\\p{L}\\p{N}])(?:${pattern}))`, "giu"));
  if (found.length === 1) return { text: [plain], elsewhere: excerpt };
  return {
    text: found
      .map((text, index) => ({ text, isHit: index % 2 === 1 }))
      .filter((part) => part.text !== ""),
    elsewhere: null,
  };
}

/** `agent_start({prompt, title?})`; null without a prompt. Answers `{threadId}`. */
export function agentUiAgentStartInput(
  id: AgentAppId,
  args: Record<string, unknown>,
): AgentAppStartAgentInput | null {
  const prompt = text(args.prompt);
  if (prompt === "") return null;
  const title = text(args.title);
  return { id, prompt, ...(title ? { title: title.slice(0, 200) } : {}) };
}

/** The `agent_status` answer for an empty thread id, given without asking the server. */
export const AGENT_UI_IDLE_AGENT_STATUS = {
  status: "idle",
  title: "",
  text: "",
  updatedAt: null,
} as const;

/** The thread id of `agent_status({threadId})`, or null when empty. */
export function agentUiAgentStatusThreadId(args: Record<string, unknown>): string | null {
  return text(args.threadId) || null;
}

/** What `agent_status` returns: `{status, title, text, updatedAt}`. */
export function agentUiAgentStatusResult(result: AgentAppAgentStatusResult) {
  return {
    status: result.status,
    title: result.title,
    text: result.lastAssistantText ?? "",
    ...(result.error ? { error: result.error } : {}),
    updatedAt: result.updatedAt,
  };
}

const FENCE =
  /^((?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(?:`{3,}(?=[^`\r\n]*(?:[\r\n]|$))|~{3,}))[^\r\n]*/gm;

/** Markdown whose code blocks stay code: no charts, diagrams or Agent UI, which could load things. */
export const plainFenceMarkdown = (markdown: string) => markdown.replace(FENCE, "$1");
