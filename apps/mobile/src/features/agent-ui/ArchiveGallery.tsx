import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import type { ArchiveMedia as ArchiveMediaItem } from "@t3tools/contracts";
import { archivePage, type ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import { archiveMediaItems } from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ArchiveListEnd, useArchiveList, useRefreshInView } from "./archiveList";
import { ArchiveMedia } from "./ArchiveMedia";
import { AgentUiScrollContext } from "./context";

function Tile(props: {
  readonly item: ArchiveMediaItem;
  readonly onOpen: ((mediaId: string) => void) | null;
}) {
  const gt = useGT();
  const { item, onOpen } = props;
  const states = [item.analysisState, item.transcriptState];
  const state = states.includes("failed")
    ? gt`Analysis failed`
    : states.includes("blocked")
      ? gt({ context: "badge, a file waits for an agent that can read it" })`Set aside`
      : states.includes("running")
        ? gt`Being analyzed`
        : states.includes("queued")
          ? gt`Waiting for analysis`
          : null;
  const about = [
    item.senderName,
    item.firstAt && new Date(item.firstAt).toLocaleDateString(undefined, { dateStyle: "medium" }),
  ].filter(Boolean);
  return (
    <View className="m-1 gap-1.5 rounded-lg border border-border-subtle p-2">
      <View className="h-48 justify-center">
        <ArchiveMedia
          mediaId={item.mediaId}
          kind={item.kind}
          alt={item.kind === "image" ? (item.summary ?? item.name) : item.name}
          size="m"
        />
      </View>
      <Text className="text-sm text-foreground" numberOfLines={2}>
        {item.summary ?? item.name}
      </Text>
      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
        {about.join(" · ")}
      </Text>
      {state ? <Text className="text-xs text-foreground-muted">{state}</Text> : null}
      {onOpen ? (
        <Button
          label={gt({ context: "button, shows more about a file" })`Details`}
          accessibilityLabel={gt`Details of ${{ name: item.name }}`}
          tone="text"
          size="compact"
          onPress={() => onOpen(item.mediaId)}
        />
      ) : null}
    </View>
  );
}

function PagedGallery(props: {
  readonly page: ArchivePage;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}) {
  const gt = useGT();
  const { height } = useWindowDimensions();
  const { list, items, offset, total, after } = useArchiveList(props.page);
  const media = archiveMediaItems(items);
  const listRef = useRef<LegendListRef>(null);
  // Closing a file's details comes back to that file.
  const [start] = useState(() => media.findIndex((item) => item.mediaId === list.getPlace()));
  useRefreshInView(list, () => {
    const state = listRef.current?.getState();
    return state === undefined ? null : [Math.max(0, state.start), Math.max(0, state.end)];
  });
  const loadMore = () => void list.load("after");
  const { onOpenMedia } = props;
  return (
    <View accessibilityLabel={gt`Media`} style={{ height: Math.round(height * 0.7) }}>
      {/* The list mounts a tile as it comes near, so its file loads without measuring. */}
      <AgentUiScrollContext value={null}>
        {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- scrolls inside the app screen, whose own scroll view drives the header */}
        <LegendList
          ref={listRef}
          data={media}
          numColumns={2}
          keyExtractor={(item) => item.mediaId}
          estimatedItemSize={320}
          nestedScrollEnabled
          {...(start > 0 ? { initialScrollIndex: start } : {})}
          onEndReached={loadMore}
          onEndReachedThreshold={1.5}
          ListFooterComponent={
            offset + items.length < total ? (
              <ArchiveListEnd state={after} onRetry={loadMore} />
            ) : null
          }
          renderItem={({ item }) => (
            <Tile
              item={item}
              onOpen={
                onOpenMedia === null
                  ? null
                  : (mediaId) => {
                      list.keepPlace(mediaId);
                      onOpenMedia(mediaId);
                    }
              }
            />
          )}
        />
      </AgentUiScrollContext>
    </View>
  );
}

/** Archive media as tiles in two columns. */
export function ArchiveGallery(props: {
  readonly answer: unknown;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}) {
  const page = archivePage(props.answer);
  if (page !== null) {
    return page.items.length === 0 ? null : (
      <PagedGallery key={JSON.stringify(page.query)} page={page} onOpenMedia={props.onOpenMedia} />
    );
  }
  return (
    <View className="flex-row flex-wrap">
      {archiveMediaItems(props.answer).map((item) => (
        <View key={item.mediaId} className="w-1/2">
          <Tile item={item} onOpen={props.onOpenMedia} />
        </View>
      ))}
    </View>
  );
}
