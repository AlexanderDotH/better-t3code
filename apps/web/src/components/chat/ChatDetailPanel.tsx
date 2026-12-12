import { useSyncLayout } from "@legendapp/list/react";
import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { ChatSizeMotionContext } from "./ChatSizeMotion";

/**
 * Opening animates; closing is instant. The timeline list moves the rows under a shrinking row
 * a frame late, so an animated close shows gaps and drags the view through every frame.
 *
 * The open height is a grid track, not a measured pixel value: a nested virtualized list reaches
 * its real height only after the first paint, and a height measured before that stops short.
 */
export function ChatDetailPanel({
  expanded,
  motion,
  preload = false,
  id,
  children,
}: {
  expanded: boolean;
  motion: boolean;
  /** Lays the content out while closed, so opening has nothing left to render. */
  preload?: boolean;
  id?: string;
  children: ReactNode;
}) {
  const parentOwnsHeight = useContext(ChatSizeMotionContext);
  const syncLayout = useSyncLayout();
  const wasExpanded = useRef(expanded);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the timeline list measures a closed row in the same frame, so the rows under it follow at once.
  useLayoutEffect(() => {
    if (wasExpanded.current && !expanded) queueMicrotask(syncLayout);
    wasExpanded.current = expanded;
  }, [expanded, syncLayout]);
  return (
    <div
      id={id}
      className="better-chat-detail-panel"
      data-open={expanded || undefined}
      data-motion={motion && !parentOwnsHeight && expanded}
      inert={!expanded}
    >
      {expanded || preload ? <div className="better-chat-detail-content">{children}</div> : null}
    </div>
  );
}
