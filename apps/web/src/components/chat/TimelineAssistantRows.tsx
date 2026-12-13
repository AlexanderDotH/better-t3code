import { checkpointFileTotals } from "@t3tools/client-runtime/state/thread-checkpoints";
import { useUiStateStore } from "~/uiStateStore";
import { useProject, useThreadShell } from "../../state/entities";
import { useFileContextMenuHandler } from "../../fileContextMenu";
import { ChangedFilesCard } from "./ChangedFilesTree";
import { shouldAutoExpandChangedFiles } from "./changedFilesPresentation";
import { memo } from "react";
import type { RunId } from "@t3tools/contracts";
import { isAudioAttachment, type TurnDiffSummary } from "../../types";
import { timelineMessageCanReply } from "./TimelineMessageActions";
import { MessageActionsOverlay } from "./TimelineMessageActions";
import { EditMessageButton } from "./TimelineMessageActions";
import { ReplyMessageButton } from "./TimelineMessageActions";
import { TimelineMessageQuote } from "./TimelineMessageQuote";
import { TimelineReasoningGroup } from "./TimelineReasoningGroup";
import { ChatSizeMotion } from "./ChatSizeMotion";
import { MessageAudioAttachments } from "./MessageAudioAttachments";
import { ForkMessageButton } from "./TimelineMessageActions";
import { ResponseMetricsDetails } from "./ResponseMetricsDetails";
import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId, type TurnItemId } from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming && ctx.inlineReply !== true ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const better = ctx.chatVisualMode === "better-t3";
  const editor =
    ctx.editingMessage?.messageId === row.message.id ? ctx.editingMessage.content : null;
  const isStreaming = Boolean(row.message.streaming);
  const audioAttachments = (row.message.attachments ?? []).filter(isAudioAttachment);
  const liveMetrics = Boolean(
    isStreaming && row.message.runId && ctx.responseMetrics?.has(row.message.runId),
  );
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const messageText =
    !isStreaming &&
    !audioAttachments.length &&
    !row.suppressEmptyResponse &&
    text.trim().length === 0
      ? gt`(empty response)`
      : text;

  if (
    ctx.chatVisualMode !== "better-t3" &&
    ctx.chatVisualMode !== "classic" &&
    editor === null &&
    !ctx.onReplyMessage &&
    !ctx.editAvailable &&
    !row.message.replyTo &&
    !row.reasoningGroup &&
    audioAttachments.length === 0
  )
    return (
      <>
        <div className="relative min-w-0 px-1 py-0.5">
          <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
          <div
            data-thread-find-text="true"
            ref={readAloudHighlightRoot(readAloudId)}
            onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
            onMouseLeave={() => clearReadAloudHover(readAloudId)}
            onClick={(event) => {
              const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
              if (reading)
                void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
            }}
          >
            <AssistantCitationSource
              messageId={row.message.id}
              {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
              itemKey={row.id}
              request={ctx.citationRequest}
              listRef={ctx.listRef}
            >
              <ChatMarkdown
                text={messageText}
                renderInsights
                previewMarkdownFences
                cwd={ctx.markdownCwd}
                agentDirectories={() =>
                  ctx.threadRef && row.projectedItem
                    ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                    : []
                }
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                streamingId={row.message.id}
                messageId={row.message.id}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onVisualizationAction={ctx.onVisualizationAction}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
              />
            </AssistantCitationSource>
          </div>
          {!row.showAssistantMeta && row.projectedItem?.item.status === "interrupted" ? (
            <div className="mt-1.5 flex">
              <AssistantStatusBadge status="interrupted" />
            </div>
          ) : null}
          {row.showAssistantMeta || liveMetrics ? (
            <AssistantMessageMeta
              className="mt-1.5"
              projectedItem={row.projectedItem}
              message={liveText === null ? row.message : { ...row.message, text }}
              showCopyButton={row.showAssistantCopyButton}
              copyStreaming={row.assistantCopyStreaming}
            />
          ) : null}
        </div>
      </>
    );
  const meta =
    row.showAssistantMeta || liveMetrics ? (
      <AssistantMessageMeta
        className={better ? "better-chat-meta" : "mt-1.5"}
        projectedItem={row.projectedItem}
        message={liveText === null ? row.message : { ...row.message, text }}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        revealOnHover={better || ctx.chatVisualMode === "classic"}
      />
    ) : row.showAssistantTimestamp ? (
      <AssistantMessageMeta
        className={better ? "better-chat-meta" : "mt-1.5"}
        message={row.message}
        showCopyButton={false}
        copyStreaming={row.assistantCopyStreaming}
        revealOnHover={better || ctx.chatVisualMode === "classic"}
      />
    ) : null;

  const bubble = (
    <div
      data-presentation-bubble={better ? "assistant" : undefined}
      data-bubble-tailless={row.followedByAssistantMessage || undefined}
      className={cn(
        "relative min-w-0 px-1 py-0.5",
        better && "better-chat-bubble isolate text-message-foreground",
      )}
    >
      {better ? (
        <div
          aria-hidden
          data-presentation-surface
          className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit]"
        />
      ) : null}
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {better && (!isStreaming || timelineMessageCanReply(ctx, row.message)) ? (
        <MessageActionsOverlay>
          <EditMessageButton
            message={row.message}
            editable={row.projectedItem?.visibility !== "inherited"}
          />
          <AssistantForkAction message={row.message} projectedItem={row.projectedItem} />
          <AssistantCopyButton
            message={row.message}
            showCopyButton={!isStreaming}
            streaming={isStreaming}
          />
          <ReplyMessageButton message={row.message} />
        </MessageActionsOverlay>
      ) : null}
      {row.message.replyTo && !row.repeatsReplyQuote ? (
        <TimelineMessageQuote replyTo={row.message.replyTo} />
      ) : null}
      {row.reasoningGroup ? (
        <div className="mb-3" data-message-reasoning>
          <TimelineReasoningGroup row={row.reasoningGroup} anchorKey={row.id} />
        </div>
      ) : null}
      <ChatSizeMotion enabled={!isStreaming}>
        {editor ?? (
          <div
            data-thread-find-text="true"
            ref={readAloudHighlightRoot(readAloudId)}
            onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
            onMouseLeave={() => clearReadAloudHover(readAloudId)}
            onClick={(event) => {
              const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
              if (reading)
                void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
            }}
          >
            <AssistantCitationSource
              messageId={row.message.id}
              {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
              itemKey={row.id}
              request={ctx.citationRequest}
              listRef={ctx.listRef}
            >
              <ChatMarkdown
                text={messageText}
                renderInsights
                previewMarkdownFences
                agentDirectories={() =>
                  ctx.threadRef && row.projectedItem
                    ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                    : []
                }
                className={better ? "text-message-foreground" : ""}
                cwd={ctx.markdownCwd}
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={isStreaming}
                streamId={`${ctx.routeThreadKey}:${row.id}`}
                messageId={row.message.id}
                animateInitialStreamChunk={
                  better ? ctx.canAnimateInitialText?.(row.id) === true : isStreaming
                }
                streamingMotionEnabled={ctx.streamingMotionEnabled !== false}
                streamingBlockMotionEnabled={!better}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onVisualizationAction={ctx.onVisualizationAction}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
              />
            </AssistantCitationSource>
          </div>
        )}
      </ChatSizeMotion>
      <MessageAudioAttachments
        environmentId={ctx.activeThreadEnvironmentId}
        attachments={audioAttachments}
        className="mt-2"
      />
      {(better || ctx.chatVisualMode === "classic") && ctx.onOpenTurnDiff ? (
        <AssistantChangedFilesSection
          turnSummary={row.assistantTurnDiffSummary}
          routeThreadKey={ctx.routeThreadKey}
          resolvedTheme={ctx.resolvedTheme}
          onOpenTurnDiff={ctx.onOpenTurnDiff}
        />
      ) : null}
      {better ? null : meta}
    </div>
  );

  return better ? (
    <div className="better-chat-message">
      {bubble}
      {meta}
    </div>
  ) : (
    bubble
  );
}

