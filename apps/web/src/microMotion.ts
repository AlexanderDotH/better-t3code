export const MICRO_MOTION_ROOT_ATTRIBUTE = "data-micro-motion";

// Imperative animations read the root flag when they run, so the setting changes without re-rendering their owners.
export function isMicroMotionActive(): boolean {
  if (typeof document === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    document.documentElement.getAttribute(MICRO_MOTION_ROOT_ATTRIBUTE) === "true" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
