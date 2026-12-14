import { animationDuration } from "~/animationSpeed";
import { isMicroMotionActive } from "./microMotion";

const DRAWER_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

const enterKeyframes: Keyframe[] = [
  { opacity: 0, scale: "0.92" },
  { opacity: 1, scale: "1" },
];

function microTiming(milliseconds: number, easing: string) {
  return {
    get duration() {
      return animationDuration("micro", milliseconds);
    },
    easing,
  };
}

export const MICRO_LIST_MOTION = {
  move: microTiming(220, DRAWER_EASING),
  enter: microTiming(180, "ease-out"),
  exit: microTiming(140, "ease-in"),
  enterKeyframes,
  exitKeyframes: enterKeyframes.toReversed(),
  maxChangedItems: 6,
  maxReorderedItems: 3,
};

/** Items that left their relative order: the count minus the longest subsequence still in order. */
export function countReorderedItems(previousIndexes: readonly number[]): number {
  const tails: number[] = [];
  for (const index of previousIndexes) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tails[middle]! < index) low = middle + 1;
      else high = middle;
    }
    tails[low] = index;
  }
  return previousIndexes.length - tails.length;
}

function progress(animation: Animation) {
  return animation.playState === "finished"
    ? 1
    : (animation.effect?.getComputedTiming().progress ?? 0);
}

type ItemBox = { left: number; top: number; width: number; height: number };

const SCOPE_ATTRIBUTE = "data-micro-list-scope";
const shownScopes = new Set<string>();

/** Marks a scope, such as one draft, as on screen. Returns the function that clears the mark. */
export function markMicroListScopeShown(scope: string) {
  shownScopes.add(scope);
  return () => {
    shownScopes.delete(scope);
  };
}

/**
 * FLIP for a small keyed row of items. The container must be their offset parent and a stacking
 * context (`micro:relative micro:isolate`), so a leaving item fades beneath the ones closing the gap.
 */
export function createMicroListFlip(container: HTMLElement) {
  let boxes: Map<HTMLElement, ItemBox> | null = null;
  let width: number | null = null;
  let layoutKey: string | null = null;
  let scope = container.getAttribute(SCOPE_ATTRIBUTE);
  // A row that mounts while its scope is already on screen was just filled by the user, so its
  // first items enter. A row that arrives together with its scope is restored content and stays still.
  let enterOnFirstUpdate = scope !== null && shownScopes.has(scope);
  const moving = new Map<HTMLElement, { animation: Animation; dx: number; dy: number }>();
  const leaving = new Map<HTMLElement, Animation>();

  const remaining = (node: HTMLElement) => {
    const run = moving.get(node);
    if (!run) return { dx: 0, dy: 0 };
    const left = 1 - progress(run.animation);
    return { dx: run.dx * left, dy: run.dy * left };
  };
  const reset = () => {
    for (const run of moving.values()) run.animation.cancel();
    moving.clear();
    for (const [node, animation] of leaving) {
      animation.cancel();
      node.remove();
    }
    leaving.clear();
    boxes = null;
    layoutKey = null;
  };
  const measure = () => {
    const next = new Map<HTMLElement, ItemBox>();
    for (const node of container.children) {
      if (!(node instanceof HTMLElement) || leaving.has(node)) continue;
      next.set(node, {
        left: node.offsetLeft,
        top: node.offsetTop,
        width: node.offsetWidth,
        height: node.offsetHeight,
      });
    }
    return next;
  };
  const leave = (node: HTMLElement, box: ItemBox) => {
    node.setAttribute("aria-hidden", "true");
    node.inert = true;
    Object.assign(node.style, {
      position: "absolute",
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      margin: "0",
      pointerEvents: "none",
      zIndex: "-1",
    });
    container.append(node);
    const animation = node.animate(MICRO_LIST_MOTION.exitKeyframes, MICRO_LIST_MOTION.exit);
    leaving.set(node, animation);
    animation.addEventListener(
      "finish",
      () => {
        node.remove();
        leaving.delete(node);
      },
      { once: true },
    );
  };

  return {
    /** Plays the motion from the last measured layout; a repeated key is a no-op. */
    update(nextLayoutKey: string) {
      if (nextLayoutKey === layoutKey) return;
      layoutKey = nextLayoutKey;
      const nextScope = container.getAttribute(SCOPE_ATTRIBUTE);
      const scopeChanged = nextScope !== scope;
      scope = nextScope;
      const enterAll = enterOnFirstUpdate && !scopeChanged;
      enterOnFirstUpdate = false;
      if (scopeChanged) {
        reset();
        layoutKey = nextLayoutKey;
      }
      if (
        !isMicroMotionActive() ||
        container.getClientRects().length === 0 ||
        (container.firstElementChild instanceof HTMLElement &&
          container.firstElementChild.offsetParent !== container)
      ) {
        reset();
        return;
      }
      const previous = boxes ?? (enterAll ? new Map<HTMLElement, ItemBox>() : null);
      const next = measure();
      const nextWidth = container.clientWidth;
      boxes = next;
      const widthChanged = width !== null && nextWidth !== width;
      width = nextWidth;
      if (previous === null || widthChanged || scopeChanged) return;
      const previousOrder = [...previous.keys()];
      const retainedIndexes: number[] = [];
      let changed = 0;
      for (const node of next.keys()) {
        const index = previousOrder.indexOf(node);
        if (index === -1) changed++;
        else retainedIndexes.push(index);
      }
      for (const node of previous.keys()) if (!next.has(node)) changed++;
      if (
        changed > MICRO_LIST_MOTION.maxChangedItems ||
        countReorderedItems(retainedIndexes) > MICRO_LIST_MOTION.maxReorderedItems
      ) {
        for (const run of moving.values()) run.animation.cancel();
        moving.clear();
        return;
      }
      for (const [node, box] of previous) {
        if (!next.has(node) && !node.isConnected && box.width > 0) leave(node, box);
      }
      for (const [node, box] of next) {
        if (node.getAttribute("aria-hidden") === "true") continue;
        const before = previous.get(node);
        if (!before) {
          if (node.getAnimations().length === 0) {
            node.animate(MICRO_LIST_MOTION.enterKeyframes, MICRO_LIST_MOTION.enter);
          }
          continue;
        }
        const carried = remaining(node);
        const dx = before.left + carried.dx - box.left;
        const dy = before.top + carried.dy - box.top;
        moving.get(node)?.animation.cancel();
        moving.delete(node);
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        const animation = node.animate(
          [{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }],
          MICRO_LIST_MOTION.move,
        );
        moving.set(node, { animation, dx, dy });
        animation.addEventListener(
          "finish",
          () => {
            if (moving.get(node)?.animation === animation) moving.delete(node);
          },
          { once: true },
        );
      }
    },
    dispose: reset,
  };
}
