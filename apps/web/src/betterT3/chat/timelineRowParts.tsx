import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type MessageId, type ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  ChevronRightIcon,
  GitForkIcon,
  MessagesSquareIcon,
  RotateCcwIcon,
  SquareIcon,
} from "lucide-react";
import { type ReactNode, use, useState } from "react";

import type { ChatStatusTone } from "../../components/chat/ChatStatusSurface";
import {
  TimelineRowCtx,
  type TimelineRow,
  type TimelineRowSharedState,
} from "../../components/chat/timelineRowContext";
import { TimelineSystemDivider } from "../../components/chat/TimelineSystemDivider";
import { Button } from "../../components/ui/button";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";
import { cn, randomUUID } from "../../lib/utils";
import { workEntryDisplayIndicatesToolFailure } from "../../session-logic";
import { useEnvironment } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { TimelineReplyTopicSummary } from "./timelineReplies";

export function betterT3RowSpacing(row: TimelineRow): string {
  if (row.kind === "message" && row.message.role === "user") return "pb-7 sm:pb-8";
  if (row.kind === "message" && row.message.role === "assistant") {
    return "pb-4";
  }
  if (row.kind === "assistant-meta" || row.kind === "proposed-plan") return "pb-6";
  return row.kind === "work" && row.isExpandedToolGroup ? "pb-1" : "pb-2.5";
}

export function classicRowSpacing(row: TimelineRow): string {
  if (row.kind === "work-live" && row.expanded) return "pb-0";
  return (row.kind === "message" && row.message.role === "assistant" && !row.showAssistantMeta) ||
    row.kind === "work" ||
    row.kind === "work-toggle" ||
    row.kind === "activity-group"
    ? "pb-2"
    : "pb-4";
}

/** The group's most important status: failed, then warning, then running, then done. */
export function workGroupTone(row: TimelineRow): ChatStatusTone | undefined {
  if (row.kind !== "work-live" && row.kind !== "work-toggle") return undefined;
  const entries = row.kind === "work-live" ? row.groupedEntries : (row.detailEntries ?? []);
  if (
    row.kind === "work-toggle" ? row.hasFailure : entries.some(workEntryDisplayIndicatesToolFailure)
  ) {
    return "error";
  }
  if (entries.some((entry) => entry.sourceActivityKind === "runtime.warning")) return "warning";
  return row.kind === "work-live" && row.active ? "info" : "success";
}

export function worktreeSetupTone(
  row: Extract<TimelineRow, { kind: "worktree-setup" }>,
): ChatStatusTone {
  const { phase } = row.snapshot;
  return phase === "failed"
    ? "error"
    : phase === "cancelled"
      ? "warning"
      : phase === "done"
        ? "success"
        : "info";
}

export function ForkStartDivider() {
  const translate = useInterfaceTranslator().message;
  return (
    <div data-fork-start-divider="true">
      <TimelineSystemDivider label={translate("chat.timeline.forkStartsHere")} icon={GitForkIcon} />
    </div>
  );
}

export function ReplyTopicChip({
  topic,
  align,
  onOpen,
}: {
  topic: TimelineReplyTopicSummary;
  align: "start" | "end";
  onOpen: (threadId: ThreadId) => void;
}) {
  const ctx = use(TimelineRowCtx);
  const translate = useInterfaceTranslator().message;
  const environmentId = ctx.activeThreadEnvironmentId;
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const retryTurn = useAtomCommand(threadEnvironment.retryTurn, { reportFailure: false });
  const retryPermitted = useAtomValue(threadEnvironment.retryTurn.permissionAtom(environmentId));
  const retrySupported =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.threadRetry === true;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (command: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await command();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : translate("chat.reply.actionFailed"));
    }
    setBusy(false);
  };
  const { status, retry } = topic;
  const title = topic.title ?? translate("chat.reply.topic");
  const label = status === null ? title : `${title} · ${translate(`chat.reply.status.${status}`)}`;
  const active = status === "pending" || status === "running" || status === "waiting";
  const alert = error ?? topic.statusMessage;
  return (
    <div
      className={cn(
        "flex flex-col gap-1 pt-1",
        align === "end" ? "items-end pe-1" : "items-start ps-1",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="ghost-muted"
          data-reply-topic-thread-id={topic.threadId}
          aria-label={`${label}. ${translate("chat.reply.openSideChat")}`}
          onClick={() => onOpen(topic.threadId)}
        >
          <MessagesSquareIcon />
          <span className="max-w-[min(22rem,65vw)] truncate">{label}</span>
          <ChevronRightIcon />
        </Button>
        {active ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!ctx.canOperateThread || busy}
            onClick={() =>
              void run(() => interruptTurn({ environmentId, input: { threadId: topic.threadId } }))
            }
          >
            <SquareIcon />
            {translate("chat.reply.stop")}
          </Button>
        ) : null}
        {retry !== null && retrySupported ? (
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!retryPermitted || busy}
            onClick={() =>
              void run(() =>
                retryTurn({
                  environmentId,
                  input: {
                    type: "message.retry",
                    commandId: CommandId.make(randomUUID()),
                    threadId: topic.threadId,
                    messageId: retry.messageId,
                    runId: retry.runId,
                  },
                }),
              )
            }
          >
            <RotateCcwIcon />
            {translate("chat.reply.retry")}
          </Button>
        ) : null}
      </div>
      {alert ? (
        <p role="alert" className="text-xs text-destructive">
          {alert}
        </p>
      ) : null}
    </div>
  );
}

export function groupReplyTopics(topics: ReadonlyArray<TimelineReplyTopicSummary>) {
  const grouped = new Map<MessageId, TimelineReplyTopicSummary[]>();
  for (const topic of topics) {
    const siblings = grouped.get(topic.messageId);
    if (siblings) siblings.push(topic);
    else grouped.set(topic.messageId, [topic]);
  }
  return grouped;
}

export function TimelineMessageOwner({
  state,
  replyThreadId,
  children,
}: {
  state: TimelineRowSharedState;
  replyThreadId: ThreadId | undefined;
  children: ReactNode;
}) {
  const rowState =
    replyThreadId === undefined
      ? state
      : ({
          ...state,
          threadRef: scopeThreadRef(state.activeThreadEnvironmentId, replyThreadId),
          inlineReply: true,
          retryAction: null,
          onEditMessage: undefined,
          editingMessage: null,
          onForkBoundary: undefined,
          onForkFromRun: undefined,
          onOpenTurnDiff: undefined,
          responseMetrics: null,
        } satisfies TimelineRowSharedState);
  return <TimelineRowCtx value={rowState}>{children}</TimelineRowCtx>;
}
