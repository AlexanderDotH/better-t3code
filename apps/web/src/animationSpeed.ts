import type { AnimationCategory } from "@t3tools/contracts";

// Imperative animations sample the same multiplier as CSS once, when playback starts.
export function animationSpeed(category: AnimationCategory): number {
  if (typeof document === "undefined") return 1;
  const speed = Number(
    document.documentElement?.style?.getPropertyValue?.(`--${category}-motion-speed`),
  );
  return speed > 0 && Number.isFinite(speed) ? speed : 1;
}

export function animationDuration(category: AnimationCategory, milliseconds: number): number {
  return milliseconds / animationSpeed(category);
}
