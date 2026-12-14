import { animationDuration } from "~/animationSpeed";
import { useEffect, useState } from "react";

import { isMicroMotionActive } from "./microMotion";

/** Keeps a control mounted for its micro-animation exit; without micro-animations it unmounts at once. */
export function useMicroMotionPresence(
  visible: boolean,
  exitMs: number,
): { present: boolean; leaving: boolean } {
  const [shownVisible, setShownVisible] = useState(visible);
  const [leaving, setLeaving] = useState(false);
  if (visible !== shownVisible) {
    setShownVisible(visible);
    setLeaving(!visible && isMicroMotionActive());
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Unmount after the CSS exit transition; the timer is cleared on reappear or unmount.
  useEffect(() => {
    if (!leaving) return;
    const timeout = window.setTimeout(() => setLeaving(false), animationDuration("micro", exitMs));
    return () => window.clearTimeout(timeout);
  }, [exitMs, leaving]);

  return { present: visible || leaving, leaving };
}
