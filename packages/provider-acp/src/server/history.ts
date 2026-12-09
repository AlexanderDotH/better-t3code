import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/compat";

import {
  ProviderHistorySyncError,
  type ProviderHistoryAttachment,
  type ProviderHistoryListInput,
  type ProviderHistorySyncAdapter,
  type ProviderHistorySyncSource,
  type ProviderHistoryThreadSummary,
  type ProviderHistoryTranscriptItem,
} from "@t3tools/provider-core/server/ProviderHistorySync";
import {
  makeFallbackNativeItemId,
  normalizeVisibleProviderHistoryTranscript,
  type ProviderHistoryTranscriptCandidate,
} from "@t3tools/provider-core/server/historyTranscript";

const UNKNOWN_UPDATED_AT = "1970-01-01T00:00:00.000Z";

class AcpHistoryGatewayError extends Schema.TaggedError<AcpHistoryGatewayError>()(
  "AcpHistoryGatewayError",
  { detail: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}
const isAcpHistoryGatewayError = Schema.is(AcpHistoryGatewayError);

export interface AcpHistoryNativeListResult {
  readonly initializeResult: EffectAcpSchema.InitializeResponse;
  readonly response: EffectAcpSchema.ListSessionsResponse;
}

export interface AcpHistoryNativeReadResult {
  readonly initializeResult: EffectAcpSchema.InitializeResponse;
  readonly notifications: ReadonlyArray<EffectAcpSchema.SessionNotification>;
}

export interface AcpHistoryGateway {
  readonly list: (input: {
    readonly cursor?: string | undefined;
    readonly cwd?: string | undefined;
  }) => Effect.Effect<AcpHistoryNativeListResult, AcpHistoryGatewayError>;
  readonly read: (input: {
    readonly sessionId: string;
    readonly cwd: string;
  }) => Effect.Effect<AcpHistoryNativeReadResult, AcpHistoryGatewayError>;
}

export function acpHistoryCapabilityIssue(
  initializeResult: EffectAcpSchema.InitializeResponse,
): string | undefined {
  if (initializeResult.agentCapabilities?.sessionCapabilities?.list == null) {
    return "ACP agent does not advertise session/list capability.";
  }
  if (initializeResult.agentCapabilities?.loadSession !== true) {
    return "ACP agent does not advertise session/load capability.";
  }
  return undefined;
}

function issueAsError(
  initializeResult: EffectAcpSchema.InitializeResponse,
): AcpHistoryGatewayError | undefined {
  const issue = acpHistoryCapabilityIssue(initializeResult);
  return issue === undefined ? undefined : new AcpHistoryGatewayError({ detail: issue });
}

function detailFromCause(cause: unknown): string {
  if (isAcpHistoryGatewayError(cause)) return cause.detail;
  if (cause instanceof Error && cause.message.trim()) return cause.message.trim();
  return String(cause);
}

function historyError(input: {
  readonly sourceId: string;
  readonly operation: string;
  readonly sessionId?: string | undefined;
  readonly cause: AcpHistoryGatewayError;
}): ProviderHistorySyncError {
  return new ProviderHistorySyncError({
    sourceId: input.sourceId,
    operation: input.operation,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    detail: detailFromCause(input.cause),
    cause: input.cause,
  });
}

function normalizedUpdatedAt(value: string | null | undefined): string {
  if (!value?.trim()) return UNKNOWN_UPDATED_AT;
  return DateTime.make(value).pipe(
    Option.match({ onNone: () => UNKNOWN_UPDATED_AT, onSome: DateTime.formatIso }),
  );
}

function matchesQuery(session: EffectAcpSchema.SessionInfo, query: string | undefined): boolean {
  const normalized = query?.trim().toLocaleLowerCase();
  if (!normalized) return true;
  return `${session.title ?? ""}\n${session.cwd}`.toLocaleLowerCase().includes(normalized);
}

function acpSessionIsChild(session: EffectAcpSchema.SessionInfo): boolean {
  const meta = session._meta;
  if (!P.isObject(meta)) return false;
  if (meta.isChild === true) return true;
  return [meta.parentSessionId, meta.parentId, meta.parent_id].some(
    (parentId) => P.isString(parentId) && parentId.trim().length > 0,
  );
}

function summaryFromSession(session: EffectAcpSchema.SessionInfo): ProviderHistoryThreadSummary {
  return {
    sessionId: session.sessionId,
    title: session.title?.trim() || null,
    preview: null,
    cwd: session.cwd.trim() || null,
    model: null,
    updatedAt: normalizedUpdatedAt(session.updatedAt),
    archived: false,
    isChild: false,
    activity: "unknown",
  };
}

interface AcpPageCursor {
  readonly nativeCursor?: string;
  readonly offset: number;
}

const AcpPageCursorSchema = Schema.Struct({
  nativeCursor: Schema.optionalKey(Schema.String),
  offset: Schema.Number.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
});
const decodeAcpPageCursor = Schema.decodeUnknownExit(Schema.fromJsonString(AcpPageCursorSchema));
const encodeAcpPageCursor = Schema.encodeSync(Schema.fromJsonString(AcpPageCursorSchema));

function decodePageCursor(cursor: string | undefined): AcpPageCursor {
  if (cursor === undefined) return { offset: 0 };
  const decoded = decodeAcpPageCursor(cursor);
  if (Exit.isFailure(decoded)) return { nativeCursor: cursor, offset: 0 };
  return {
    offset: decoded.value.offset,
    ...(decoded.value.nativeCursor === undefined
      ? {}
      : { nativeCursor: decoded.value.nativeCursor }),
  };
}

function encodePageCursor(cursor: AcpPageCursor): string {
  return encodeAcpPageCursor(cursor);
}

function nextPageCursor(input: {
  readonly cursor: AcpPageCursor;
  readonly filteredLength: number;
  readonly returnedLength: number;
  readonly nativeNextCursor: string | null | undefined;
}): string | undefined {
  const nextOffset = input.cursor.offset + input.returnedLength;
  if (nextOffset < input.filteredLength) {
    return encodePageCursor({
      ...(input.cursor.nativeCursor === undefined
        ? {}
        : { nativeCursor: input.cursor.nativeCursor }),
      offset: nextOffset,
    });
  }
  const nativeNextCursor = input.nativeNextCursor?.trim();
  return nativeNextCursor
    ? encodePageCursor({ nativeCursor: nativeNextCursor, offset: 0 })
    : undefined;
}

function markdownForPlan(entries: ReadonlyArray<EffectAcpSchema.PlanEntry>): string {
  return entries
    .map((entry) => {
      const completed = entry.status === "completed";
      const suffix = entry.status === "in_progress" ? " _(in progress)_" : "";
      return `- [${completed ? "x" : " "}] ${entry.content.trim()}${suffix}`;
    })
    .join("\n");
}

function stableTextHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

interface AcpMessageAccumulator {
  readonly nativeMessageId: string;
  readonly role: "user" | "assistant";
  readonly text: Array<string>;
  readonly attachments: Array<ProviderHistoryAttachment>;
}

function mediaAttachment(input: {
  readonly messageId: string;
  readonly content: Extract<EffectAcpSchema.ContentBlock, { readonly type: "image" | "audio" }>;
  readonly ordinal: number;
}): ProviderHistoryAttachment {
  return {
    type: input.content.type,
    nativeAttachmentId: `${input.messageId}:attachment:${input.ordinal}`,
    name: `${input.content.type}-${input.ordinal}`,
    mimeType: input.content.mimeType,
    content: {
      type: "data-url",
      dataUrl: `data:${input.content.mimeType};base64,${input.content.data}`,
    },
  };
}

export function collectAcpHistoryTranscriptItems(
  sessionId: string,
  notifications: ReadonlyArray<EffectAcpSchema.SessionNotification>,
): ReadonlyArray<ProviderHistoryTranscriptItem> {
  const messages: AcpMessageAccumulator[] = [];
  const messageIndexes = new Map<string, number>();
  let fallbackOrdinal = 0;
  let activeFallback:
    | { readonly role: "user" | "assistant"; readonly nativeMessageId: string }
    | undefined;
  let lastPlanMarkdown = "";

  for (const notification of notifications) {
    if (notification.sessionId !== sessionId) continue;
    const update = notification.update;
    if (update.sessionUpdate === "plan") {
      lastPlanMarkdown = markdownForPlan(update.entries);
      activeFallback = undefined;
      continue;
    }
    if (
      update.sessionUpdate !== "user_message_chunk" &&
      update.sessionUpdate !== "agent_message_chunk"
    ) {
      continue;
    }
    const role = update.sessionUpdate === "user_message_chunk" ? "user" : "assistant";
    const explicitMessageId = update.messageId?.trim();
    const nativeMessageId =
      explicitMessageId ||
      (activeFallback?.role === role
        ? activeFallback.nativeMessageId
        : makeFallbackNativeItemId(sessionId, "message", fallbackOrdinal++));
    if (!explicitMessageId) activeFallback = { role, nativeMessageId };
    if (explicitMessageId) activeFallback = undefined;
    const identity = `${role}:${nativeMessageId}`;
    let messageIndex = messageIndexes.get(identity);
    if (messageIndex === undefined) {
      messageIndex = messages.length;
      messageIndexes.set(identity, messageIndex);
      messages.push({ nativeMessageId, role, text: [], attachments: [] });
    }
    const message = messages[messageIndex];
    if (message === undefined) continue;
    if (update.content.type === "text") {
      message.text.push(update.content.text);
      continue;
    }
    if (update.content.type === "image" || update.content.type === "audio") {
      message.attachments.push(
        mediaAttachment({
          messageId: nativeMessageId,
          content: update.content,
          ordinal: message.attachments.length,
        }),
      );
    }
  }

  const candidates: ProviderHistoryTranscriptCandidate[] = messages.map((message) => ({
    kind: "message" as const,
    nativeMessageId: message.nativeMessageId,
    role: message.role,
    text: message.text.join(""),
    attachments: message.attachments,
  }));
  if (lastPlanMarkdown.trim()) {
    candidates.push({
      kind: "plan",
      nativePlanId: `${sessionId}:plan:${stableTextHash(lastPlanMarkdown)}`,
      markdown: lastPlanMarkdown,
    });
  }
  return normalizeVisibleProviderHistoryTranscript(candidates);
}

export function makeAcpHistorySyncAdapter(input: {
  readonly source: ProviderHistorySyncSource;
  readonly gateway: AcpHistoryGateway;
  readonly defaultCwd: string;
}): ProviderHistorySyncAdapter {
  const knownSessions = new Map<string, { readonly cwd: string; readonly updatedAt: string }>();

  return {
    list: Effect.fn("AcpHistorySync.list")(function* (listInput: ProviderHistoryListInput) {
      const cursor = decodePageCursor(listInput.cursor);
      const native = yield* input.gateway
        .list({
          ...(cursor.nativeCursor === undefined ? {} : { cursor: cursor.nativeCursor }),
          ...(listInput.cwd === undefined ? {} : { cwd: listInput.cwd }),
        })
        .pipe(
          Effect.mapError((cause) =>
            historyError({ sourceId: input.source.sourceId, operation: "list", cause }),
          ),
        );
      const capabilityIssue = issueAsError(native.initializeResult);
      if (capabilityIssue !== undefined) {
        return yield* historyError({
          sourceId: input.source.sourceId,
          operation: "list",
          cause: capabilityIssue,
        });
      }
      const filtered = native.response.sessions
        .filter((session) => !acpSessionIsChild(session))
        .filter((session) => matchesQuery(session, listInput.query));
      const selected = filtered.slice(cursor.offset, cursor.offset + listInput.limit);
      for (const session of selected) {
        knownSessions.set(session.sessionId, {
          cwd: session.cwd,
          updatedAt: normalizedUpdatedAt(session.updatedAt),
        });
      }
      const items = selected.map(summaryFromSession);
      const latestUpdatedAt = items.reduce<string | undefined>(
        (latest, item) =>
          latest === undefined || item.updatedAt > latest ? item.updatedAt : latest,
        undefined,
      );
      const nextCursor = nextPageCursor({
        cursor,
        filteredLength: filtered.length,
        returnedLength: selected.length,
        nativeNextCursor: native.response.nextCursor,
      });
      return {
        items,
        ...(nextCursor === undefined ? {} : { nextCursor }),
        ...(latestUpdatedAt === undefined ? {} : { latestUpdatedAt }),
      };
    }),
    read: Effect.fn("AcpHistorySync.read")(function* ({ sessionId }) {
      const knownSession = knownSessions.get(sessionId);
      const cwd = knownSession?.cwd ?? input.defaultCwd;
      const native = yield* input.gateway.read({ sessionId, cwd }).pipe(
        Effect.mapError((cause) =>
          historyError({
            sourceId: input.source.sourceId,
            operation: "read",
            sessionId,
            cause,
          }),
        ),
      );
      const capabilityIssue = issueAsError(native.initializeResult);
      if (capabilityIssue !== undefined) {
        return yield* historyError({
          sourceId: input.source.sourceId,
          operation: "read",
          sessionId,
          cause: capabilityIssue,
        });
      }
      return {
        sessionId,
        items: collectAcpHistoryTranscriptItems(sessionId, native.notifications),
        cwd,
        updatedAt: knownSession?.updatedAt ?? UNKNOWN_UPDATED_AT,
      };
    }),
    resumeCursor: ({ sessionId }) => Effect.succeed({ resumeCursor: { sessionId } }),
  };
}
