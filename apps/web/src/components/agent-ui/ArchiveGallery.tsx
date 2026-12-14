import type { ArchiveMedia as ArchiveMediaItem } from "@t3tools/contracts";
import { archivePage, type ArchivePage } from "@t3tools/shared/agentUiArchiveList";
import { archiveMediaItems } from "@t3tools/shared/agentUiTools";
import { T, useGT } from "gt-react";
import { memo, useRef } from "react";

import { observeIntersection } from "../../lib/observeIntersection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ArchiveListEnd, useArchiveList, useRefreshInView } from "./archiveList";
import { ArchiveMedia } from "./ArchiveMedia";

function StateBadge({ item }: { readonly item: ArchiveMediaItem }) {
  const states = [item.analysisState, item.transcriptState];
  if (states.includes("failed")) {
    return (
      <Badge size="sm" variant="error">
        <T>Analysis failed</T>
      </Badge>
    );
  }
  if (states.includes("blocked")) {
    return (
      <Badge size="sm" variant="warning">
        <T context="badge, a file waits for an agent that can read it">Set aside</T>
      </Badge>
    );
  }
  if (states.includes("running")) {
    return (
      <Badge size="sm" variant="info">
        <T>Being analyzed</T>
      </Badge>
    );
  }
  return states.includes("queued") ? (
    <Badge size="sm" variant="secondary">
      <T>Waiting for analysis</T>
    </Badge>
  ) : null;
}

interface TileProps {
  readonly item: ArchiveMediaItem;
  readonly onOpen: ((mediaId: string) => void) | null;
  /** The file whose details were open last is brought back into view. */
  readonly isReturn: boolean;
}

const scrollIntoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "center" });

const Tile = memo(
  function Tile({ item, onOpen, isReturn }: TileProps) {
    const gt = useGT();
    const about = [
      item.senderName,
      item.firstAt && new Date(item.firstAt).toLocaleDateString(undefined, { dateStyle: "medium" }),
    ].filter(Boolean);
    return (
      <li
        ref={isReturn ? scrollIntoView : undefined}
        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border/70 p-2 [contain-intrinsic-size:auto_19rem] [content-visibility:auto]"
      >
        <div className="flex h-48 items-center justify-center">
          <ArchiveMedia
            mediaId={item.mediaId}
            kind={item.kind}
            alt={item.kind === "image" ? (item.summary ?? item.name) : item.name}
            size="m"
          />
        </div>
        <p className="line-clamp-2 text-sm wrap-anywhere">{item.summary ?? item.name}</p>
        <p className="truncate text-muted-foreground text-xs">{about.join(" · ")}</p>
        <div className="mt-auto flex flex-wrap items-center gap-1.5">
          {onOpen ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label={gt`Details of ${{ name: item.name }}`}
              onClick={() => onOpen(item.mediaId)}
            >
              <T>Details</T>
            </Button>
          ) : null}
          <StateBadge item={item} />
        </div>
      </li>
    );
  },
  // A poll answers with new, equal objects.
  (previous, next) =>
    (previous.onOpen === null) === (next.onOpen === null) &&
    (previous.item === next.item || JSON.stringify(previous.item) === JSON.stringify(next.item)),
);

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3";

function PagedGallery({
  page,
  onOpenMedia,
}: {
  readonly page: ArchivePage;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}) {
  const { list, items, offset, total, after } = useArchiveList(page);
  const gridRef = useRef<HTMLUListElement>(null);
  useRefreshInView(list, () => {
    const tiles = [...(gridRef.current?.children ?? [])];
    const isInView = (tile: Element) => {
      const { top, bottom } = tile.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    };
    const first = tiles.findIndex(isInView);
    return first < 0 ? null : [first, tiles.findLastIndex(isInView)];
  });
  const loadMore = () => void list.load("after");
  const end = offset + items.length;
  return (
    <div className="min-w-0">
      <ul ref={gridRef} className={GRID}>
        {archiveMediaItems(items).map((item) => (
          <Tile
            key={item.mediaId}
            item={item}
            isReturn={item.mediaId === list.getPlace()}
            onOpen={
              onOpenMedia === null
                ? null
                : (mediaId) => {
                    list.keepPlace(mediaId);
                    onOpenMedia(mediaId);
                  }
            }
          />
        ))}
      </ul>
      {end < total ? (
        <div
          // A new page moves the end away, and a new element is observed from scratch.
          key={end}
          ref={(element) =>
            element === null
              ? undefined
              : observeIntersection(element, (entry) => entry.isIntersecting && loadMore(), {
                  rootMargin: "1000px",
                  scrollMargin: "1000px",
                })
          }
        >
          <ArchiveListEnd state={after} onRetry={loadMore} />
        </div>
      ) : null}
    </div>
  );
}

/** Archive media as tiles in the page's own scroll. */
export function ArchiveGallery({
  answer,
  onOpenMedia,
}: {
  readonly answer: unknown;
  readonly onOpenMedia: ((mediaId: string) => void) | null;
}) {
  const page = archivePage(answer);
  if (page !== null) {
    return <PagedGallery key={JSON.stringify(page.query)} page={page} onOpenMedia={onOpenMedia} />;
  }
  const items = archiveMediaItems(answer);
  return items.length === 0 ? null : (
    <ul className={GRID}>
      {items.map((item) => (
        <Tile key={item.mediaId} item={item} isReturn={false} onOpen={onOpenMedia} />
      ))}
    </ul>
  );
}
