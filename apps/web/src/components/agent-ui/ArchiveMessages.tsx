import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react";
import type { ArchiveMessage, ArchiveSource } from "@t3tools/contracts";
import { archivePage, type ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import {
  archiveMessageRows,
  archiveSearchHits,
  archiveSources,
  type ArchiveMessageRow,
  type ArchiveTextPart,
} from "@t3tools/shared/agentUiTools";
import { T, useGT } from "gt-react";
import { PaperclipIcon } from "lucide-react";
import { memo, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ArchiveListEnd, useArchiveList, useRefreshInView } from "./archiveList";
import { ArchiveMedia } from "./ArchiveMedia";

// Archive times are the export's local times without a zone, which Date reads as local.
const dayText = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "full" });
const timeText = (sentAt: string) =>
  sentAt.length > 10 ? new Date(sentAt).toLocaleTimeString(undefined, { timeStyle: "short" }) : "";

function Hits({ parts }: { readonly parts: ReadonlyArray<ArchiveTextPart> }) {
  return parts.map((part, index) =>
    part.isHit ? (
      // oxlint-disable-next-line react/no-array-index-key -- parts of one text have no identity besides position
      <mark key={index} className="rounded-xs bg-warning/30 text-foreground">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

function Attachment({
  media,
  isDescribed,
  onOpen,
}: {
  readonly media: NonNullable<ArchiveMessage["media"]>;
  /** The search already shows what was found in it. */
  readonly isDescribed: boolean;
  readonly onOpen: ((mediaId: string) => void) | null;
}) {
  const gt = useGT();
  const { mediaId, name } = media;
  if (mediaId === null || media.state !== "present") {
    return (
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <PaperclipIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          {name ? gt`${{ name }} is not in the export` : gt`Attachment is not in the export`}
        </span>
      </p>
    );
  }
  const alt = media.summary ?? name;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <ArchiveMedia
        mediaId={mediaId}
        kind={media.kind}
        alt={media.kind === "image" || media.kind === "sticker" ? alt : name}
        size="s"
      />
      {media.summary && !isDescribed ? (
        <p className="line-clamp-2 text-muted-foreground text-xs wrap-anywhere">{media.summary}</p>
      ) : null}
      {onOpen ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-label={gt`Details of ${{ name }}`}
          onClick={() => onOpen(mediaId)}
        >
          <T>Details</T>
        </Button>
      ) : null}
    </div>
  );
}

type MessageRow = ArchiveMessageRow & { readonly kind: "message" };

interface MessageProps {
  readonly row: MessageRow;
  readonly isSelected: boolean;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}

// Every keystroke and poll re-renders the document, and a poll answers with new, equal objects.
const Message = memo(
  function Message({ row: { message, isContinued }, isSelected, onOpenMedia }: MessageProps) {
    const { text, elsewhere } = archiveSearchHits({
      text: message.text ?? "",
      excerpt: message.excerpt ?? null,
    });
    if (message.kind === "system") {
      return (
        <p
          className={cn(
            "mx-auto w-fit max-w-prose rounded-md px-2 py-1 text-center text-muted-foreground text-xs whitespace-pre-wrap wrap-anywhere",
            isSelected && "bg-primary/10",
          )}
        >
          <Hits parts={text} />
        </p>
      );
    }
    return (
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-md px-2 py-0.5 text-sm",
          !isContinued && "mt-2",
          isSelected && "bg-primary/10 pb-2",
        )}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <span className={cn("font-medium text-xs", isContinued && "sr-only")}>
            {message.name}
          </span>
          {message.text ? (
            <p className="whitespace-pre-wrap wrap-anywhere">
              <Hits parts={text} />
            </p>
          ) : null}
          {message.media ? (
            <Attachment
              media={message.media}
              isDescribed={elsewhere !== null}
              onOpen={onOpenMedia}
            />
          ) : null}
          {elsewhere ? (
            <p className="text-muted-foreground text-xs whitespace-pre-wrap wrap-anywhere">
              <Hits parts={elsewhere} />
            </p>
          ) : null}
        </div>
        <time
          dateTime={message.sentAt}
          className={cn("text-muted-foreground text-xs tabular-nums", isContinued && "leading-5")}
        >
          {timeText(message.sentAt)}
        </time>
      </div>
    );
  },
  (previous, next) =>
    previous.row.isContinued === next.row.isContinued &&
    previous.isSelected === next.isSelected &&
    (previous.onOpenMedia === null) === (next.onOpenMedia === null) &&
    (previous.row.message === next.row.message ||
      JSON.stringify(previous.row.message) === JSON.stringify(next.row.message)),
);

