import { useSmoothScrollbarActive } from "~/hooks/useMicroMotionActive";
import { observeResize } from "~/lib/observeResize";

import { forwardWheelToTimeline } from "./chat/timelineMinimapWheel";

const MIN_THUMB_HEIGHT = 26;
const TRACK_PAGE_FRACTION = 0.875;

interface ThumbGeometry {
  readonly top: number;
  readonly height: number;
  readonly maxScroll: number;
  readonly travel: number;
}

function thumbGeometry(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): ThumbGeometry | null {
  const maxScroll = scrollHeight - clientHeight;
  if (maxScroll < 1 || clientHeight <= 0) return null;
  const height = Math.min(
    clientHeight,
    Math.max(MIN_THUMB_HEIGHT, (clientHeight * clientHeight) / scrollHeight),
  );
  const travel = clientHeight - height;
  const progress = Math.min(Math.max(scrollTop / maxScroll, 0), 1);
  return { top: progress * travel, height, maxScroll, travel };
}

function attachSmoothScrollbar(
  track: HTMLDivElement,
  scrollElement: HTMLElement,
  onPress: (() => void) | undefined,
) {
  const thumb = track.firstElementChild;
  if (!(thumb instanceof HTMLElement)) return;
  let frame = 0;
  let lastScrollTop: number | null = null;
  let written = { top: Number.NaN, height: Number.NaN, snap: false, hidden: true };
  let drag: { pointerId: number; startY: number; startTop: number } | null = null;

  const write = (geometry: ThumbGeometry | null, snap: boolean) => {
    const hidden = geometry === null;
    if (hidden !== written.hidden) thumb.hidden = hidden;
    if (geometry === null) {
      written = { ...written, hidden };
      return;
    }
    if (snap !== written.snap) thumb.toggleAttribute("data-snap", snap);
    if (geometry.top !== written.top) thumb.style.transform = `translateY(${geometry.top}px)`;
    if (geometry.height !== written.height) thumb.style.height = `${geometry.height}px`;
    written = { top: geometry.top, height: geometry.height, snap, hidden };
  };

  // One read of the three metrics per frame; far jumps (restores, End, history loads) do not sweep the track.
  const update = () => {
    frame = 0;
    const { scrollTop, scrollHeight, clientHeight } = scrollElement;
    const geometry = thumbGeometry(scrollTop, scrollHeight, clientHeight);
    const snap =
      written.hidden ||
      drag !== null ||
      lastScrollTop === null ||
      Math.abs(scrollTop - lastScrollTop) > clientHeight;
    lastScrollTop = geometry === null ? null : scrollTop;
    write(geometry, snap);
  };
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(update);
  };

  const stopObservingResize = observeResize(scrollElement, schedule);
  // Virtualizers size their content with inline styles. Observing that content for resizes would
  // leave RO notifications undelivered whenever their own observers resize rows.
  const contentObserver = new MutationObserver(() => {
    observeContent();
    schedule();
  });
  const observeContent = () => {
    contentObserver.observe(scrollElement, { childList: true });
    for (const child of scrollElement.children) {
      contentObserver.observe(child, { attributes: true, attributeFilter: ["style"] });
    }
  };
  observeContent();
  scrollElement.addEventListener("scroll", schedule, { passive: true });
  scrollElement.setAttribute("data-smooth-scrollbar-host", "");

  const endDrag = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    drag = null;
    track.removeAttribute("data-dragging");
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || written.hidden || drag !== null) return;
    event.preventDefault();
    onPress?.();
    if (event.target === thumb) {
      drag = { pointerId: event.pointerId, startY: event.clientY, startTop: written.top };
      thumb.setPointerCapture(event.pointerId);
      track.setAttribute("data-dragging", "");
      return;
    }
    const pointerY = event.clientY - track.getBoundingClientRect().top;
    const direction = pointerY < written.top ? -1 : 1;
    scrollElement.scrollBy({
      top: direction * scrollElement.clientHeight * TRACK_PAGE_FRACTION,
      behavior: "smooth",
    });
  };
  const onPointerMove = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { scrollHeight, clientHeight } = scrollElement;
    const current = thumbGeometry(0, scrollHeight, clientHeight);
    if (current === null || current.travel <= 0) return;
    const top = Math.min(Math.max(drag.startTop + event.clientY - drag.startY, 0), current.travel);
    const scrollTop = (top / current.travel) * current.maxScroll;
    scrollElement.scrollTop = scrollTop;
    lastScrollTop = scrollTop;
    write({ ...current, top }, true);
  };
  const onWheel = (event: WheelEvent) => forwardWheelToTimeline(event, scrollElement);

  track.addEventListener("pointerdown", onPointerDown);
  thumb.addEventListener("pointermove", onPointerMove);
  thumb.addEventListener("pointerup", endDrag);
  thumb.addEventListener("pointercancel", endDrag);
  thumb.addEventListener("lostpointercapture", endDrag);
  track.addEventListener("wheel", onWheel, { passive: false });
  update();

  return () => {
    cancelAnimationFrame(frame);
    stopObservingResize();
    contentObserver.disconnect();
    scrollElement.removeEventListener("scroll", schedule);
    scrollElement.removeAttribute("data-smooth-scrollbar-host");
    track.removeEventListener("pointerdown", onPointerDown);
    thumb.removeEventListener("pointermove", onPointerMove);
    thumb.removeEventListener("pointerup", endDrag);
    thumb.removeEventListener("pointercancel", endDrag);
    thumb.removeEventListener("lostpointercapture", endDrag);
    track.removeEventListener("wheel", onWheel);
  };
}

/**
 * Draws the thumb of a native vertical scrollbar over its reserved lane so it glides to each new
 * position. Place it in a positioned parent whose box matches `scrollElement`. `settling` snaps
 * the thumb while the owner positions the list itself; `onPress` stands in for the scroll
 * element's own pointerdown, which a press on the native scrollbar used to fire.
 */
export function SmoothScrollbar({
  scrollElement,
  settling = false,
  onPress,
}: {
  scrollElement: HTMLElement | null;
  settling?: boolean;
  onPress?: () => void;
}) {
  const active = useSmoothScrollbarActive();
  if (!active || scrollElement === null) return null;
  return (
    <div
      aria-hidden
      className="group/smooth-scrollbar absolute inset-y-0 end-0 z-10 w-(--app-scrollbar-width)"
      data-settling={settling ? "" : undefined}
      data-slot="smooth-scrollbar"
      ref={(track) => (track ? attachSmoothScrollbar(track, scrollElement, onPress) : undefined)}
    >
      <div
        hidden
        className="absolute inset-x-0 top-0 rounded-full bg-(--app-scrollbar-thumb) transition-[transform,height] scrollbar-duration-180 ease-out hover:bg-(--app-scrollbar-thumb-hover) data-snap:transition-none group-data-dragging/smooth-scrollbar:bg-(--app-scrollbar-thumb-hover) group-data-settling/smooth-scrollbar:transition-none"
      />
    </div>
  );
}
