import { useEffect, useLayoutEffect } from "react";

import { useBetterT3DeviceFeature } from "./hooks/useBetterT3Feature";
import { useClientSettings } from "./hooks/useSettings";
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
  const speeds = useClientSettings((settings) => settings.animationSpeeds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Portals and imperative animations share these CSS properties with the settings previews.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    for (const [category, speed] of Object.entries(speeds)) {
      root.setProperty(`--${category}-motion-speed`, String(speed));
    }
    return () => {
      for (const category of Object.keys(speeds)) root.removeProperty(`--${category}-motion-speed`);
    };
  }, [speeds]);
  useRootFlag(MICRO_MOTION_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.microAnimations"));
  useRootFlag(LARGE_MOTION_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.largeTransitions"));
  useRootFlag(SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE, useBetterT3DeviceFeature("chat.smoothScrollbar"));
  return null;
}