const rowKey = (row: ArchiveMessageRow) => row.key;
const rowKind = (row: ArchiveMessageRow) => row.kind;
// A day row can go when the messages before it arrive; the messages themselves stay.
const KEEP_PLACE = {
  data: true,
  shouldRestorePosition: (row: ArchiveMessageRow) => row.kind === "message",
};

interface TranscriptProps {
  readonly rows: ReadonlyArray<ArchiveMessageRow>;
  readonly selected: number | null;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
  /** The row to start at when no message is selected. */
  readonly place?: string | null;
  readonly listRef?: React.RefObject<LegendListRef | null>;
}

function Transcript({
  rows,
  selected,
  onOpenMedia,
  place = null,
  listRef,
  ...list
}: TranscriptProps &
  Pick<
    LegendListProps<ArchiveMessageRow>,
    "onScroll" | "onStartReached" | "onEndReached" | "ListHeaderComponent" | "ListFooterComponent"
  >) {
  const gt = useGT();
  const [start] = useState(() => {
    const isSelected = (row: ArchiveMessageRow) =>
      row.kind === "message" && row.message.messageId === selected;
    const index = rows.findIndex(isSelected);
    if (index >= 0) return { index, viewPosition: 0.5 };
    const last = place === null ? -1 : rows.findIndex((row) => row.key === place);
    return last > 0 ? { index: last } : undefined;
  });
  return (
    <LegendList<ArchiveMessageRow>
      {...list}
      ref={listRef}
      role="list"
      aria-label={gt`Messages`}
      tabIndex={0}
      data={rows}
      extraData={selected}
      keyExtractor={rowKey}
      getItemType={rowKind}
      estimatedItemSize={48}
      drawDistance={800}
      recycleItems={false}
      {...(start === undefined ? {} : { initialScrollIndex: start })}
      maintainVisibleContentPosition={KEEP_PLACE}
      stickyHeaderIndices={rows.flatMap((row, index) => (row.kind === "day" ? [index] : []))}
      onStartReachedThreshold={1.5}
      onEndReachedThreshold={1.5}
      contentContainerStyle={{ paddingBottom: 12 }}
      className="scrollbar-gutter-both isolate max-h-[max(20rem,calc(100dvh-22rem))] overflow-x-hidden rounded-md border border-border/70 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      renderItem={({ item }) =>
        item.kind === "day" ? (
          <div role="listitem" className="pointer-events-none flex justify-center pt-2 pb-1">
            <time
              dateTime={item.day}
              className="surface-glass rounded-full border border-border/70 px-2.5 py-0.5 text-muted-foreground text-xs"
            >
              {dayText(item.day)}
            </time>
          </div>
        ) : (
          <div role="listitem" aria-current={item.message.messageId === selected || undefined}>
            <Message
              row={item}
              isSelected={item.message.messageId === selected}
              onOpenMedia={onOpenMedia}
            />
          </div>
        )
      }
    />
  );
}

