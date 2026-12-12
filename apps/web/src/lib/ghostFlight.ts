// cubic-bezier(0.32, 0.72, 0, 1), the `ease-drawer` curve, solved for progress at time t.
function drawerEase(t: number): number {
  const x1 = 0.32;
  const y1 = 0.72;
  const x2 = 0;
  const y2 = 1;
  const bezier = (u: number, a: number, b: number) =>
    3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2;
    if (bezier(middle, x1, x2) < t) low = middle;
    else high = middle;
  }
  return bezier((low + high) / 2, y1, y2);
}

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
  /** Viewport position of the ghost's top-left corner at the start. */
  readonly from: { readonly x: number; readonly y: number };
  /** Current viewport rectangle of the target, read every frame because it may move. Null aborts. */
  readonly getTarget: () => DOMRect | null;
  readonly durationMs: number;
  /** Lead with horizontal motion, then settle vertically into the target. */
  readonly arc?: boolean;
  /** Fraction of the flight (0 to 1) after which the ghost fades out. Omit to keep it opaque. */
  readonly fadeFrom?: number;
  readonly onEnd?: (landed: boolean) => void;
}

/** Flies `ghost` to a target that may move while the flight runs. Returns a function that aborts it. */
export function flyGhost(options: GhostFlightOptions): () => void {
  const { ghost, from, getTarget, durationMs, fadeFrom, onEnd } = options;
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    margin: "0",
    pointerEvents: "none",
    zIndex: "150",
    translate: `${from.x}px ${from.y}px`,
  });
  document.body.append(ghost);

  let frame = 0;
  let ended = false;
  const end = (landed: boolean) => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    ghost.remove();
    onEnd?.(landed);
  };
  const startedAt = performance.now();
  const step = (now: number) => {
    const target = getTarget();
    if (target === null) {
      end(false);
      return;
    }
    const time = Math.max(0, Math.min(1, (now - startedAt) / durationMs));
    const progress = options.arc ? 1 - (1 - time) ** 2 : drawerEase(time);
    const horizontal = options.arc ? 1 - (1 - progress) ** 2 : progress;
    const x = from.x + (target.left - from.x) * horizontal;
    const y = from.y + (target.top - from.y) * progress;
    ghost.style.translate = `${x}px ${y}px`;
    if (fadeFrom !== undefined && time > fadeFrom) {
      ghost.style.opacity = String(1 - (time - fadeFrom) / (1 - fadeFrom));
    }
    if (time >= 1) end(true);
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => end(false);
}
