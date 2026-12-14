import { animationDuration } from "~/animationSpeed";
import { isMicroMotionActive } from "./microMotion";

const EASE_DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";
const ACTIVE_SLIDE_MS = 240;
const HOVER_GLIDE_MS = 140;
const HOVER_FADE_MS = 120;

function createMarker(): HTMLSpanElement {
  const marker = document.createElement("span");
  marker.setAttribute("aria-hidden", "true");
  marker.style.position = "absolute";
  marker.style.left = "0px";
  marker.style.top = "0px";
  marker.style.pointerEvents = "none";
  return marker;
}

// Cancels running colour transitions so reads see settled values and writes land at once.
function setWithoutTransition(element: HTMLElement, apply: () => void) {
  const previous = element.style.transition;
  element.style.transition = "none";
  apply();
  void getComputedStyle(element).backgroundColor;
  element.style.transition = previous;
}

type ActiveMarkerOptions = {
  readonly duration?: number;
  /** Draw the marker inside the observed container, below its items, so it can cross groups. */
  readonly layered?: boolean;
};

function slideActiveMarker(
  from: HTMLElement,
  to: HTMLElement,
  duration: number,
  layer: HTMLElement | null,
): Animation | null {
  const parent = layer ?? to.parentElement;
  if (!parent || (!layer && from.parentElement !== parent)) return null;
  const fromRect = from.getBoundingClientRect();
  const toRect = to.getBoundingClientRect();
  if (fromRect.width === 0 || toRect.width === 0) return null;

  setWithoutTransition(from, () => {});
  const marker = createMarker();
  if (layer) marker.style.zIndex = "-1";
  marker.style.width = `${toRect.width}px`;
  marker.style.height = `${toRect.height}px`;
  setWithoutTransition(to, () => {
    const look = getComputedStyle(to);
    marker.style.borderRadius = look.borderRadius;
    marker.style.backgroundColor = look.backgroundColor;
    marker.style.boxShadow = look.boxShadow;
    to.style.setProperty("background-color", "transparent", "important");
    to.style.setProperty("box-shadow", "none", "important");
  });
  parent.prepend(marker);
  const origin = marker.getBoundingClientRect();
  marker.style.left = `${toRect.left - origin.left}px`;
  marker.style.top = `${toRect.top - origin.top}px`;
  const animation = marker.animate(
    [
      {
        translate: `${fromRect.left - toRect.left}px ${fromRect.top - toRect.top}px`,
        width: `${fromRect.width}px`,
      },
      { translate: "0px 0px", width: `${toRect.width}px` },
    ],
    { duration, easing: EASE_DRAWER },
  );
  const settle = () => {
    marker.remove();
    setWithoutTransition(to, () => {
      to.style.removeProperty("background-color");
      to.style.removeProperty("box-shadow");
    });
  };
  animation.addEventListener("finish", settle, { once: true });
  animation.addEventListener("cancel", settle, { once: true });
  return animation;
}

/**
 * Slides a copy of the active item's background from the previously active sibling whenever
 * `attribute` moves between two items inside `container`. The items keep their own styling at rest.
 * A `layered` container must be a positioned, isolated stacking context.
 */
export function observeActiveMarker(
  container: HTMLElement,
  attribute: string,
  isActive: (value: string | null) => boolean,
  { duration = ACTIVE_SLIDE_MS, layered = false }: ActiveMarkerOptions = {},
): () => void {
  let running: Animation | null = null;
  const observer = new MutationObserver((records) => {
    const previousValues = new Map<HTMLElement, string | null>();
    for (const record of records) {
      if (record.target instanceof HTMLElement && !previousValues.has(record.target)) {
        previousValues.set(record.target, record.oldValue);
      }
    }
    const lost: HTMLElement[] = [];
    const gained: HTMLElement[] = [];
    for (const [element, previous] of previousValues) {
      const was = isActive(previous);
      const is = isActive(element.getAttribute(attribute));
      if (was && !is) lost.push(element);
      if (!was && is) gained.push(element);
    }
    const [from] = lost;
    const [to] = gained;
    if (lost.length !== 1 || gained.length !== 1 || !from || !to) return;
    if (!from.isConnected || !isMicroMotionActive()) return;
    running?.cancel();
    running = slideActiveMarker(
      from,
      to,
      animationDuration("micro", duration),
      layered ? container : null,
    );
  });
  observer.observe(container, {
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [attribute],
  });
  return () => {
    observer.disconnect();
    running?.cancel();
  };
}

