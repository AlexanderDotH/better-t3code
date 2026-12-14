import { observeActiveMarker } from "~/microMotionMarkers";

// Chromium re-snaps text after a scale at fractional zoom unless the popup keeps its layer while open.
export const MICRO_POPUP_MOTION_CLASS =
  "micro:will-change-[scale] micro:popup-enter micro:data-starting-style:scale-95 micro:data-starting-style:opacity-0 micro:data-ending-style:scale-95 micro:data-ending-style:opacity-0 micro:data-ending-style:popup-exit";

// For a frame that wraps the Popup: Base UI waits only for the Popup's own transitions before unmounting.
export const MICRO_POPUP_FRAME_MOTION_CLASS =
  "micro:will-change-[scale] micro:popup-enter micro:has-[>[data-starting-style]]:scale-95 micro:has-[>[data-starting-style]]:opacity-0 micro:has-[>[data-ending-style]]:scale-95 micro:has-[>[data-ending-style]]:opacity-0 micro:has-[>[data-ending-style]]:popup-exit";

export const MICRO_POPUP_FRAMED_CONTENT_MOTION_CLASS =
  "micro:data-ending-style:opacity-0 micro:data-ending-style:transition-opacity micro:data-ending-style:micro-duration-80 micro:data-ending-style:ease-in";

function isHighlightedValue(value: string | null): boolean {
  return value !== null;
}

// The list carries `micro:relative micro:isolate`, so the marker can sit below items in any group.
export function attachHighlightMarker(element: HTMLElement | null) {
  if (!element) return;
  return observeActiveMarker(element, "data-highlighted", isHighlightedValue, {
    duration: 140,
    layered: true,
  });
}
