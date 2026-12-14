import { animationDuration } from "~/animationSpeed";
import { isMicroMotionActive } from "~/microMotion";

const DRAWER_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

// Survives row remounts, so a completion plays once per client session and never on first sight.
const shownCompletionByThread = new Map<string, string | null>();

/** Records the run completion a row shows and reports whether it is new since the row was last seen. */
export function noteThreadCompletion(threadKey: string, completedAt: string | null): boolean {
  const known = shownCompletionByThread.has(threadKey);
  const previous = shownCompletionByThread.get(threadKey);
  shownCompletionByThread.set(threadKey, completedAt);
  return known && completedAt !== null && previous !== completedAt;
}

export function playThreadDoneMoment(icon: SVGSVGElement) {
  if (!isMicroMotionActive() || icon.getClientRects().length === 0) return;
  const host = icon.closest<HTMLElement>("[data-sidebar-row]") ?? icon.parentElement;
  if (host === null) return;
  const iconBox = icon.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.setAttribute("aria-hidden", "true");
  Object.assign(ring.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: `${iconBox.width}px`,
    height: `${iconBox.height}px`,
    boxSizing: "border-box",
    borderRadius: "9999px",
    border: "1.5px solid currentColor",
    color: getComputedStyle(icon).color,
    pointerEvents: "none",
    opacity: "0",
  });
  host.append(ring);
  const origin = ring.getBoundingClientRect();
  ring.style.left = `${iconBox.left - origin.left}px`;
  ring.style.top = `${iconBox.top - origin.top}px`;
  const ping = ring.animate(
    [
      { opacity: 0.6, scale: "0.8" },
      { opacity: 0, scale: "1.8" },
    ],
    { duration: animationDuration("micro", 520), easing: "ease-out" },
  );
  const removeRing = () => ring.remove();
  ping.addEventListener("finish", removeRing, { once: true });
  ping.addEventListener("cancel", removeRing, { once: true });
  icon.animate([{ scale: "1" }, { scale: "1.25", offset: 0.4 }, { scale: "1" }], {
    duration: animationDuration("micro", 240),
    easing: DRAWER_EASING,
  });
}
