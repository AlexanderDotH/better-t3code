import { useSyncExternalStore } from "react";

import { isMicroMotionActive, MICRO_MOTION_ROOT_ATTRIBUTE } from "../microMotion";
import { isSmoothScrollbarActive, SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE } from "../smoothScrollbar";

const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (stopWatching === null && typeof window.matchMedia === "function") {
    const observer = new MutationObserver(notify);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [MICRO_MOTION_ROOT_ATTRIBUTE, SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE],
    });
    const queries = [
      window.matchMedia("(prefers-reduced-motion: reduce)"),
      window.matchMedia("(pointer: fine)"),
    ];
    for (const query of queries) query.addEventListener("change", notify);
    stopWatching = () => {
      observer.disconnect();
      for (const query of queries) query.removeEventListener("change", notify);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
  };
}

/** Renders that differ under micro-animations re-render when the root flag or motion preference changes. */
export function useMicroMotionActive(): boolean {
  return useSyncExternalStore(subscribe, isMicroMotionActive, () => false);
}

export function useSmoothScrollbarActive(): boolean {
  return useSyncExternalStore(subscribe, isSmoothScrollbarActive, () => false);
}
