import type { SurfaceCornerRadii, SurfaceGeometry, SurfaceRect } from "../chat/surfaceMorph";
import type { WorkspaceDeckDirection } from "./workspaceCardDeck.logic";

export const WORKSPACE_DECK_MOTION_STYLES = ["ride", "stack", "spring", "draw"] as const;
export type WorkspaceDeckMotionStyle = (typeof WORKSPACE_DECK_MOTION_STYLES)[number];
export const DEFAULT_WORKSPACE_DECK_MOTION_STYLE: WorkspaceDeckMotionStyle = "ride";

const DURATION_MS: Record<WorkspaceDeckMotionStyle, number> = {
  ride: 420,
  stack: 460,
  spring: 640,
  draw: 600,
};
const RIDE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const STACK_OUTGOING_EASING = "cubic-bezier(0.65, 0, 0.35, 1)";
const DRAW_LIFT_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";
const DRAW_TUCK_EASING = "cubic-bezier(0.5, 0, 0.3, 1)";
const DRAW_LAND_EASING = "cubic-bezier(0.55, 0, 0.25, 1)";
const DRAW_CLEARANCE_PX = 8;
const ORBIT_TUCK_PX = 20;
const ORBIT_RETURN_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const SPRING_STEPS = 40;
const SPRING_TRAIL_DELAY = 0.07;

export interface WorkspaceDeckMotionEndpoints {
  readonly from: SurfaceGeometry;
  readonly to: SurfaceGeometry;
}

export interface WorkspaceDeckMotionStep {
  readonly offset: number;
  readonly geometry: SurfaceGeometry;
  readonly easing?: string;
}

export interface WorkspaceDeckFade {
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
}

export interface WorkspaceDeckBodyMotion {
  readonly path: readonly WorkspaceDeckMotionStep[];
  /** The card's own content: fades in on the incoming card, out on the outgoing one. */
  readonly content: WorkspaceDeckFade;
  /** The card's peek label: fades out on the incoming card, in on the outgoing one. */
  readonly label: WorkspaceDeckFade;
}

export interface WorkspaceDeckOrbitMotion {
  readonly hiddenBy: number;
  readonly returnsFrom: number;
  readonly settledBy: number;
}

export interface WorkspaceDeckMotionPlan {
  readonly durationMs: number;
  readonly incoming: WorkspaceDeckBodyMotion;
  readonly outgoing: WorkspaceDeckBodyMotion;
  readonly orbit: WorkspaceDeckOrbitMotion;
  /** Offset from which the outgoing card sits behind the incoming one. */
  readonly outgoingBehindFrom: number;
  /** The card lifted clear of the deck and the offset at which it is highest. */
  readonly lift: { readonly body: "incoming" | "outgoing"; readonly offset: number } | null;
}

export function workspaceDeckMotionDurationMs(style: WorkspaceDeckMotionStyle): number {
  return DURATION_MS[style];
}

export function buildWorkspaceDeckMotionPlan(input: {
  readonly direction: WorkspaceDeckDirection;
  readonly incoming: WorkspaceDeckMotionEndpoints;
  readonly outgoing: WorkspaceDeckMotionEndpoints;
  readonly style: WorkspaceDeckMotionStyle;
}): WorkspaceDeckMotionPlan {
  const durationMs = DURATION_MS[input.style];
  if (input.style === "spring") {
    return {
      durationMs,
      incoming: {
        path: springPath(input.incoming),
        label: fade(1, 0, 0, 0.12),
        content: fade(0, 1, 0.06, 0.3),
      },
      outgoing: {
        path: springPath(input.outgoing),
        content: fade(1, 0, 0, 0.25),
        label: fade(0, 1, 0.3, 0.6),
      },
      orbit: { hiddenBy: 0.18, returnsFrom: 0.24, settledBy: 1 },
      outgoingBehindFrom: 0,
      lift: null,
    };
  }
  if (input.style === "draw") return buildDrawPlan(input, durationMs);

  const stacked = input.style === "stack";
  return {
    durationMs,
    incoming: {
      path: straightPath(input.incoming, RIDE_EASING),
      label: fade(1, 0, 0, 0.2),
      content: fade(0, 1, 0.12, 0.5),
    },
    outgoing: {
      path: straightPath(input.outgoing, stacked ? STACK_OUTGOING_EASING : RIDE_EASING),
      content: fade(1, 0, 0, stacked ? 0.35 : 0.45),
      label: stacked ? fade(0, 1, 0.55, 0.95) : fade(0, 1, 0.45, 0.85),
    },
    orbit: { hiddenBy: 0.3, returnsFrom: 0.38, settledBy: 1 },
    outgoingBehindFrom: 0,
    lift: null,
  };
}

/** Frame geometry as absolutely positioned keyframes inside a host at `origin`. */
export function workspaceDeckFrameKeyframes(
  path: readonly WorkspaceDeckMotionStep[],
  origin: Pick<SurfaceRect, "left" | "top">,
): Keyframe[] {
  return path.map((step) => ({
    offset: step.offset,
    left: px(step.geometry.rect.left - origin.left),
    top: px(step.geometry.rect.top - origin.top),
    width: px(step.geometry.rect.width),
    height: px(step.geometry.rect.height),
    borderRadius: formatRadii(step.geometry.radii),
    ...(step.easing ? { easing: step.easing } : {}),
  }));
}

