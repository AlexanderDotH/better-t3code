export const SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE = "data-smooth-scrollbar";

// The overlay thumb replaces a styled ::-webkit-scrollbar, so it needs a fine pointer and that pseudo-element.
export function isSmoothScrollbarActive(): boolean {
  if (typeof document === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    document.documentElement.getAttribute(SMOOTH_SCROLLBAR_ROOT_ATTRIBUTE) === "true" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
    window.matchMedia("(pointer: fine)").matches &&
    CSS.supports("selector(::-webkit-scrollbar)")
  );
}
