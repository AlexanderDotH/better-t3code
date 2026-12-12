import { useEffect } from "react";

const ROW_SELECTOR = "[data-timeline-row-id]";

function rowOf(node: EventTarget | null) {
  return node instanceof Element ? node.closest(ROW_SELECTOR) : null;
}

/**
 * Marks the timeline with `data-pointer-resting` while its content has moved a different row
 * under a mouse that has not moved, so hover-only message details wait for real movement.
 * Chromium re-targets hover after a scroll or layout change with boundary events at the
 * unchanged position and no pointermove; a real move sends both, with new coordinates.
 */
export function useTimelineRestingPointer(viewport: HTMLElement | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Owns pointer listeners and the resting marker for the mounted viewport.
  useEffect(() => {
    if (!viewport) return;
    // Unknown until the first move, so content that mounts under the pointer counts as moved.
    let x = Number.NaN;
    let y = Number.NaN;
    let resting = false;
    const setResting = (next: boolean) => {
      if (next === resting) return;
      resting = next;
      viewport.toggleAttribute("data-pointer-resting", next);
    };
    const move = (event: PointerEvent) => {
      if (event.clientX === x && event.clientY === y) return;
      x = event.clientX;
      y = event.clientY;
      setResting(false);
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || resting) return;
      const stationary = Number.isNaN(x) || (event.clientX === x && event.clientY === y);
      if (stationary && rowOf(event.target) !== rowOf(event.relatedTarget)) setResting(true);
    };
    const options = { capture: true, passive: true };
    // Window-wide, so a pointer resting over the composer still has a known position.
    window.addEventListener("pointermove", move, options);
    viewport.addEventListener("pointerover", over, options);
    return () => {
      window.removeEventListener("pointermove", move, options);
      viewport.removeEventListener("pointerover", over, options);
      viewport.removeAttribute("data-pointer-resting");
    };
  }, [viewport]);
}
