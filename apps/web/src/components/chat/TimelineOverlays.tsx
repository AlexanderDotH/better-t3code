import { T } from "gt-react";
import { ChevronDownIcon, PaperclipIcon } from "lucide-react";

import { useMicroMotionPresence } from "../../useMicroMotionPresence";
import { Button } from "../ui/button";

export function WorkspaceFileDropOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035] micro:transition-opacity micro:micro-duration-160 micro:ease-out micro:starting:opacity-0"
      data-chat-workspace-drop-overlay="true"
    >
      <div
        role="status"
        className="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-sm font-medium text-foreground shadow-lg micro:transition-[opacity,translate,scale] micro:micro-duration-200 micro:ease-drawer micro:starting:translate-y-2 micro:starting:scale-92 micro:starting:opacity-0"
      >
        <PaperclipIcon className="size-4 text-primary" aria-hidden="true" />
        <T>Drop files to attach</T>
      </div>
    </div>
  );
}

/**
 * Sits `bottom` pixels up, clear of the composer and its attached banners. The summary names
 * what waits at the end of the timeline, which is out of view while it shows.
 */
export function ScrollToEndButton(props: {
  readonly visible?: boolean;
  readonly bottom: number;
  readonly summary: string | null;
  readonly onScrollToEnd: () => void;
}) {
  const { present, leaving } = useMicroMotionPresence(props.visible ?? true, 100);
  if (!present) return null;
  return (
    <div
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5 micro:transition-[opacity,translate,scale] micro:micro-duration-200 micro:ease-drawer micro:starting:translate-y-2 micro:starting:scale-92 micro:starting:opacity-0 micro:data-leaving:translate-y-2 micro:data-leaving:scale-92 micro:data-leaving:opacity-0 micro:data-leaving:micro-duration-100 micro:data-leaving:ease-in"
      data-leaving={leaving || undefined}
      inert={leaving || undefined}
      style={{ bottom: props.bottom }}
    >
      <Button
        data-scroll-to-end="true"
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onScrollToEnd}
        className="pointer-events-auto"
        size="xs"
        variant="glass"
      >
        <ChevronDownIcon className="size-3.5" />
        <T>Scroll to end</T>
        {props.summary === null ? null : (
          <span className="text-muted-foreground">
            <span aria-hidden>· </span>
            {props.summary}
          </span>
        )}
      </Button>
    </div>
  );
}