function PagedTranscript({
  page,
  ...props
}: Omit<TranscriptProps, "rows" | "place" | "listRef"> & { readonly page: ArchivePage }) {
  const { list, items, offset, total, before, after } = useArchiveList(page);
  const rows = archiveMessageRows(items);
  const listRef = useRef<LegendListRef>(null);
  const [startsWithin] = useState(offset > 0);
  const isLastPage = offset + items.length >= total;
  const inView = () => {
    const state = listRef.current?.getState();
    return state === undefined ? [] : rows.slice(state.start, state.end + 1);
  };
  useRefreshInView(list, () => {
    const messages = inView().filter((row) => row.kind === "message");
    const [first, last] = [messages[0], messages.at(-1)];
    return first && last ? [first.index, last.index] : null;
  });
  const loadBefore = () => void list.load("before");
  const loadAfter = () => void list.load("after");
  return (
    <Transcript
      {...props}
      rows={rows}
      // The last page opens at its end, where the newest message is.
      place={list.getPlace() ?? (startsWithin && isLastPage ? (rows.at(-1)?.key ?? null) : null)}
      listRef={listRef}
      onScroll={() => list.keepPlace(inView()[0]?.key ?? null)}
      onStartReached={loadBefore}
      onEndReached={loadAfter}
      ListHeaderComponent={
        startsWithin ? <ArchiveListEnd state={before} onRetry={loadBefore} /> : null
      }
      ListFooterComponent={isLastPage ? null : <ArchiveListEnd state={after} onRetry={loadAfter} />}
    />
  );
}

/** A transcript of archive messages by day, with the selected one scrolled into view. */
export function ArchiveMessages({
  answer,
  ...props
}: Pick<TranscriptProps, "selected" | "onOpenMedia"> & { readonly answer: unknown }) {
  const page = archivePage(answer);
  if (page !== null) {
    return page.items.length === 0 ? null : (
      <PagedTranscript key={JSON.stringify(page.query)} page={page} {...props} />
    );
  }
  const rows = archiveMessageRows(answer);
  if (rows.length === 0) return null;
  const selected = rows.find(
    (row) => row.kind === "message" && row.message.messageId === props.selected,
  );
  // Another page or selected message opens at its own place instead of the last scroll offset.
  return <Transcript key={(selected ?? rows[1])?.key} rows={rows} {...props} />;
}

const SOURCES_SHOWN = 8;
const sourceTime = (sentAt: string) =>
  new Date(sentAt.length > 10 ? sentAt : `${sentAt}T00:00:00`).toLocaleString(
    undefined,
    sentAt.length > 10 ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" },
  );

/** Numbered as an answer cites them. Without `onSelect` they only name the messages. */
export function ArchiveSources({
  items,
  onSelect,
}: {
  readonly items: unknown;
  readonly onSelect: ((source: ArchiveSource) => void) | null;
}) {
  const gt = useGT();
  const sources = archiveSources(items);
  const [isExpanded, setIsExpanded] = useState(false);
  if (sources.length === 0) return null;
  const shown = isExpanded ? sources : sources.slice(0, SOURCES_SHOWN);
  return (
    <ul aria-label={gt`Sources`} className="flex min-w-0 flex-wrap items-center gap-1.5">
      {shown.map((source, index) => {
        const label = [index + 1, sourceTime(source.sentAt), source.name]
          .filter((part) => part !== "")
          .join(" · ");
        return (
          // oxlint-disable-next-line react/no-array-index-key -- an answer may cite one message twice
          <li key={index} className="min-w-0">
            {onSelect ? (
              <SharedTooltipTrigger
                label={source.excerpt}
                disabled={!source.excerpt}
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="max-w-full"
                    onClick={() => onSelect(source)}
                  />
                }
              >
                <span className="truncate tabular-nums">{label}</span>
              </SharedTooltipTrigger>
            ) : (
              <Badge variant="outline">{label}</Badge>
            )}
          </li>
        );
      })}
      {sources.length > SOURCES_SHOWN ? (
        <li>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded(!isExpanded)}
          >
            {isExpanded ? <T>Show fewer</T> : gt`Show all ${{ count: sources.length }}`}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}