/**
 * One highlight that glides between the rows matching `rowSelector` as a mouse or pen moves over
 * `container`. The container must be a positioned, isolated stacking context and should hide the
 * rows' own hover background while micro-animations are on.
 */
export function attachHoverMarker(
  container: HTMLElement,
  rowSelector: string,
  markerClassName: string,
): () => void {
  let marker: HTMLSpanElement | null = null;
  let visible = false;
  let currentRow: HTMLElement | null = null;
  let snapNext = false;

  const hide = (instant: boolean) => {
    if (!marker || !visible) return;
    visible = false;
    const current = marker;
    if (instant) {
      setWithoutTransition(current, () => {
        current.style.opacity = "0";
      });
    } else {
      current.style.opacity = "0";
    }
  };

  const show = (row: HTMLElement) => {
    currentRow = row;
    if (!marker) {
      marker = createMarker();
      marker.className = markerClassName;
      marker.style.zIndex = "-1";
      marker.style.opacity = "0";
      marker.style.transition = `translate calc(${HOVER_GLIDE_MS}ms / var(--micro-motion-speed, 1)) ${EASE_DRAWER}, opacity calc(${HOVER_FADE_MS}ms / var(--micro-motion-speed, 1))`;
      container.prepend(marker);
    }
    const current = marker;
    const rowRect = row.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const place = () => {
      current.style.width = `${rowRect.width}px`;
      current.style.height = `${rowRect.height}px`;
      current.style.borderRadius = getComputedStyle(row).borderRadius;
      current.style.translate = `${rowRect.left - containerRect.left}px ${rowRect.top - containerRect.top}px`;
    };
    if (visible && !snapNext) place();
    else setWithoutTransition(current, place);
    snapNext = false;
    visible = true;
    current.style.opacity = "1";
  };

  // Chromium moves hover after a scroll or layout change with boundary events but no pointermove.
  const handlePointer = (event: PointerEvent) => {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>(rowSelector);
    if (!row || !container.contains(row)) {
      // Gaps between rows keep the marker; anything that holds no rows, such as a heading, hides it.
      if (visible && !event.target.querySelector(rowSelector)) hide(false);
      return;
    }
    if (event.pointerType === "touch" || event.buttons !== 0 || !isMicroMotionActive()) {
      hide(true);
      return;
    }
    if (visible && row === currentRow) return;
    show(row);
  };
  // The marker scrolls with the rows, so it stays on its row and snaps to the next one hover reaches.
  const handleWheel = () => {
    snapNext = true;
  };
  const handleHide = () => hide(true);
  const handlePointerLeave = () => hide(false);

  container.addEventListener("pointerover", handlePointer);
  container.addEventListener("pointermove", handlePointer);
  container.addEventListener("wheel", handleWheel, { passive: true });
  container.addEventListener("pointerdown", handleHide);
  container.addEventListener("keydown", handleHide);
  container.addEventListener("pointerleave", handlePointerLeave);
  return () => {
    container.removeEventListener("pointerover", handlePointer);
    container.removeEventListener("pointermove", handlePointer);
    container.removeEventListener("wheel", handleWheel);
    container.removeEventListener("pointerdown", handleHide);
    container.removeEventListener("keydown", handleHide);
    container.removeEventListener("pointerleave", handlePointerLeave);
    marker?.remove();
  };
}
