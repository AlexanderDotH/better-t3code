import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { mergeInlineReplyItems } from "@t3tools/client-runtime/state/threads";
import {
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type {
  EnvironmentId,
  MessageReplyReference,
  ScopedThreadRef,
  ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useMemo, useState } from "react";

import {
  findMessageJumpEntry,
  replySourceThreadId,
  withInlineReplyEntryId,
} from "../../features/threads/inline-reply-feed";
import type { ThreadFeedHistoryControls } from "../../features/threads/ThreadFeed";
import {
  requestThreadMessageJump,
  type ThreadMessageJump,
} from "../../features/threads/threadMessageJump";
import { mobileReplyPresentation } from "../../lib/message-replies";
import { scopedThreadKey } from "../../lib/scopedEntities";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, inlineReplyTimeline, threadFamilies } from "../../state/threads";

/** Inline replies of a thread: their feed rows, paging merged with the thread's history, and jumps to a reply's source. */
export function useBetterT3ThreadReplies(props: {
  readonly environmentId: EnvironmentId;
  readonly selectedThread: EnvironmentThreadShell;
  readonly detailRef: ScopedThreadRef | null;
  readonly serverConfig: ServerConfig | null;
  readonly historyControls: ThreadFeedHistoryControls | undefined;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly preferences: AsyncResult.AsyncResult<Preferences, unknown>;
  readonly openLinkedThread: (target: {
    readonly environmentId: string;
    readonly threadId: string;
  }) => void;
}) {
  const devicePreferences = AsyncResult.isSuccess(props.preferences)
    ? props.preferences.value
    : undefined;
  const capabilities = props.serverConfig?.environment.capabilities;
  const currentReply = props.selectedThread.messageReply;
  const inlineReplyRef =
    currentReply === undefined &&
    mobileReplyPresentation(capabilities, devicePreferences?.replyPresentation) === "inline"
      ? props.detailRef
      : null;
  const inlineReplies = useAtomValue(inlineReplyTimeline.stateAtom(inlineReplyRef));
  const loadEarlierReplies = useAtomSet(inlineReplyTimeline.loadEarlierAtom(inlineReplyRef));
  const [inlineReplyFeedCache] = useState(createThreadFeedCache);
  const inlineReplyFeed = useMemo(
    () =>
      inlineReplies.rows.length > 0
        ? buildThreadFeed(mergeInlineReplyItems([], inlineReplies.rows), {
            cache: inlineReplyFeedCache,
          }).map(withInlineReplyEntryId)
        : undefined,
    [inlineReplies.rows, inlineReplyFeedCache],
  );
  const parentHistory = props.historyControls;
  const feedHistoryControls: ThreadFeedHistoryControls | undefined =
    inlineReplies.hasMore || inlineReplies.error !== null
      ? {
          hasMoreHistory: parentHistory?.hasMoreHistory === true || inlineReplies.hasMore,
          loading: parentHistory?.loading === true || inlineReplies.loading,
          error: parentHistory?.error ?? inlineReplies.error,
          gaps: parentHistory?.gaps ?? [],
          onLoadGap: (id) => parentHistory?.onLoadGap(id) ?? Promise.resolve(),
          hasDeferredTurnWork: parentHistory?.hasDeferredTurnWork ?? false,
          onLoadEarlier: () => {
            if (parentHistory?.hasMoreHistory) parentHistory.onLoadEarlier();
            if (inlineReplies.hasMore) loadEarlierReplies();
          },
          onLoadThrough: (entryId) => parentHistory?.onLoadThrough(entryId),
        }
      : parentHistory;
  const replySourceId = currentReply?.sourceThreadId ?? props.selectedThread.id;
  const replyEnvironmentId = props.detailRef?.environmentId ?? null;
  const supportsReplyFamilies =
    props.serverConfig?.shellThreadFamilies === true && capabilities?.messageReplies === true;
  useFocusEffect(
    useCallback(() => {
      if (!supportsReplyFamilies || replyEnvironmentId === null) return;
      return threadFamilies.mountReplyTopics(appAtomRegistry, {
        environmentId: replyEnvironmentId,
        threadId: replySourceId,
      });
    }, [supportsReplyFamilies, replyEnvironmentId, replySourceId]),
  );
  const replyTopics = useAtomValue(
    environmentThreadShells.replyTopicsAtom(
      replyEnvironmentId === null
        ? null
        : { environmentId: replyEnvironmentId, threadId: replySourceId },
    ),
  );
  const openReplySource = (reference: MessageReplyReference, messageThreadId?: ThreadId) => {
    const selectedThreadId = props.selectedThread.id;
    const ownerThreadId = messageThreadId ?? selectedThreadId;
    const ownerReply = ownerThreadId === selectedThreadId ? currentReply : undefined;
    const inlineOwner = inlineReplies.rows.some((row) => row.threadId === ownerThreadId);
    const sourceTopicOwner = inlineReplies.rows.find(
      (row) => row.replyTopicId === reference.replyTopicId,
    )?.threadId;
    const sourceThreadId =
      inlineOwner && reference.replyTopicId === undefined
        ? replySourceId
        : (sourceTopicOwner ??
          replySourceThreadId(reference, ownerThreadId, replyTopics, ownerReply));
    const target = { messageId: reference.messageId, sourceThreadId };
    const visibleEntry = findMessageJumpEntry(
      props.feed,
      inlineReplyFeed,
      target,
      selectedThreadId,
    );
    const threadId = visibleEntry ? selectedThreadId : sourceThreadId;
    requestThreadMessageJump(
      scopedThreadKey(props.environmentId, threadId),
      reference.messageId,
      sourceThreadId,
    );
    if (threadId !== selectedThreadId)
      props.openLinkedThread({ environmentId: props.environmentId, threadId });
  };
  const findJumpEntry = (jumpTarget: ThreadMessageJump | null) =>
    jumpTarget === null
      ? undefined
      : findMessageJumpEntry(props.feed, inlineReplyFeed, jumpTarget, props.selectedThread.id);
  return { inlineReplyFeed, feedHistoryControls, currentReply, openReplySource, findJumpEntry };
}
