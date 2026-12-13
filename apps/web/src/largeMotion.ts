export const LARGE_MOTION_ROOT_ATTRIBUTE = "data-large-motion";

// Imperative transitions read the root flag when they start, so the setting changes without re-rendering their owners.
export function isLargeMotionActive(): boolean {
  if (typeof document === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    document.documentElement.getAttribute(LARGE_MOTION_ROOT_ATTRIBUTE) === "true" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
