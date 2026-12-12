import { Collapsible } from "@base-ui/react/collapsible";
import { useSyncLayout } from "@legendapp/list/react";
import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { ChatSizeMotionContext } from "./ChatSizeMotion";

/**
 * Opening animates; closing is instant. The timeline list moves the rows under a shrinking row
 * a frame late, so an animated close shows gaps and drags the view through every frame.
 */
export function ChatDetailPanel({
  expanded,
  motion,
  id,
  children,
}: {
  expanded: boolean;
  motion: boolean;
  id?: string;
  children: ReactNode;
}) {
  const parentOwnsHeight = useContext(ChatSizeMotionContext);
  const syncLayout = useSyncLayout();
  const wasExpanded = useRef(expanded);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Base UI hides a closed panel one commit later; the timeline list measures the row after that commit, not a frame late.
  useLayoutEffect(() => {
    if (wasExpanded.current && !expanded) queueMicrotask(syncLayout);
    wasExpanded.current = expanded;
  }, [expanded, syncLayout]);
  return (
    <Collapsible.Root open={expanded}>
      <Collapsible.Panel
        id={id}
        className="better-chat-detail-panel"
        data-motion={motion && !parentOwnsHeight && expanded}
        inert={!expanded}
      >
        <div className="better-chat-detail-content">{children}</div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
