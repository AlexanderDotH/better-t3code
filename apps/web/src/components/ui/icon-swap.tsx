import { animationDuration } from "~/animationSpeed";
import { useRef, type ReactNode } from "react";

import { isMicroMotionActive } from "~/microMotion";

// Important: Better T3 chat rows set a `transition` shorthand on their chevrons with higher specificity.
export const DISCLOSURE_CHEVRON_MOTION_CLASS =
  "micro:transition-[rotate]! micro:micro-duration-160! micro:ease-drawer!";

/** Animates the icon in when `swapKey` changes; the first render and remounts stay still. */
export function IconSwap({ swapKey, children }: { swapKey: string; children: ReactNode }) {
  const shownKeyRef = useRef<string | null>(null);
  const animateSwap = (node: HTMLSpanElement | null) => {
    if (node === null) return;
    const previousKey = shownKeyRef.current;
    shownKeyRef.current = swapKey;
    const icon = node.firstElementChild;
    if (previousKey === null || previousKey === swapKey || !icon || !isMicroMotionActive()) return;
    icon.animate([{ opacity: 0, offset: 0 }], {
      duration: animationDuration("micro", 140),
      easing: "ease-out",
    });
    icon.animate([{ scale: 0.5, rotate: "-60deg", offset: 0 }], {
      duration: animationDuration("micro", 200),
      easing: "cubic-bezier(0.3, 1.3, 0.5, 1)",
    });
  };
  return (
    <span className="contents" ref={animateSwap}>
      {children}
    </span>
  );
}
