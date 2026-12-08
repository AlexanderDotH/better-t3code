import type { OrchestrationV2MessageReply, ThreadId } from "@t3tools/contracts";
import { getMessageReplyPreview } from "./messageReplies.ts";

export interface ThreadNotificationTarget {
  /** The chat the alert opens, and stays quiet for while that chat is on screen. */
  readonly threadId: ThreadId;
  readonly body: string;
}

/**
 * A reply topic is listed under its chat, so its alerts open that chat and name the question.
 * Null when the chat is gone. Approvals and questions already reach the chat as subagent requests.
 */
export function replyTopicNotificationTarget(
  topic: { readonly title: string; readonly messageReply: OrchestrationV2MessageReply },
  source: { readonly title: string; readonly archivedAt: unknown } | undefined,
): ThreadNotificationTarget | null {
  if (source === undefined || source.archivedAt !== null) return null;
  return {
    threadId: topic.messageReply.sourceThreadId,
    body: `${getMessageReplyPreview({ text: topic.title })} · ${source.title}`,
  };
}

export type ThreadNotificationKind = "input" | "completion";

export interface ThreadNotificationObservation {
  /** Run and status key while the thread needs attention, otherwise null. */
  readonly attention: string | null;
  /** The thread is idle and its latest run completed. */
  readonly settled: boolean;
  /** When the latest run completed, if it did. */
  readonly completedAt: number | null;
}

export function createThreadNotificationGate<Key>(
  notify: (key: Key, kind: ThreadNotificationKind) => void,
) {
  // The newest completion already notified, or deliberately skipped.
  const handled = new Map<Key, number>();
  const skip = (key: Key, at: number | null) => {
    if (at !== null && at > (handled.get(key) ?? -Infinity)) handled.set(key, at);
  };
  return {
    observe(
      key: Key,
      prior: ThreadNotificationObservation | undefined,
      next: ThreadNotificationObservation,
      options: { readonly archived: boolean; readonly quiet: boolean },
    ): void {
      // The first sighting, archived threads, and stopped or silent runs never notify completion.
      if (!prior || options.archived || options.quiet) skip(key, next.completedAt);
      if (!prior || options.archived) return;
      if (next.attention && next.attention !== prior.attention) {
        notify(key, "input");
        return;
      }
      const at = next.completedAt;
      if (!next.settled || at === null || at <= (handled.get(key) ?? -Infinity)) return;
      handled.set(key, at);
      notify(key, "completion");
    },
    /** Forgets threads that left the snapshot. */
    retain(keys: ReadonlySet<Key>): void {
      for (const key of handled.keys()) if (!keys.has(key)) handled.delete(key);
    },
    clear(): void {
      handled.clear();
    },
  };
}
