import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
} from "react";

// Long enough that rows passing under the cursor during a scroll stay unmounted.
const HOVER_INTENT_MS = 80;

/**
 * Whether a closed disclosure should lay out its content ahead of opening: once the user points at
 * it, or in an idle moment when it is one of the timeline's `recent` ones. It lets go of the content
 * when neither holds, so only a few closed disclosures ever keep theirs.
 */
export function useDisclosurePreload(recent: boolean) {
  const [intent, setIntent] = useState(false);
  const [idlePassed, setIdlePassed] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the browser's idle time before rendering content nobody has asked for yet
  useEffect(() => {
    if (!recent) return;
    const ready = () => startTransition(() => setIdlePassed(true));
    // Safari has no idle callback.
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(ready, 400);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(ready, { timeout: 2_000 });
    return () => window.cancelIdleCallback(idle);
  }, [recent]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the pending hover timer on unmount
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const begin = () => {
    window.clearTimeout(hoverTimer.current);
    setIntent(true);
  };
  return {
    preload: intent || (recent && idlePassed),
    intentProps: {
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType !== "mouse") return;
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = window.setTimeout(
          () => startTransition(() => setIntent(true)),
          HOVER_INTENT_MS,
        );
      },
      onPointerLeave: (event: PointerEvent<HTMLElement>) => {
        window.clearTimeout(hoverTimer.current);
        if (!event.currentTarget.contains(document.activeElement)) setIntent(false);
      },
      // The press comes before the click that opens, which leaves time to render in between.
      onPointerDown: begin,
      onFocus: begin,
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIntent(false);
      },
    },
  };
}
