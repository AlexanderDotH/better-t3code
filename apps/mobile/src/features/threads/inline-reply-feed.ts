import { repeatsMessageReplyQuote } from "@t3tools/client-runtime/messageReplies";
import type {
  MessageReplyReference,
  OrchestrationV2MessageReply,
  ThreadId,
} from "@t3tools/contracts";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ThreadFeedRow } from "./pending-thread-feed";
import type { ThreadMessageJump } from "./threadMessageJump";

const inlineEntries = new WeakMap<ThreadFeedEntry, ThreadFeedEntry>();

export function withInlineReplyEntryId(entry: ThreadFeedEntry): ThreadFeedEntry {
  if (entry.type !== "message") return entry;
  const existing = inlineEntries.get(entry);
  if (existing) return existing;
  const scoped = {
    ...entry,
    id: `inline-reply:${JSON.stringify([entry.message.sourceThreadId, entry.message.id])}`,
  };
  inlineEntries.set(entry, scoped);
  return scoped;
}

const unquotedEntries = new WeakMap<ThreadFeedEntry, ThreadFeedEntry>();

function withoutReplyQuote(entry: Extract<ThreadFeedEntry, { type: "message" }>): ThreadFeedEntry {
  const existing = unquotedEntries.get(entry);
  if (existing) return existing;
  const { replyTo: _quote, ...message } = entry.message;
  const unquoted = { ...entry, message };
  unquotedEntries.set(entry, unquoted);
  return unquoted;
}

export function findMessageJumpEntry(
  parent: ReadonlyArray<ThreadFeedEntry>,
  replies: ReadonlyArray<ThreadFeedEntry> | undefined,
  target: ThreadMessageJump,
  currentThreadId: ThreadId,
) {
  const matchesMessage = (entry: ThreadFeedEntry) =>
    entry.type === "message" && entry.message.id === target.messageId;
  const matchesOwner = (entry: ThreadFeedEntry) =>
    entry.type === "message" &&
    matchesMessage(entry) &&
    (target.sourceThreadId === undefined || entry.message.sourceThreadId === target.sourceThreadId);
  return (
    parent.find(matchesOwner) ??
    replies?.find(matchesOwner) ??
    (target.sourceThreadId === currentThreadId
      ? parent.find(
          (entry) =>
            entry.type === "message" &&
            entry.message.visibility === "inherited" &&
            matchesMessage(entry),
        )
      : undefined)
  );
}

export function mergeReplyFeed(
  parent: ReadonlyArray<ThreadFeedEntry>,
  replies: ReadonlyArray<ThreadFeedEntry> | undefined,
): ReadonlyArray<ThreadFeedEntry>;
export function mergeReplyFeed(
  parent: ReadonlyArray<ThreadFeedRow>,
  replies: ReadonlyArray<ThreadFeedEntry> | undefined,
): ReadonlyArray<ThreadFeedRow>;
export function mergeReplyFeed(
  parent: ReadonlyArray<ThreadFeedRow>,
  replies: ReadonlyArray<ThreadFeedEntry> | undefined,
): ReadonlyArray<ThreadFeedRow> {
  if (!replies?.length) return parent;
  const merged: ThreadFeedRow[] = [];
  let replyIndex = 0;
  let above: ThreadFeedRow | undefined;
  const append = (entry: ThreadFeedRow, shown = entry) => {
    merged.push(shown);
    above = entry;
  };
  const appendReply = (entry: ThreadFeedEntry) =>
    append(
      entry,
      entry.type === "message" &&
        above?.type === "message" &&
        repeatsMessageReplyQuote(above.message, entry.message)
        ? withoutReplyQuote(entry)
        : entry,
    );
  for (const entry of parent) {
    while (
      replyIndex < replies.length &&
      (entry.type === "thinking" || replies[replyIndex]!.createdAt < entry.createdAt)
    ) {
      appendReply(replies[replyIndex++]!);
    }
    append(entry);
  }
  for (const reply of replies.slice(replyIndex)) appendReply(reply);
  return merged;
}

export function replySourceThreadId(
  reference: MessageReplyReference,
  messageThreadId: ThreadId,
  topics: ReadonlyArray<{
    readonly id: ThreadId;
    readonly messageReply?: OrchestrationV2MessageReply | undefined;
  }>,
  ownerReply?: OrchestrationV2MessageReply,
): ThreadId {
  const owner = ownerReply ?? topics.find((thread) => thread.id === messageThreadId)?.messageReply;
  if (owner?.messageId === reference.messageId) return owner.sourceThreadId;
  if (reference.replyTopicId === undefined) return messageThreadId;
  return (
    topics.find((thread) => thread.messageReply?.replyTopicId === reference.replyTopicId)?.id ??
    messageThreadId
  );
}
