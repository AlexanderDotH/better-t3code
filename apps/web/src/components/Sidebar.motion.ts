import { countReorderedItems, MICRO_LIST_MOTION } from "../microListMotion";
import { isMicroMotionActive } from "../microMotion";

const motionTiming = { duration: 150, easing: "ease-out" };
const rowTravel = (height: number) => Math.min(height, 40);
// Fades clone removed rows and animate clones and entries; intervening layout reads force reflows.
const MAX_FADED_ROWS_PER_UPDATE = 40;

type RowPosition = { top: number; left: number; width: number; height: number };

function progress(animation: Animation) {
  return animation.playState === "finished"
    ? 1
    : (animation.effect?.getComputedTiming().progress ?? 0);
}

/** Position the list so all direct children's offsetTop share an origin. */
export function createSidebarListMotion(parent: HTMLUListElement) {
  let positions: Map<HTMLElement, RowPosition> | null = null;
  let disposed = false;
  let micro = false;
  let listWidth = parent.offsetWidth;
  const reducedMotion = parent.ownerDocument.defaultView?.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );
  const running = new Map<HTMLElement, { animation: Animation; offset: number }>();
  const entering = new Map<HTMLElement, { animation: Animation; travel: number }>();
  const exiting = new Map<HTMLElement, Animation>();
  let released: { tops: Map<HTMLElement, number>; scrollTop: number } | null = null;
  const scroller = parent.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  const originalPaddingBottom = parent.style.paddingBottom;
  let releasePadding = 0;
  let scrollTop = scroller?.scrollTop ?? 0;
  const setReleasePadding = (padding: number) => {
    releasePadding = padding;
    parent.style.paddingBottom = padding > 0 ? `${padding}px` : originalPaddingBottom;
  };
  const trimReleasePadding = () => {
    if (!scroller || releasePadding === 0) return;
    const spare = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    if (spare > 0) setReleasePadding(Math.max(0, releasePadding - spare));
  };
  const trackScroll = () => {
    const nextTop = scroller?.scrollTop ?? 0;
    if (nextTop < scrollTop) trimReleasePadding();
    scrollTop = nextTop;
  };
  scroller?.addEventListener("scroll", trackScroll, { passive: true });

  const remainingOffset = (node: HTMLElement) => {
    const current = running.get(node);
    const run = current ? current.offset * (1 - progress(current.animation)) : 0;
    const entry = entering.get(node);
    const enter = entry ? entry.travel * (1 - progress(entry.animation)) : 0;
    return run + enter;
  };
  const clearFades = () => {
    for (const entry of entering.values()) entry.animation.cancel();
    for (const animation of exiting.values()) animation.cancel();
    for (const node of exiting.keys()) node.remove();
    entering.clear();
    exiting.clear();
  };
  const fadeOut = (node: HTMLElement, position: RowPosition, travel: number, shift: number) => {
    if (position.height === 0) return;
    const clone = node.cloneNode(true) as HTMLElement;
    for (const element of [clone, ...clone.querySelectorAll("*")]) {
      for (const attribute of Array.from(element.attributes)) {
        if (
          (attribute.name === "id" && element.namespaceURI !== "http://www.w3.org/2000/svg") ||
          attribute.name === "data-thread-item" ||
          attribute.name === "data-thread-selection-safe" ||
          attribute.name === "data-hover-surface" ||
          attribute.name === "data-testid"
        ) {
          element.removeAttribute(attribute.name);
        }
      }
    }
    clone.setAttribute("aria-hidden", "true");
    clone.inert = true;
    Object.assign(clone.style, {
      position: "absolute",
      top: `${position.top + remainingOffset(node) + shift}px`,
      left: `${position.left}px`,
      width: `${position.width}px`,
      height: `${position.height}px`,
      margin: "0",
      boxSizing: "border-box",
      contentVisibility: "visible",
      transform: "none",
      transition: "none",
      pointerEvents: "none",
    });
    parent.append(clone);
    const entry = entering.get(node);
    const entryProgress = entry ? progress(entry.animation) : 1;
    // The clone rides with its neighbours; fading in place would overlap the row sliding into the gap.
    const animation = clone.animate(
      [
        { opacity: entryProgress, transform: "translateY(0px)" },
        { opacity: 0, transform: `translateY(${travel}px)` },
      ],
      micro ? MICRO_LIST_MOTION.move : motionTiming,
    );
    exiting.set(clone, animation);
    animation.addEventListener(
      "finish",
      () => {
        clone.remove();
        exiting.delete(clone);
      },
      { once: true },
    );
  };

  const visibleRange = () => {
    if (scroller === null) return { top: -Infinity, bottom: Infinity };
    const top = scroller.getBoundingClientRect().top - parent.getBoundingClientRect().top;
    return { top, bottom: top + scroller.clientHeight };
  };
  type VisibleRange = ReturnType<typeof visibleRange>;
  const isVisible = (position: RowPosition | undefined, range: VisibleRange) =>
    position !== undefined &&
    position.height > 0 &&
    position.top + position.height > range.top &&
    position.top < range.bottom;
  // Micro-animations play only for a few visible rows changing at once; bursts, resizes and
  // re-sorts of many rows keep the instant layout. A fold pass opens or closes part of the list on
  // the user's request, one deliberate change however many rows it reveals.
  const microPassIsCalm = (
    previous: Map<HTMLElement, RowPosition>,
    next: Map<HTMLElement, RowPosition>,
    range: VisibleRange,
    nextListWidth: number,
    fold: boolean,
  ) => {
    if (nextListWidth !== listWidth) return false;
    if (parent.closest('[data-slot="sidebar"]')?.getAttribute("data-state") === "collapsed") {
      return false;
    }
    if (fold) return true;
    const previousIndex = new Map([...previous.keys()].map((node, index) => [node, index]));
    const retainedIndexes: number[] = [];
    let changed = 0;
    for (const [node, position] of next) {
      const index = previousIndex.get(node);
      const before = previous.get(node);
      if (index === undefined) {
        if (isVisible(position, range)) changed++;
      } else if (isVisible(position, range) || isVisible(before, range)) {
        retainedIndexes.push(index);
      }
    }
    for (const [node, position] of previous) {
      if (!next.has(node) && isVisible(position, range)) changed++;
    }
    return (
      changed <= MICRO_LIST_MOTION.maxChangedItems &&
      countReorderedItems(retainedIndexes) <= MICRO_LIST_MOTION.maxReorderedItems
    );
  };

  const cancel = (node: HTMLElement) => {
    running.get(node)?.animation.cancel();
    running.delete(node);
  };
  const suspend = () => {
    for (const node of running.keys()) cancel(node);
    clearFades();
    positions = null;
    released = null;
  };
  const move = (node: HTMLElement, offset: number) => {
    cancel(node);
    const entry = entering.get(node);
    if (entry) entry.travel = 0;
    if (offset === 0 && !entry) return;
    const animation = micro
      ? node.animate([{ translate: `0 ${offset}px` }, { translate: "0 0" }], MICRO_LIST_MOTION.move)
      : node.animate(
          [{ transform: `translateY(${offset}px)` }, { transform: "translateY(0px)" }],
          motionTiming,
        );
    running.set(node, { animation, offset });
    animation.addEventListener(
      "finish",
      () => {
        if (running.get(node)?.animation === animation) running.delete(node);
      },
      { once: true },
    );
  };

  return {
    update(animate: boolean, pass?: { readonly fold?: boolean; readonly microOnly?: boolean }) {
      if (disposed) return;
      // A hidden list (the closed narrow sheet stays mounted) reports zero
      // offsets, which would make the first pass after it opens animate every row.
      if (parent.getClientRects().length === 0) {
        suspend();
        return;
      }
      micro = isMicroMotionActive();
      if (released !== null && scroller !== null) {
        // Removing drag-only overflow can clamp the viewport. Keep only the space the release
        // position needs; scrolling back up removes it without moving any visible row.
        const missing = released.scrollTop - (scroller.scrollHeight - scroller.clientHeight);
        if (missing > 0) setReleasePadding(releasePadding + missing);
        scroller.scrollTop = released.scrollTop;
      } else trimReleasePadding();
      const next = new Map(
        Array.from(parent.children)
          .filter((node): node is HTMLElement => node instanceof HTMLElement && !exiting.has(node))
          .map((node) => [
            node,
            {
              top: node.offsetTop,
              left: node.offsetLeft,
              width: node.offsetWidth,
              height: node.offsetHeight,
            },
          ]),
      );
      const nextListWidth = parent.offsetWidth;
      const visible = micro ? visibleRange() : null;
      // Micro-motion fades only rows on screen, so only those count against the cap.
      const fades = (position: RowPosition) =>
        visible === null ? position.height > 0 : isVisible(position, visible);
      let fadeCount = 0;
      if (positions !== null) {
        for (const [node, position] of positions) {
          if (!next.has(node) && fades(position)) fadeCount++;
        }
        for (const [node, position] of next) {
          if (!positions.has(node) && fades(position)) fadeCount++;
        }
      }
      const shouldAnimate =
        animate &&
        (micro || pass?.microOnly !== true) &&
        positions !== null &&
        !reducedMotion?.matches &&
        fadeCount <= MAX_FADED_ROWS_PER_UPDATE &&
        (!micro || microPassIsCalm(positions, next, visible!, nextListWidth, pass?.fold === true));
      listWidth = nextListWidth;
      // A removal near the bottom shrinks the list and the browser clamps scrollTop, moving
      // every row on screen; offsets include that shift so those rows slide instead of jump.
      let shift = 0;
      if (scroller !== null) {
        const max = scroller.scrollHeight - scroller.clientHeight;
        if (scrollTop > max && scroller.scrollTop >= max - 1)
          shift = scroller.scrollTop - scrollTop;
      }
      const movedDelta = new Map<HTMLElement, number>();
      const nextOrder = [...next.keys()];
      const oldOrder = positions === null ? [] : [...positions.keys()];
      const ridingDelta = (
        order: readonly HTMLElement[],
        index: number,
        retained: (node: HTMLElement) => boolean,
      ) => {
        for (let cursor = index - 1; cursor >= 0; cursor--) {
          const node = order[cursor]!;
          const delta = movedDelta.get(node);
          if (delta !== undefined) return delta;
          if (retained(node)) return remainingOffset(node);
        }
        return undefined;
      };
      if (!shouldAnimate) clearFades();
      else {
        for (const [node, position] of next) {
          const previousTop = positions!.get(node)?.top;
          if (previousTop === undefined || previousTop + shift === position.top) continue;
          movedDelta.set(node, previousTop + remainingOffset(node) - position.top + shift);
        }
        for (const [node, position] of positions!) {
          if (next.has(node)) continue;
          if (micro && !isVisible(position, visible!)) continue;
          const delta = ridingDelta(oldOrder, oldOrder.indexOf(node), (n) => next.has(n));
          fadeOut(node, position, delta === undefined ? rowTravel(position.height) : -delta, shift);
        }
      }
      for (const [node, entry] of entering) {
        if (!next.has(node)) {
          entry.animation.cancel();
          entering.delete(node);
        }
      }
      for (const node of running.keys()) {
        if (!shouldAnimate || !next.has(node)) cancel(node);
      }
      if (shouldAnimate) {
        for (const [index, node] of nextOrder.entries()) {
          const position = next.get(node)!;
          const previousTop = positions!.get(node)?.top;
          if (previousTop === undefined) {
            let animation: Animation | null = null;
            let travel = 0;
            if (position.height > 0 && (!micro || isVisible(position, visible!))) {
              const delta = ridingDelta(nextOrder, index, (n) => positions!.has(n));
              travel = delta === undefined ? -rowTravel(position.height) : delta;
              animation = node.animate(
                [
                  { opacity: 0, transform: `translateY(${travel}px)` },
                  { opacity: 1, transform: "translateY(0px)" },
                ],
                micro ? MICRO_LIST_MOTION.move : motionTiming,
              );
            }
            if (animation !== null) {
              const entry = { animation, travel };
              entering.set(node, entry);
              animation.addEventListener(
                "finish",
                () => {
                  if (entering.get(node) === entry) entering.delete(node);
                },
                { once: true },
              );
            }
            continue;
          }
          const delta = movedDelta.get(node);
          if (
            micro &&
            !isVisible(position, visible!) &&
            !isVisible(positions!.get(node), visible!)
          ) {
            continue;
          }
          // Computed progress includes easing; carry forward only our translation, never dnd-kit's
          // transforms.
          if (delta !== undefined) move(node, delta);
        }
      }
      if (released !== null) {
        if (!reducedMotion?.matches) {
          for (const [node, position] of next) {
            const top = released.tops.get(node);
            if (top !== undefined) move(node, top - position.top);
          }
        }
        released = null;
      }
      positions = next;
      if (scroller !== null) scrollTop = scroller.scrollTop;
    },
    release(labelHeight: number) {
      suspend();
      const offset = Math.min(labelHeight, scroller?.scrollTop ?? 0);
      const origin = parent.getBoundingClientRect().top + offset;
      released = {
        tops: new Map(
          Array.from(parent.children)
            .filter(
              (node): node is HTMLElement => node instanceof HTMLElement && !exiting.has(node),
            )
            .map((node) => [node, node.getBoundingClientRect().top - origin]),
        ),
        scrollTop: (scroller?.scrollTop ?? 0) - offset,
      };
    },
    suspend,
    dispose() {
      suspend();
      scroller?.removeEventListener("scroll", trackScroll);
      parent.style.paddingBottom = originalPaddingBottom;
      disposed = true;
    },
  };
}
