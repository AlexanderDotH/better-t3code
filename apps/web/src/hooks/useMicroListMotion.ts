import { useLayoutEffect, useRef, useState } from "react";

import { createMicroListFlip, markMicroListScopeShown } from "../microListMotion";

/** Declares that `scope` is on screen, so a row carrying it that fills up later animates its first item. */
export function useMicroListScope(scope: string) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the scope in the module registry that row refs read while they attach
  useLayoutEffect(() => markMicroListScopeShown(scope), [scope]);
}

/** Ref callback for a keyed row whose items pop in and slide closed under micro-animations. */
export function useMicroListMotion(layoutKey: string) {
  const flipRef = useRef<ReturnType<typeof createMicroListFlip> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the committed DOM to play the row's FLIP motion
  useLayoutEffect(() => {
    flipRef.current?.update(layoutKey);
  }, [layoutKey]);
  // A ref callback with a new identity would be detached on every render and drop the measured layout.
  const [attach] = useState(() => (node: HTMLElement | null) => {
    if (!node) return;
    const flip = createMicroListFlip(node);
    flipRef.current = flip;
    return () => {
      flip.dispose();
      if (flipRef.current === flip) flipRef.current = null;
    };
  });
  return attach;
}