/**
 * Moves and clips an element laid out at the path's final geometry so it stays pinned to the
 * frame's top left corner. The frame and its content then read as one body.
 */
export function workspaceDeckRideKeyframes(path: readonly WorkspaceDeckMotionStep[]): Keyframe[] {
  const final = path.at(-1)?.geometry.rect;
  if (!final) return [];
  return path.map((step) => {
    const { rect, radii } = step.geometry;
    return {
      offset: step.offset,
      translate: `${px(rect.left - final.left)} ${px(rect.top - final.top)}`,
      clipPath: `inset(0px ${px(final.width - rect.width)} ${px(final.height - rect.height)} 0px round ${formatRadii(radii)})`,
      ...(step.easing ? { easing: step.easing } : {}),
    };
  });
}

export function workspaceDeckFadeKeyframes(input: WorkspaceDeckFade): Keyframe[] {
  return [
    { offset: 0, opacity: input.from },
    { offset: input.start, opacity: input.from },
    { offset: input.end, opacity: input.to },
    { offset: 1, opacity: input.to },
  ];
}

/**
 * The outgoing frame lands on its real peek. The peek shows up under the frame first, then the
 * frame clears, so the two glass layers never fade against each other.
 */
export function workspaceDeckLandingFades(label: WorkspaceDeckFade): {
  readonly peek: WorkspaceDeckFade;
  readonly proxy: WorkspaceDeckFade;
} {
  const handover = (label.start + label.end) / 2;
  return {
    peek: { from: 0, to: 1, start: label.start, end: handover },
    proxy: { from: 1, to: 0, start: handover, end: label.end },
  };
}

/** Holds a card in front of the incoming one until `behindFrom`, then drops it behind. */
export function workspaceDeckDepthKeyframes(behindFrom: number): Keyframe[] {
  if (behindFrom <= 0) return [{ zIndex: -1 }, { zIndex: -1 }];
  return [
    { offset: 0, zIndex: 5 },
    { offset: behindFrom, zIndex: 5, easing: "step-end" },
    { offset: Math.min(1, behindFrom + 0.001), zIndex: -1 },
    { offset: 1, zIndex: -1 },
  ];
}

/**
 * The third card keeps its peek element but changes sides. It ducks behind the deck at its old
 * place and comes back out at the new one, where the element is laid out.
 */
export function workspaceDeckOrbitKeyframes(input: {
  readonly from: SurfaceGeometry;
  readonly to: SurfaceGeometry;
  readonly orbit: WorkspaceDeckOrbitMotion;
}): Keyframe[] {
  const deltaX = input.from.rect.left - input.to.rect.left;
  const deltaY = input.from.rect.top - input.to.rect.top;
  const leavesTop = deltaY < 0;
  const leave = leavesTop ? ORBIT_TUCK_PX : -ORBIT_TUCK_PX;
  const fromRadii = formatRadii(input.from.radii);
  const toRadii = formatRadii(input.to.radii);
  return [
    {
      offset: 0,
      translate: `${px(deltaX)} ${px(deltaY)}`,
      opacity: 1,
      borderRadius: fromRadii,
      easing: "ease-in",
    },
    {
      offset: input.orbit.hiddenBy,
      translate: `${px(deltaX)} ${px(deltaY + leave)}`,
      opacity: 0,
      borderRadius: fromRadii,
    },
    {
      offset: input.orbit.returnsFrom,
      translate: `0px ${px(-leave)}`,
      opacity: 0,
      borderRadius: toRadii,
      easing: ORBIT_RETURN_EASING,
    },
    { offset: input.orbit.settledBy, translate: "0px 0px", opacity: 1, borderRadius: toRadii },
    ...(input.orbit.settledBy < 1
      ? [{ offset: 1, translate: "0px 0px", opacity: 1, borderRadius: toRadii }]
      : []),
  ];
}

/**
 * Cancels the orbit's travel on the peek's trigger, so the trigger stays where the peek lands and
 * a click made while the deck still turns reaches the card under the pointer.
 */
export function workspaceDeckOrbitTriggerKeyframes(orbit: readonly Keyframe[]): Keyframe[] {
  return orbit.map(({ opacity: _opacity, borderRadius: _borderRadius, translate, ...frame }) => {
    const [x = "0px", y = "0px"] = String(translate).split(" ");
    return { ...frame, translate: `${negatePx(x)} ${negatePx(y)}` };
  });
}

function negatePx(value: string): string {
  return px(-Number.parseFloat(value));
}

