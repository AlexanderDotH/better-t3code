import { useEffect } from "react";

import { useBetterT3DeviceFeature } from "./hooks/useBetterT3Feature";
import { LARGE_MOTION_ROOT_ATTRIBUTE } from "./largeMotion";
import { MICRO_MOTION_ROOT_ATTRIBUTE } from "./microMotion";
import { SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE } from "./smoothScrollbar";

function useRootFlag(attribute: string, enabled: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mirrors the setting onto <html>, where CSS for portaled popups and imperative animations read it.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute(attribute, String(enabled));
    return () => root.removeAttribute(attribute);
  }, [attribute, enabled]);
}

export function MicroMotionRootSync() {
  useRootFlag(MICRO_MOTION_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.microAnimations"));
  useRootFlag(LARGE_MOTION_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.largeTransitions"));
  useRootFlag(SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.smoothScrollbar"));
  return null;
}
