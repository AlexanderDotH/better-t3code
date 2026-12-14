import type { ArchiveMediaLink, ArchiveMediaVariant } from "@t3tools/shared/agentUiTools";
import { T, useGT } from "gt-react";
import { DownloadIcon, FileIcon, ImageIcon, PlayIcon } from "lucide-react";
import { use, useRef, useState } from "react";

import { observeIntersection } from "../../lib/observeIntersection";
import { cn } from "../../lib/utils";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { AgentUiMediaContext } from "./context";

export interface ArchiveMediaProps {
  readonly mediaId: string;
  readonly kind: string;
  /** What the file shows or is called; names every control. */
  readonly alt: string;
  readonly size?: "s" | "m" | "l" | undefined;
}

const BOX = {
  s: "h-36 w-48 max-w-full",
  m: "h-48 w-full",
  l: "aspect-video max-h-[70dvh] w-full",
} as const;

/** A signed link, asked for when the observed element comes into view. */
function useArchiveLink(mediaId: string, variant: ArchiveMediaVariant) {
  const source = use(AgentUiMediaContext);
  const [link, setLink] = useState<ArchiveMediaLink | "failed" | null>(null);
  const load = async (next: ArchiveMediaVariant, renew: boolean) => {
    const loaded = await source?.(mediaId, next, renew).catch(() => "failed" as const);
    if (loaded) setLink(loaded);
    return loaded;
  };
  const observe = (element: HTMLElement | null) => {
    if (element === null || source === null || link !== null) return;
    return observeIntersection(
      element,
      (entry) => {
        if (entry.isIntersecting) void load(variant, false);
      },
      { rootMargin: "400px", scrollMargin: "400px" },
    );
  };
  return { link, load, observe, fail: () => setLink("failed") };
}

function MediaFailed({
  alt,
  className,
  onRetry,
}: {
  readonly alt: string;
  readonly className: string;
  readonly onRetry: () => Promise<unknown>;
}) {
  const gt = useGT();
  const [retrying, setRetrying] = useState(false);
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-2 overflow-hidden rounded-md bg-muted/40 p-3 text-center text-muted-foreground text-xs",
        className,
      )}
    >
      <span className="line-clamp-2 wrap-anywhere">{gt`Could not load ${{ name: alt }}.`}</span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={retrying}
        onClick={() => {
          setRetrying(true);
          void onRetry().then(() => setRetrying(false));
        }}
      >
        <T>Try again</T>
      </Button>
    </div>
  );
}

function ArchivePicture({ mediaId, alt, size = "m" }: ArchiveMediaProps) {
  const gt = useGT();
  const variant = size === "l" ? "original" : "thumbnail";
  const { link, load, observe, fail } = useArchiveLink(mediaId, variant);
  const source = use(AgentUiMediaContext);
  const usedOriginal = useRef(variant === "original");
  const [opening, setOpening] = useState(false);
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  if (link === "failed") {
    return <MediaFailed alt={alt} className={BOX[size]} onRetry={() => load("original", true)} />;
  }
  return (
    <>
      <button
        ref={observe}
        type="button"
        aria-label={gt`Enlarge ${{ name: alt }}`}
        aria-busy={link === null || opening}
        disabled={link === null}
        className={cn(
          "relative flex cursor-zoom-in items-center justify-center overflow-hidden rounded-md bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          link !== null && size === "l" ? "max-h-[70dvh] w-fit max-w-full" : BOX[size],
          link !== null && size === "s" && "w-fit",
        )}
        onClick={async (event) => {
          const sourceElement = event.currentTarget;
          setOpening(true);
          const original = await source?.(mediaId, "original").catch(() => null);
          setOpening(false);
          if (!original) return fail();
          setPreview({
            images: [{ src: original.url, name: alt, mimeType: original.mimeType }],
            index: 0,
            sourceElement,
          });
        }}
      >
        {link === null ? (
          <ImageIcon aria-hidden className="size-5 text-muted-foreground" />
        ) : (
          <img
            src={link.url}
            alt=""
            decoding="async"
            className={cn("max-w-full object-contain", size === "l" ? "max-h-[70dvh]" : "h-full")}
            onError={() => {
              // A format without a preview still opens as itself.
              if (usedOriginal.current) return fail();
              usedOriginal.current = true;
              void load("original", true);
            }}
          />
        )}
        {opening ? <Spinner size="lg" className="absolute" /> : null}
      </button>
      {preview ? <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} /> : null}
    </>
  );
}