function buildDrawPlan(
  input: {
    readonly direction: WorkspaceDeckDirection;
    readonly incoming: WorkspaceDeckMotionEndpoints;
    readonly outgoing: WorkspaceDeckMotionEndpoints;
  },
  durationMs: number,
): WorkspaceDeckMotionPlan {
  if (input.direction === "forward") {
    // The front card is lifted off and slid back in behind the deck.
    const apex = 0.42;
    return {
      durationMs,
      incoming: {
        path: [
          { offset: 0, geometry: input.incoming.from, easing: RIDE_EASING },
          { offset: 0.45, geometry: input.incoming.to },
          { offset: 1, geometry: input.incoming.to },
        ],
        label: fade(1, 0, 0, 0.15),
        content: fade(0, 1, 0.08, 0.4),
      },
      outgoing: {
        path: [
          { offset: 0, geometry: input.outgoing.from, easing: DRAW_LIFT_EASING },
          { offset: apex, geometry: liftedClear(input.outgoing.from), easing: DRAW_TUCK_EASING },
          { offset: 1, geometry: input.outgoing.to },
        ],
        content: fade(1, 0, 0.5, 0.8),
        label: fade(0, 1, 0.8, 1),
      },
      orbit: { hiddenBy: 0.25, returnsFrom: 0.55, settledBy: 0.9 },
      outgoingBehindFrom: apex,
      lift: { body: "outgoing", offset: apex },
    };
  }

  // The card behind is pulled up out of the deck and laid on top.
  const apex = 0.58;
  return {
    durationMs,
    incoming: {
      path: [
        { offset: 0, geometry: input.incoming.from, easing: DRAW_TUCK_EASING },
        { offset: apex, geometry: liftedClear(input.incoming.to), easing: DRAW_LAND_EASING },
        { offset: 1, geometry: input.incoming.to },
      ],
      label: fade(1, 0, 0, 0.2),
      content: fade(0, 1, 0.15, 0.45),
    },
    outgoing: {
      path: [
        { offset: 0, geometry: input.outgoing.from },
        { offset: 0.5, geometry: input.outgoing.from, easing: "ease-in-out" },
        { offset: 1, geometry: input.outgoing.to },
      ],
      content: fade(1, 0, 0.6, 0.85),
      label: fade(0, 1, 0.85, 1),
    },
    orbit: { hiddenBy: 0.25, returnsFrom: 0.72, settledBy: 1 },
    outgoingBehindFrom: apex,
    lift: { body: "incoming", offset: apex },
  };
}

function liftedClear(card: SurfaceGeometry): SurfaceGeometry {
  return {
    rect: { ...card.rect, top: card.rect.top - card.rect.height - DRAW_CLEARANCE_PX },
    radii: card.radii,
  };
}

function straightPath(
  endpoints: WorkspaceDeckMotionEndpoints,
  easing: string,
): WorkspaceDeckMotionStep[] {
  return [
    { offset: 0, geometry: endpoints.from, easing },
    { offset: 1, geometry: endpoints.to },
  ];
}

/**
 * A damped spring sampled into linear keyframes. The edge that leads the travel starts at once;
 * the trailing edge and the width follow a moment later, which stretches the card on the way.
 */
function springPath(endpoints: WorkspaceDeckMotionEndpoints): WorkspaceDeckMotionStep[] {
  const { from, to } = endpoints;
  const movesUp = to.rect.top < from.rect.top;
  const steps: WorkspaceDeckMotionStep[] = [];
  for (let index = 0; index <= SPRING_STEPS; index += 1) {
    const offset = index / SPRING_STEPS;
    const lead = spring(offset);
    const trail = spring((offset - SPRING_TRAIL_DELAY) / (1 - SPRING_TRAIL_DELAY));
    const top = mix(from.rect.top, to.rect.top, movesUp ? lead : trail);
    const bottom = mix(
      from.rect.top + from.rect.height,
      to.rect.top + to.rect.height,
      movesUp ? trail : lead,
    );
    const settled = Math.min(1, Math.max(0, trail));
    steps.push({
      offset,
      geometry: {
        rect: {
          left: mix(from.rect.left, to.rect.left, trail),
          top,
          width: Math.max(1, mix(from.rect.width, to.rect.width, trail)),
          height: Math.max(1, bottom - top),
        },
        radii: {
          topLeft: mix(from.radii.topLeft, to.radii.topLeft, settled),
          topRight: mix(from.radii.topRight, to.radii.topRight, settled),
          bottomRight: mix(from.radii.bottomRight, to.radii.bottomRight, settled),
          bottomLeft: mix(from.radii.bottomLeft, to.radii.bottomLeft, settled),
        },
      },
    });
  }
  return steps;
}

function spring(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return 1 - Math.exp(-9 * progress) * Math.cos(8 * progress);
}

function fade(from: number, to: number, start: number, end: number): WorkspaceDeckFade {
  return { from, to, start, end };
}

function mix(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

function formatRadii(radii: SurfaceCornerRadii): string {
  return [radii.topLeft, radii.topRight, radii.bottomRight, radii.bottomLeft].map(px).join(" ");
}

function px(value: number): string {
  const rounded = Math.round(value * 1_000) / 1_000;
  return `${Object.is(rounded, -0) ? 0 : rounded}px`;
}
