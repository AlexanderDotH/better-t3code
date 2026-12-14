import { animationDuration } from "~/animationSpeed";
import { flushSync } from "react-dom";

import { isLargeMotionActive } from "./largeMotion";

export type ThemeRevealOrigin = { x: number; y: number };

const THEME_REVEAL_ROOT_ATTRIBUTE = "data-theme-reveal";
const MIN_VIEWPORT_WIDTH = 640;
const DURATION_MS = 400;

// "pending" until the transition calls back: setters made in the same action join that update.
let phase: "idle" | "pending" | "running" = "idle";

export function centerOfViewport(): ThemeRevealOrigin {
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

export function originOfPointer(event: { clientX: number; clientY: number; detail: number }) {
  // Keyboard activation reports no position (detail 0); reveal from the centre instead.
  return event.detail === 0 ? centerOfViewport() : { x: event.clientX, y: event.clientY };
}

/** Runs `apply` inside a view transition that reveals the new theme from `origin`; false when it did not. */
export function revealThemeChange(apply: () => void, origin: ThemeRevealOrigin | undefined) {
  if (phase === "pending") return true;
  if (phase === "running" || origin === undefined || !canReveal()) return false;
  const root = document.documentElement;
  phase = "pending";
  root.setAttribute(THEME_REVEAL_ROOT_ATTRIBUTE, "true");
  const transition = document.startViewTransition(() => {
    phase = "running";
    flushSync(apply);
  });
  const width = window.innerWidth;
  const height = window.innerHeight;
  const radius = Math.hypot(
    Math.max(origin.x, width - origin.x),
    Math.max(origin.y, height - origin.y),
  );
  const at = `at ${origin.x}px ${origin.y}px`;
  transition.ready.then(
    () => {
      root.animate(
        { clipPath: [`circle(0px ${at})`, `circle(${radius}px ${at})`] },
        {
          duration: animationDuration("large", DURATION_MS),
          easing: "cubic-bezier(0.4, 0, 0.2, 1)",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    },
    () => undefined,
  );
  void transition.finished
    .catch(() => undefined)
    .finally(() => {
      phase = "idle";
      root.removeAttribute(THEME_REVEAL_ROOT_ATTRIBUTE);
    });
  return true;
}

function canReveal() {
  const root = document.documentElement;
  return (
    typeof document.startViewTransition === "function" &&
    Reflect.get(document, "activeViewTransition") == null &&
    isLargeMotionActive() &&
    window.innerWidth >= MIN_VIEWPORT_WIDTH &&
    !root.hasAttribute("data-mobile-composer-route-transition")
  );
}
