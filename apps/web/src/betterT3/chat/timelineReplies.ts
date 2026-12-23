import { repeatsMessageReplyQuote } from "@t3tools/client-runtime/messageReplies";
import type {
  MessageId,
  MessageReplyReference,
  RunId,
  SubagentId,
  ThreadId,
} from "@t3tools/contracts";

import type { MessagesTimelineRow } from "../../components/chat/MessagesTimeline.logic";
import type { TimelineEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";

export const BETTER_THINKING_ROW_ID = "thinking-indicator-row";

// Replies are inserted after the parent's folds are built. Mark the next visible work after
// each reply before grouping, using the same timestamp tie-break as insertInlineReplyMessageRows.
export function inlineReplyToolBreaks(
  entries: ReadonlyArray<TimelineEntry>,
  replyTimes: ReadonlySet<string> | undefined,
) {
  if (!replyTimes?.size) return undefined;
  const times = [...replyTimes];
  const breaks = new Set<string>();
  let index = 0;
  for (const entry of entries) {
    if (entry.kind !== "work" || times[index]! >= entry.createdAt) continue;
    breaks.add(entry.entry.id);
    while (index < times.length && times[index]! < entry.createdAt) index++;
    if (index === times.length) break;
  }
  return breaks;
}

export function insertInlineReplyMessageRows(
  parentRows: MessagesTimelineRow[],
  inlineReplyEntries: ReadonlyArray<TimelineEntry>,
): MessagesTimelineRow[] {
  if (inlineReplyEntries.length === 0) return parentRows;
  const replyRows = inlineReplyEntries.flatMap((entry) => {
    if (entry.kind !== "message" || !entry.projectedItem) return [];
    const threadId = entry.projectedItem.sourceThreadId;
    const assistant = entry.message.role === "assistant";
    const settled = !entry.message.streaming;
    return [
      {
        kind: "message",
        id: `reply:${threadId}:${entry.id}`,
        createdAt: entry.createdAt,
        message: entry.message,
        projectedItem: entry.projectedItem,
        inlineReplyThreadId: threadId,
        showAssistantMeta: assistant && settled,
        showAssistantTimestamp: false,
        showAssistantCopyButton: assistant && settled,
        assistantCopyStreaming: !settled,
      } satisfies MessagesTimelineRow,
    ];
  });
  const merged: MessagesTimelineRow[] = [];
  const appendReply = (reply: (typeof replyRows)[number]) => {
    const above = merged.at(-1);
    merged.push(
      above?.kind === "message" && repeatsMessageReplyQuote(above.message, reply.message)
        ? { ...reply, repeatsReplyQuote: true }
        : reply,
    );
  };
  let replyIndex = 0;
  for (const row of parentRows) {
    const boundary = row.createdAt;
    const thinking = row.kind === "thinking" && row.id === BETTER_THINKING_ROW_ID;
    if (boundary !== null || thinking) {
      while (replyIndex < replyRows.length) {
        const reply = replyRows[replyIndex]!;
        if (!thinking && boundary !== null && reply.createdAt >= boundary) break;
        appendReply(reply);
        replyIndex += 1;
      }
    }
    merged.push(row);
  }
  for (const reply of replyRows.slice(replyIndex)) appendReply(reply);
  return merged;
}

export function timelineMessageMatchesReplySource(
  message: ChatMessage,
  source: Pick<MessageReplyReference, "messageId" | "replyTopicId">,
  threadReplyTopicId?: SubagentId,
): boolean {
  return (
    message.id === source.messageId &&
    (message.replyTopicId ?? threadReplyTopicId) === source.replyTopicId
  );
}

function timelineRowIsInherited(row: MessagesTimelineRow): boolean {
  switch (row.kind) {
    case "message":
    case "assistant-meta":
      return row.projectedItem?.visibility === "inherited";
    case "event":
      return row.projectedItem.visibility === "inherited";
    case "work":
    case "work-live":
      return row.groupedEntries.some((entry) => entry.projectedItem?.visibility === "inherited");
    case "work-toggle":
      return (
        row.detailEntries?.some((entry) => entry.projectedItem?.visibility === "inherited") ?? false
      );
    default:
      return false;
  }
}

/** A fork's history starts after the last row it inherited from its source thread. */
export function resolveForkDividerAfterRowId(
  rows: ReadonlyArray<MessagesTimelineRow>,
): string | null {
  return rows.findLast(timelineRowIsInherited)?.id ?? null;
}

export type TimelineReplyTopicStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "interrupted"
  | "failed";

export interface TimelineReplyTopicSummary {
  readonly messageId: MessageId;
  readonly threadId: ThreadId;
  readonly title?: string;
  readonly status: TimelineReplyTopicStatus | null;
  readonly statusMessage: string | null;
  /** The prompt of a side chat that ended without output; the server still validates it. */
  readonly retry: { readonly messageId: MessageId; readonly runId: RunId } | null;
}

interface TimelineReplyTopicThread {
  readonly id: ThreadId;
  readonly title?: string;
  readonly createdAt: string;
  readonly messageReply?: { readonly sourceThreadId: ThreadId; readonly messageId: MessageId };
  readonly latestRun: {
    readonly status: string;
    readonly runId?: RunId;
    readonly assistantMessageId?: MessageId | null;
  } | null;
  readonly hasPendingApprovals?: boolean;
  readonly hasPendingUserInput?: boolean;
  readonly source?: {
    readonly replyRetryMessageId?: MessageId | undefined;
    readonly latestVisibleMessage: { readonly id: MessageId; readonly role: string } | null;
    readonly lastError?: string | null | undefined;
  };
}

function replyTopicStatus(thread: TimelineReplyTopicThread): TimelineReplyTopicStatus | null {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return "waiting";
  switch (thread.latestRun?.status) {
    case "preparing":
    case "queued":
    case "starting":
      return "pending";
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "completed":
      return "completed";
    case "interrupted":
    case "cancelled":
      return "interrupted";
    case "failed":
      return "failed";
    default:
      return null;
  }
}

function replyTopicRetry(
  thread: TimelineReplyTopicThread,
  status: TimelineReplyTopicStatus | null,
): TimelineReplyTopicSummary["retry"] {
  const runId = thread.latestRun?.runId;
  const prompt = thread.source?.latestVisibleMessage;
  const messageId =
    thread.source?.replyRetryMessageId ?? (prompt?.role === "user" ? prompt.id : undefined);
  return (status === "failed" || status === "interrupted") &&
    runId !== undefined &&
    !thread.latestRun?.assistantMessageId &&
    messageId !== undefined
    ? { messageId, runId }
    : null;
}

export function deriveTimelineReplyTopics(
  threads: ReadonlyArray<TimelineReplyTopicThread>,
  sourceThreadId: ThreadId | undefined,
): ReadonlyArray<TimelineReplyTopicSummary> {
  if (sourceThreadId === undefined) return [];
  return threads
    .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt))
    .flatMap((thread) => {
      const reply = thread.messageReply;
      if (reply?.sourceThreadId !== sourceThreadId) return [];
      const status = replyTopicStatus(thread);
      return [
        {
          messageId: reply.messageId,
          threadId: thread.id,
          ...(thread.title === undefined ? {} : { title: thread.title }),
          status,
          statusMessage: status === "failed" ? (thread.source?.lastError ?? null) : null,
          retry: replyTopicRetry(thread, status),
        },
      ];
    })
    .toSorted((left, right) => left.messageId.localeCompare(right.messageId));
}
