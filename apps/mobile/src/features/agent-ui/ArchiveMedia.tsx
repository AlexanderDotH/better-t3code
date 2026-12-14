import type { ArchiveMediaLink, ArchiveMediaVariant } from "@t3tools/shared/agentUiTools";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Dimensions, Image, Pressable, View, type ViewInstance } from "react-native";

import { MediaVideoPlayer } from "../../components/MediaVideoPlayer";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { AudioFilePreview } from "../files/AudioFilePreview";
import { AgentUiMediaContext, AgentUiScrollContext } from "./context";

export interface ArchiveMediaProps {
  readonly mediaId: string;
  readonly kind: string;
  /** What the file shows or is called; names every control. */
  readonly alt: string;
  readonly size?: "s" | "m" | "l" | undefined;
}

const BOX = { s: "h-36 w-48", m: "h-48 w-full", l: "h-72 w-full" } as const;
const MARGIN = 200;

/** A signed link, asked for when the returned view comes on screen. */
function useArchiveLink(mediaId: string, variant: ArchiveMediaVariant, isLoading = true) {
  const source = use(AgentUiMediaContext);
  const subscribe = use(AgentUiScrollContext);
  const view = useRef<ViewInstance>(null);
  const [link, setLink] = useState<ArchiveMediaLink | "failed" | null>(null);
  const load = async (next: ArchiveMediaVariant, renew: boolean) => {
    const loaded = await source?.(mediaId, next, renew).catch(() => "failed" as const);
    if (loaded) setLink(loaded);
    return loaded;
  };
  const show = useEffectEvent(() => void load(variant, false));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React Native reports visibility only by measuring, after the first layout and while the screen scrolls
  useEffect(() => {
    if (!isLoading) return;
    if (subscribe === null) {
      // oxlint-disable-next-line react/set-state-in-effect -- the link arrives from the environment, never during this effect
      show();
      return;
    }
    let isDone = false;
    const check = () =>
      view.current?.measureInWindow((_x, y, _width, height) => {
        if (isDone || y + height < -MARGIN || y > Dimensions.get("window").height + MARGIN) return;
        stop();
        show();
      });
    const unsubscribe = subscribe(check);
    const stop = () => {
      isDone = true;
      unsubscribe();
    };
    check();
    return stop;
  }, [isLoading, subscribe]);
  return { link, load, view, fail: () => setLink("failed") };
}

function MediaFailed(props: { readonly alt: string; readonly onRetry: () => void }) {
  const gt = useGT();
  return (
    <View
      accessibilityLiveRegion="polite"
      className="items-center gap-2 rounded-md border border-border-subtle p-3"
    >
      <Text className="text-center text-xs text-foreground-muted" numberOfLines={2}>
        {gt`Could not load ${{ name: props.alt }}.`}
      </Text>
      <Button label={gt`Try again`} tone="secondary" size="compact" onPress={props.onRetry} />
    </View>
  );
}

