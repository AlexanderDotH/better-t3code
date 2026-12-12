import {
  AGENT_APP_FILE_TEXT_DEFAULT_MAX_CHARS,
  AGENT_APP_RECORDS_MAX_LIMIT,
  AGENT_APP_TRANSFER_MAX_TIMEOUT_MS,
  type AgentAppAgentStatusResult,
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

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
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