function ArchiveVideo({ mediaId, alt, size = "m" }: ArchiveMediaProps) {
  const gt = useGT();
  const { link: poster, observe, fail } = useArchiveLink(mediaId, "thumbnail");
  const { link: video, load } = useArchiveLink(mediaId, "original");
  const [opening, setOpening] = useState(false);
  if (video === "failed") {
    return <MediaFailed alt={alt} className={BOX[size]} onRetry={() => load("original", true)} />;
  }
  if (video !== null) {
    return (
      <MediaVideoPlayer
        src={video.url}
        label={alt}
        autoPlay
        preload="metadata"
        className={BOX[size]}
        videoClassName="size-full rounded-md"
        onRetry={() => load("original", true)}
      />
    );
  }
  return (
    <button
      ref={observe}
      type="button"
      aria-label={gt`Play ${{ name: alt }}`}
      aria-busy={opening}
      disabled={opening}
      className={cn(
        "relative flex cursor-pointer items-center justify-center overflow-hidden rounded-md bg-black focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        BOX[size],
      )}
      onClick={() => {
        setOpening(true);
        void load("original", true).then(() => setOpening(false));
      }}
    >
      {poster !== null && poster !== "failed" ? (
        <img
          src={poster.url}
          alt=""
          decoding="async"
          className="size-full object-contain"
          onError={fail}
        />
      ) : null}
      <span className="absolute flex size-10 items-center justify-center rounded-full bg-black/60 text-white">
        {opening ? <Spinner size="lg" /> : <PlayIcon aria-hidden className="size-5" />}
      </span>
    </button>
  );
}

function ArchiveAudio({ mediaId, alt }: ArchiveMediaProps) {
  const { link, load, observe, fail } = useArchiveLink(mediaId, "original");
  const resume = useRef<{ readonly at: number; readonly playing: boolean } | null>(null);
  if (link === "failed") {
    return (
      <MediaFailed alt={alt} className="w-full max-w-sm" onRetry={() => load("original", true)} />
    );
  }
  return (
    <div ref={observe} className="h-9 w-full max-w-sm rounded-full bg-muted/40">
      {link === null ? null : (
        <audio
          controls
          preload="metadata"
          src={link.url}
          aria-label={alt}
          className="h-9 w-full"
          onLoadedMetadata={(event) => {
            const player = event.currentTarget;
            if (resume.current === null) return;
            player.currentTime = resume.current.at;
            if (resume.current.playing) void player.play().catch(() => undefined);
            resume.current = null;
          }}
          onError={(event) => {
            // The link expired while the page stayed open: go on where it stopped, with a new one.
            if (resume.current !== null) return fail();
            const { currentTime, paused } = event.currentTarget;
            resume.current = { at: currentTime, playing: !paused };
            void load("original", true);
          }}
        />
      )}
    </div>
  );
}

function ArchiveFile({ mediaId, alt }: ArchiveMediaProps) {
  const gt = useGT();
  const source = use(AgentUiMediaContext);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  return (
    <div className="flex w-full min-w-0 max-w-sm items-center gap-2 rounded-md border border-border/70 px-2.5 py-1.5">
      <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-xs">{alt}</span>
      {state === "failed" ? (
        <span role="alert" className="text-destructive-foreground text-xs">
          <T>Could not be loaded</T>
        </span>
      ) : null}
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Download ${{ name: alt }}`}
        disabled={source === null || state === "loading"}
        onClick={async () => {
          setState("loading");
          const original = await source?.(mediaId, "original", true).catch(() => null);
          setState(original ? "idle" : "failed");
          if (!original) return;
          const link = document.createElement("a");
          link.href = original.url;
          link.download = alt;
          link.rel = "noopener";
          link.target = "_blank";
          link.click();
        }}
      >
        <DownloadIcon />
      </Button>
    </div>
  );
}

/** A file of the app's archive: its signed link is only asked for once it is on screen. */
export function ArchiveMedia(props: ArchiveMediaProps) {
  switch (props.kind) {
    case "image":
    case "sticker":
      return <ArchivePicture {...props} />;
    case "video":
      return <ArchiveVideo {...props} />;
    case "audio":
      return <ArchiveAudio {...props} />;
    default:
      return <ArchiveFile {...props} />;
  }
}
