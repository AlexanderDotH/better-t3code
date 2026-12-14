// The `ease-drawer` curve.
const DRAWER_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

const INHERITED_TEXT_PROPERTIES = [
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "text-align",
  "white-space",
  "overflow-wrap",
  "word-break",
] as const;

/** A copy of `source` without ids, sized like it, that keeps the text styles it inherited from its ancestors. */
export function createFlightGhost(source: HTMLElement): HTMLElement {
  const ghost = source.cloneNode(true) as HTMLElement;
  for (const element of [ghost, ...ghost.querySelectorAll<HTMLElement>("[id], [data-testid]")]) {
    element.removeAttribute("id");
    element.removeAttribute("data-testid");
  }
  const computed = getComputedStyle(source);
  for (const property of INHERITED_TEXT_PROPERTIES) {
    ghost.style.setProperty(property, computed.getPropertyValue(property));
  }
  const bounds = source.getBoundingClientRect();
  Object.assign(ghost.style, {
    boxSizing: "border-box",
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
    transform: "none",
    transition: "none",
    animation: "none",
  });
  return ghost;
}

export interface GhostFlightOptions {
  /** Visual copy to move. It becomes a fixed, inert layer on <body> and is removed when the flight ends. */
  readonly ghost: HTMLElement;
  /** Start position, or null for a self-animated ghost that only needs destination corrections. */
  readonly from: { readonly x: number; readonly y: number } | null;
  /** Current viewport rectangle of the target, read every frame because it may move. Null aborts. */
  readonly getTarget: () => DOMRect | null;
  readonly durationMs: number;
  readonly easing?: string;
  /** Fraction of the flight (0 to 1) after which the ghost fades out. Omit to keep it opaque. */
  readonly fadeFrom?: number;
  readonly onEnd?: (landed: boolean) => void;
}

/** Flies `ghost` to a target that may move while the flight runs. Returns a function that aborts it. */
export function flyGhost(options: GhostFlightOptions): () => void {
  const { ghost, from, getTarget, durationMs, easing = DRAWER_EASING, fadeFrom, onEnd } = options;
  const initial = getTarget();
  if (!initial) {
    onEnd?.(false);
    return () => {};
  }
  let { left, top } = initial;
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    margin: "0",
    pointerEvents: "none",
    zIndex: "150",
    translate: `${left}px ${top}px`,
  });
  document.body.append(ghost);
  // The compositor runs the flight, so a busy main thread cannot make it stutter.
  const start = from && `translate3d(${from.x - left}px, ${from.y - top}px, 0)`;
  const flight = ghost.animate(start ? { transform: [start, "translate3d(0, 0, 0)"] } : null, {
    duration: durationMs,
    easing,
    fill: "both",
  });
  if (fadeFrom !== undefined) {
    ghost.animate(
      { opacity: [1, 0] },
      { delay: durationMs * fadeFrom, duration: durationMs * (1 - fadeFrom), fill: "both" },
    );
  }

  let frame = 0;
  let ended = false;
  const end = (landed: boolean) => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    ghost.remove();
    onEnd?.(landed);
  };
  let lastTime = 0;
  const step = () => {
    const target = getTarget();
    if (target === null) {
      end(false);
      return;
    }
    const time = Math.min(1, Number(flight.currentTime ?? 0) / durationMs);
    if (target.left !== left || target.top !== top) {
      // The list may scroll while the new turn settles. Ease the correction over the
      // remaining flight, reaching the real target exactly even at a low frame rate.
      const remaining = ((1 - time) / (1 - lastTime)) ** 3;
      left = target.left + (left - target.left) * remaining;
      top = target.top + (top - target.top) * remaining;
      ghost.style.translate = `${left}px ${top}px`;
    }
    lastTime = time;
    if (time >= 1) end(true);
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => end(false);
}