function AssistantForkAction({
  message,
  projectedItem,
}: {
  readonly message: ChatMessage;
  readonly projectedItem: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
}) {
  const ctx = use(TimelineRowCtx);
  if (ctx.onForkBoundary)
    return <ForkMessageButton message={message} projectedItem={projectedItem} />;
  return projectedItem?.item.type === "assistant_message" ? (
    <AssistantForkButton projectedItem={projectedItem} />
  ) : null;
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
  revealOnHover = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
  revealOnHover?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const live = message.runId
    ? ctx.responseMetrics?.get(message.runId)?.liveStartedAt !== undefined
    : false;

  return (
    <div
      data-message-details=""
      data-response-metrics-live={live || undefined}
      data-message-hover-details={revealOnHover || undefined}
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums transition-opacity duration-200",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      {/* Better T3 shows these in the bubble's overlay instead. */}
      {ctx.chatVisualMode !== "better-t3" && !message.streaming ? (
        <div className="flex shrink-0 items-center gap-0.5 empty:hidden">
          <AssistantForkAction message={message} projectedItem={projectedItem} />
          <AssistantCopyButton
            message={message}
            showCopyButton={showCopyButton}
            streaming={copyStreaming}
          />
          <EditMessageButton
            message={message}
            editable={projectedItem?.visibility !== "inherited"}
          />
        </div>
      ) : null}
      {ctx.chatVisualMode !== "better-t3" && !message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {!copyStreaming && message.text?.trim() && (
        <ReadAloudButton id={`${ctx.routeThreadKey}:${message.id}`} text={message.text} />
      )}
      {!message.streaming && (
        <SharedTooltipTrigger
          render={<p className="text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
      {message.runId && ctx.responseMetrics ? (
        <ResponseMetricsDetails
          snapshot={ctx.responseMetrics.get(message.runId) ?? null}
          message={message}
        />
      ) : null}
    </div>
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={reply}
          aria-label={gt`Reply to this response`}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" size="icon-xs" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const forkFromPlan = gt`Fork from this plan`;
  const deepPlanReview = ctx.deepPlanReview;
  const reviewedPlan =
    deepPlanReview &&
    row.proposedPlan.deepPlan?.runId === deepPlanReview.reference.runId &&
    row.proposedPlan.deepPlan.planVersion === deepPlanReview.reference.planVersion;

  return (
    <div className="min-w-0 px-1 py-0.5">
      {reviewedPlan ? (
        deepPlanReview.content
      ) : (
        <ProposedPlanCard
          actions={
            ctx.onForkBoundary ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={forkFromPlan}
                    disabled={ctx.forkAvailable === false || ctx.forkPendingBoundary != null}
                    onClick={() =>
                      ctx.onForkBoundary?.({ kind: "proposed-plan", planId: row.proposedPlan.id })
                    }
                  />
                }
                label={forkFromPlan}
                side="top"
              >
                <GitForkIcon />
              </SharedTooltipTrigger>
            ) : undefined
          }
          variant={row.proposedPlan.deepPlan ? "deep-plan" : "plan"}
          planMarkdown={row.proposedPlan.planMarkdown}
          environmentId={ctx.activeThreadEnvironmentId}
          threadRef={ctx.threadRef ?? undefined}
          cwd={ctx.markdownCwd}
          workspaceRoot={ctx.workspaceRoot}
          findActive={ctx.findActive}
          citationSource={{
            messageId: MessageId.make(row.id),
            ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
            itemKey: row.id,
            request: ctx.citationRequest,
            listRef: ctx.listRef,
          }}
        />
      )}
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}

const AssistantChangedFilesSection = memo(function AssistantChangedFilesSection({
  turnSummary,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary | undefined;
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  if (!turnSummary) return null;
  const checkpointFiles = turnSummary.files;
  if (checkpointFiles.length === 0) return null;

  return (
    <AssistantChangedFilesSectionInner
      turnSummary={turnSummary}
      checkpointFiles={checkpointFiles}
      routeThreadKey={routeThreadKey}
      resolvedTheme={resolvedTheme}
      onOpenTurnDiff={onOpenTurnDiff}
    />
  );
});

function AssistantChangedFilesSectionInner({
  turnSummary,
  checkpointFiles,
  routeThreadKey,
  resolvedTheme,
  onOpenTurnDiff,
}: {
  turnSummary: TurnDiffSummary;
  checkpointFiles: TurnDiffSummary["files"];
  routeThreadKey: string;
  resolvedTheme: "light" | "dark";
  displayThreadKey?: string;
  onOpenTurnDiff: (runId: RunId, filePath?: string) => void;
}) {
  const ctx = use(TimelineRowCtx);
  const persistedExpanded = useUiStateStore(
    (store) => store.threadChangedFilesExpandedById[routeThreadKey]?.[turnSummary.runId],
  );
  const setExpanded = useUiStateStore((store) => store.setThreadChangedFilesExpanded);
  const { latestRunId } = use(TimelineRowActivityCtx);
  const isLatestRun = latestRunId === turnSummary.runId;
  const [autoExpanded] = useState(() => shouldAutoExpandChangedFiles(checkpointFiles, isLatestRun));
  const [classicDirectoriesExpanded, setClassicDirectoriesExpanded] = useState(autoExpanded);
  const classic = ctx.chatVisualMode === "classic";
  const allDirectoriesExpanded = classic
    ? classicDirectoriesExpanded
    : (persistedExpanded ?? false);

  const thread = useThreadShell(ctx.threadRef);
  const activeProject = useProject(
    thread && thread.projectId
      ? { environmentId: thread.environmentId, projectId: thread.projectId }
      : null,
  );
  const onFileContextMenu = useFileContextMenuHandler(ctx.activeThreadEnvironmentId);

  return (
    <ChangedFilesCard
      runId={turnSummary.runId}
      files={checkpointFiles}
      totals={checkpointFileTotals(turnSummary)}
      {...(ctx.chatVisualMode === "better-t3"
        ? {
            compactPresentation: {
              expanded: allDirectoriesExpanded,
              motionEnabled: ctx.presentationMotion === true,
              onExpandedChange: (expanded: boolean) =>
                setExpanded(routeThreadKey, turnSummary.runId, expanded),
            },
          }
        : ctx.chatVisualMode === "classic"
          ? {
              classicPresentation: {
                expanded: persistedExpanded ?? (isLatestRun && autoExpanded),
                showCompactPreview: isLatestRun,
                onExpandedChange: (expanded: boolean) =>
                  setExpanded(routeThreadKey, turnSummary.runId, expanded),
              },
            }
          : {})}
      allDirectoriesExpanded={allDirectoriesExpanded}
      resolvedTheme={resolvedTheme}
      onToggleAllDirectories={() =>
        classic
          ? setClassicDirectoriesExpanded(!allDirectoriesExpanded)
          : setExpanded(routeThreadKey, turnSummary.runId, !allDirectoriesExpanded)
      }
      onOpenTurnDiff={onOpenTurnDiff}
      onFileContextMenu={(filePath, event) =>
        onFileContextMenu(
          {
            environmentId: ctx.activeThreadEnvironmentId,
            filePath,
            workspaceRoot: ctx.workspaceRoot,
            repositoryRoot: thread?.worktreePath == null ? activeProject?.workspaceRoot : undefined,
          },
          event,
        )
      }
    />
  );
}
