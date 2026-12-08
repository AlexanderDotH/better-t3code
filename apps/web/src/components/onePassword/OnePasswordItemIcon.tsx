import {
  onePasswordItemInitials,
  vaultItemFaviconUrl,
} from "@t3tools/client-runtime/one-password-vault";
import type { OnePasswordItemSummary } from "@t3tools/contracts";
import { LockKeyholeIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { FaviconImage } from "../preview/PreviewFaviconIcon";

/** The site's own icon on a tile, or the item's first two letters as 1Password draws them. */
export function OnePasswordItemIcon({
  item,
  size = "row",
}: {
  readonly item: Pick<OnePasswordItemSummary, "title" | "urls">;
  readonly size?: "row" | "detail";
}) {
  const initials = onePasswordItemInitials(item.title);
  const source = vaultItemFaviconUrl(item.urls);
  // The letters stay until the icon has arrived, so a slow or missing one never leaves a blank tile.
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const loaded = source !== null && loadedSource === source;
  return (
    <span
      aria-hidden
      // `load` does not bubble, so the tile hears it on the way down to the image.
      onLoadCapture={() => setLoadedSource(source)}
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden border border-border/80 bg-foreground/6 font-semibold text-foreground/70",
        size === "row"
          ? "size-9 rounded-lg text-xs tracking-wide"
          : "size-14 rounded-2xl text-lg tracking-wide",
      )}
    >
      {loaded ? null : initials.length > 0 ? (
        initials
      ) : (
        <LockKeyholeIcon className={size === "row" ? "size-4" : "size-6"} />
      )}
      <FaviconImage
        sources={[source]}
        fallback={null}
        // Site icons are drawn for light browser chrome, so the tile stays light in both themes.
        className={cn(
          "absolute inset-0 size-full bg-card object-contain dark:bg-foreground/90",
          size === "row" ? "p-1.5" : "p-2.5",
          !loaded && "opacity-0",
        )}
      />
    </span>
  );
}

/** A vault's round emblem, as 1Password draws one beside each vault name. */
export function OnePasswordVaultGlyph() {
  return (
    <span
      aria-hidden
      className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-muted-foreground"
    >
      <LockKeyholeIcon className="size-2.75" />
    </span>
  );
}
