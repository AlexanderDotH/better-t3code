import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native";
import type { ArchiveMessage, ArchiveSource } from "@t3tools/contracts";
import { archivePage, type ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import {
  archiveMessageRows,
  archiveSearchHits,
  archiveSources,
  type ArchiveMessageRow,
  type ArchiveTextPart,
} from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { ArchiveListEnd, useArchiveList, useRefreshInView } from "./archiveList";
import { ArchiveMedia } from "./ArchiveMedia";
import { AgentUiScrollContext } from "./context";

// Archive times are the export's local times without a zone, which Date reads as local.
const dayText = (day: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "full" });
const timeText = (sentAt: string) =>
  sentAt.length > 10 ? new Date(sentAt).toLocaleTimeString(undefined, { timeStyle: "short" }) : "";

function Hits({ parts }: { readonly parts: ReadonlyArray<ArchiveTextPart> }) {
  return parts.map((part, index) =>
    part.isHit ? (
      // oxlint-disable-next-line react/no-array-index-key -- parts of one text have no identity besides position
      <Text key={index} className="bg-warning text-warning-foreground">
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
}

function Attachment(props: {
  readonly media: NonNullable<ArchiveMessage["media"]>;
  /** The search already shows what was found in it. */
  readonly isDescribed: boolean;
  readonly onOpen: ((mediaId: string) => void) | null;
}) {
  const gt = useGT();
  const { onOpen } = props;
  const { mediaId, name, kind, summary, state } = props.media;
  if (mediaId === null || state !== "present") {
    return (
      <Text className="text-xs text-foreground-muted">
        {name ? gt`${{ name }} is not in the export` : gt`Attachment is not in the export`}
      </Text>
    );
  }
  return (
    <View className="gap-1">
      <ArchiveMedia
        mediaId={mediaId}
        kind={kind}
        alt={kind === "image" || kind === "sticker" ? (summary ?? name) : name}
        size="s"
      />
      {summary && !props.isDescribed ? (
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {summary}
        </Text>
      ) : null}
      {onOpen ? (
        <Button
          label={gt({ context: "button, shows more about a file" })`Details`}
          accessibilityLabel={gt`Details of ${{ name }}`}
          tone="text"
          size="compact"
          onPress={() => onOpen(mediaId)}
        />
      ) : null}
    </View>
  );
}

function MessageRow(props: {
  readonly row: ArchiveMessageRow & { readonly kind: "message" };
  readonly isSelected: boolean;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}) {
  const { message, isContinued } = props.row;
  const { text, elsewhere } = archiveSearchHits({
    text: message.text ?? "",
    excerpt: message.excerpt ?? null,
  });
  if (message.kind === "system") {
    return (
      <View className={cn("rounded-md px-3 py-1", props.isSelected && "bg-subtle-strong")}>
        <Text className="text-center text-xs text-foreground-muted">
          <Hits parts={text} />
        </Text>
      </View>
    );
  }
  return (
    <View
      accessibilityState={{ selected: props.isSelected }}
      className={cn(
        "gap-1 rounded-md px-3 py-1",
        !isContinued && "pt-2",
        props.isSelected && "bg-subtle-strong",
      )}
    >
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground" numberOfLines={1}>
          {isContinued ? "" : message.name}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted">
          {timeText(message.sentAt)}
        </Text>
      </View>
      {message.text ? (
        <Text selectable className="text-sm text-foreground">
          <Hits parts={text} />
        </Text>
      ) : null}
      {message.media ? (
        <Attachment
          media={message.media}
          isDescribed={elsewhere !== null}
          onOpen={props.onOpenMedia}
        />
      ) : null}
      {elsewhere ? (
        <Text className="text-xs text-foreground-muted">
          <Hits parts={elsewhere} />
        </Text>
      ) : null}
    </View>
  );
}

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
  const { height } = useWindowDimensions();
  const [start] = useState(() => {
    const index = rows.findIndex(
      (row) => row.kind === "message" && row.message.messageId === selected,
    );
    if (index >= 0) return { index, viewPosition: 0.5 };
    const last = place === null ? -1 : rows.findIndex((row) => row.key === place);
    return last > 0 ? { index: last } : undefined;
  });
  return (
    <View
      accessibilityLabel={gt`Messages`}
      className="overflow-hidden rounded-lg border border-border-subtle"
      style={{ height: Math.round(height * 0.6) }}
    >
      {/* The list mounts a row as it comes near, so its files load without measuring. */}
      <AgentUiScrollContext value={null}>
        {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- scrolls inside the app screen, whose own scroll view drives the header */}
        <LegendList
          {...list}
          ref={listRef}
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => row.kind}
          extraData={selected}
          estimatedItemSize={56}
          nestedScrollEnabled
          {...(start === undefined ? {} : { initialScrollIndex: start })}
          maintainVisibleContentPosition={KEEP_PLACE}
          onStartReachedThreshold={1.5}
          onEndReachedThreshold={1.5}
          contentContainerStyle={{ paddingBottom: 12, paddingHorizontal: 4 }}
          renderItem={({ item }) =>
            item.kind === "day" ? (
              <Text
                accessibilityRole="header"
                className="pt-3 pb-1 text-center text-xs text-foreground-muted"
              >
                {dayText(item.day)}
              </Text>
            ) : (
              <MessageRow
                row={item}
                isSelected={item.message.messageId === selected}
                onOpenMedia={onOpenMedia}
              />
            )
          }
        />
      </AgentUiScrollContext>
    </View>
  );
}

function PagedTranscript({
  page,
  ...props
}: Pick<TranscriptProps, "selected" | "onOpenMedia"> & { readonly page: ArchivePage }) {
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

/** A transcript of archive messages by day; only rows near the visible part are mounted. */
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
export function ArchiveSources(props: {
  readonly items: unknown;
  readonly onSelect: ((source: ArchiveSource) => void) | null;
}) {
  const gt = useGT();
  const sources = archiveSources(props.items);
  const { onSelect } = props;
  const [isExpanded, setIsExpanded] = useState(false);
  if (sources.length === 0) return null;
  return (
    <View accessibilityLabel={gt`Sources`} className="flex-row flex-wrap gap-2">
      {(isExpanded ? sources : sources.slice(0, SOURCES_SHOWN)).map((source, index) => {
        const label = [index + 1, sourceTime(source.sentAt), source.name]
          .filter((part) => part !== "")
          .join(" · ");
        return onSelect ? (
          <Button
            // oxlint-disable-next-line react/no-array-index-key -- an answer may cite one message twice
            key={index}
            label={label}
            accessibilityHint={source.excerpt || undefined}
            tone="secondary"
            size="compact"
            onPress={() => onSelect(source)}
          />
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- an answer may cite one message twice
          <Text key={index} className="text-xs text-foreground-muted">
            {label}
          </Text>
        );
      })}
      {sources.length > SOURCES_SHOWN ? (
        <Button
          label={isExpanded ? gt`Show fewer` : gt`Show all ${{ count: sources.length }}`}
          tone="text"
          size="compact"
          onPress={() => setIsExpanded(!isExpanded)}
        />
      ) : null}
    </View>
  );
}