function ArchivePicture({ mediaId, alt, size = "m" }: ArchiveMediaProps) {
  const gt = useGT();
  const source = use(AgentUiMediaContext);
  const { link, load, view, fail } = useArchiveLink(
    mediaId,
    size === "l" ? "original" : "thumbnail",
  );
  const [hasOriginal, setHasOriginal] = useState(size === "l");
  const [isOpening, setIsOpening] = useState(false);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  if (link === "failed") {
    return <MediaFailed alt={alt} onRetry={() => void load("original", true)} />;
  }
  const open = async () => {
    setIsOpening(true);
    const original = await source?.(mediaId, "original").catch(() => null);
    setIsOpening(false);
    if (!original) return fail();
    setPreview({ kind: "image", uri: original.url, name: alt, mimeType: original.mimeType });
  };
  return (
    <View ref={view} collapsable={false} className={BOX[size]}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={gt`Enlarge ${{ name: alt }}`}
        accessibilityState={{ busy: link === null || isOpening, disabled: link === null }}
        disabled={link === null || isOpening}
        className="flex-1 items-center justify-center overflow-hidden rounded-md bg-subtle active:opacity-80"
        onPress={() => void open()}
      >
        {link === null ? null : (
          <Image
            source={{ uri: link.url }}
            resizeMode="contain"
            className="absolute inset-0"
            onError={() => {
              // A format without a preview still opens as itself.
              if (hasOriginal) return fail();
              setHasOriginal(true);
              void load("original", true);
            }}
          />
        )}
        {link === null || isOpening ? (
          <AppActivityIndicator colorClassName="accent-foreground-muted" />
        ) : null}
      </Pressable>
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

function ArchiveVideo({ mediaId, alt, size = "m" }: ArchiveMediaProps) {
  const gt = useGT();
  const source = use(AgentUiMediaContext);
  const { link: poster, view, fail } = useArchiveLink(mediaId, "thumbnail");
  const { link: video, load } = useArchiveLink(mediaId, "original", false);
  const [isOpening, setIsOpening] = useState(false);
  if (video === "failed") {
    return <MediaFailed alt={alt} onRetry={() => void load("original", true)} />;
  }
  if (video !== null) {
    return (
      <View className={size === "s" ? "h-48 w-full" : BOX[size]}>
        <MediaVideoPlayer
          uri={video.url}
          name={alt}
          thumbnailKey={mediaId}
          expanded
          autoPlay
          resolvePlaybackUri={async () => (await source?.(mediaId, "original"))?.url ?? null}
        />
      </View>
    );
  }
  return (
    <View ref={view} collapsable={false} className={BOX[size]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Play ${{ name: alt }}`}
        accessibilityState={{ busy: isOpening, disabled: isOpening }}
        disabled={isOpening}
        className="flex-1 items-center justify-center overflow-hidden rounded-md bg-black active:opacity-80"
        onPress={() => {
          setIsOpening(true);
          void load("original", true).then(() => setIsOpening(false));
        }}
      >
        {poster !== null && poster !== "failed" ? (
          <Image
            source={{ uri: poster.url }}
            resizeMode="contain"
            className="absolute inset-0"
            onError={fail}
          />
        ) : null}
        <View className="size-12 items-center justify-center rounded-full bg-black/60">
          {isOpening ? (
            <AppActivityIndicator color="#ffffff" />
          ) : (
            <SymbolView name="play" size={24} tintColor="#ffffff" type="monochrome" />
          )}
        </View>
      </Pressable>
    </View>
  );
}

function FileRow(props: { readonly alt: string; readonly children: ReactNode }) {
  return (
    <View className="flex-row items-center gap-2 rounded-lg border border-border-subtle p-2">
      <Text className="min-w-0 flex-1 text-xs text-foreground" numberOfLines={2}>
        {props.alt}
      </Text>
      {props.children}
    </View>
  );
}

function ArchiveAudio({ mediaId, alt }: ArchiveMediaProps) {
  const gt = useGT();
  const { link, load } = useArchiveLink(mediaId, "original", false);
  const [isOpening, setIsOpening] = useState(false);
  if (link === "failed") {
    return <MediaFailed alt={alt} onRetry={() => void load("original", true)} />;
  }
  if (link !== null) {
    return (
      <AudioFilePreview
        key={link.url}
        uri={link.url}
        inlineName={alt}
        onRetry={() => void load("original", true)}
      />
    );
  }
  return (
    <FileRow alt={alt}>
      <Button
        label={gt({ context: "verb, plays a recording" })`Play`}
        accessibilityLabel={gt`Play ${{ name: alt }}`}
        icon="play"
        tone="secondary"
        size="compact"
        loading={isOpening}
        onPress={() => {
          setIsOpening(true);
          void load("original", false).then(() => setIsOpening(false));
        }}
      />
    </FileRow>
  );
}

function ArchiveFile({ mediaId, alt }: ArchiveMediaProps) {
  const gt = useGT();
  const source = use(AgentUiMediaContext);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const share = async () => {
    setState("loading");
    const isShared = await source?.(mediaId, "original", true)
      .then(({ url, mimeType }) =>
        downloadAndShareAttachment({
          url,
          attachment: { name: alt, mimeType },
          signal: new AbortController().signal,
        }),
      )
      .then(
        () => true,
        () => false,
      );
    setState(isShared ? "idle" : "failed");
  };
  return (
    <View className="gap-1">
      <FileRow alt={alt}>
        <Button
          label={gt({ context: "verb, opens a file" })`Open`}
          accessibilityLabel={gt`Open ${{ name: alt }}`}
          icon="square.and.arrow.up"
          tone="secondary"
          size="compact"
          loading={state === "loading"}
          onPress={() => void share()}
        />
      </FileRow>
      {state === "failed" ? (
        <Text accessibilityLiveRegion="polite" className="text-xs text-danger-foreground">
          {gt`Could not be loaded`}
        </Text>
      ) : null}
    </View>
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
