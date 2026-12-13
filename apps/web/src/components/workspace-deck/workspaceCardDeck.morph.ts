import {
  captureSurfaceGeometry,
  type SurfaceGeometry,
  type SurfaceMorphDescriptor,
  type SurfaceMorphCoordinator,
  type SurfaceRect,
} from "../chat/surfaceMorph";
import { type WorkspaceDeckDirection } from "./workspaceCardDeck.logic";
import {
  workspaceDeckDepthKeyframes,
  workspaceDeckFadeKeyframes,
  workspaceDeckFrameKeyframes,
  workspaceDeckLandingFades,
  type WorkspaceDeckBodyMotion,
} from "./workspaceCardDeck.motion";

const WORKSPACE_DECK_LIFT_SHADOW = "0 26px 44px -16px rgb(0 0 0 / 40%)";

export type WorkspaceDeckMorphProxyRole = "incoming" | "outgoing";

export interface WorkspaceDeckFrameMorphDescriptor {
  readonly appearanceKeyframes: readonly Keyframe[];
  readonly cornerKeyframes: readonly Keyframe[];
  readonly geometryKeyframes: readonly Keyframe[];
  readonly options: KeyframeAnimationOptions;
}

export interface WorkspaceDeckChromeAppearance {
  readonly backdropFilter: string;
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly boxShadow: string;
}

export interface WorkspaceDeckSurfaceSnapshot {
  readonly appearance: WorkspaceDeckChromeAppearance;
  readonly geometry: SurfaceGeometry;
  readonly opacity: number;
}

export interface WorkspaceDeckMorphProxy {
  readonly appearanceAnimation: Animation | null;
  readonly cornerAnimation: Animation | null;
  readonly element: HTMLDivElement;
  readonly geometryAnimation: Animation | null;
}

export interface WorkspaceDeckMorphIntent<CardId extends string> {
  readonly direction: WorkspaceDeckDirection;
  readonly fromId: CardId;
  readonly toId: CardId;
}

export interface WorkspaceDeckMorphCapture<
  CardId extends string,
> extends WorkspaceDeckMorphIntent<CardId> {
  readonly active: WorkspaceDeckSurfaceSnapshot;
  /** A still copy of the outgoing card, which leaves the document when the switch commits. */
  readonly outgoingGhost: HTMLElement | null;
  /** A still copy of the incoming card's peek label, which leaves with its peek. */
  readonly incomingLabelGhost: HTMLElement | null;
  readonly peeks: ReadonlyMap<CardId, WorkspaceDeckSurfaceSnapshot>;
}

export interface ActiveWorkspaceDeckMorph {
  readonly animations: readonly Animation[];
  readonly cleanupCallbacks: readonly (() => void)[];
  readonly coordinators: readonly Pick<SurfaceMorphCoordinator, "dispose">[];
  readonly proxies: readonly HTMLElement[];
  readonly token: number;
}

export function disposeWorkspaceDeckMorph(morph: ActiveWorkspaceDeckMorph): void {
  for (const animation of morph.animations) {
    try {
      animation.cancel();
    } catch {
      // Detached peek/proxy animations may already be discarded by the browser.
    }
  }
  for (const coordinator of morph.coordinators) coordinator.dispose();
  for (const cleanup of morph.cleanupCallbacks) cleanup();
  for (const proxy of morph.proxies) proxy.remove();
}

export type WorkspaceDeckStyleReader = (
  element: Element,
  pseudoElement?: string,
) => CSSStyleDeclaration;

export function captureWorkspaceDeckSurface(
  element: HTMLElement,
  readStyle: WorkspaceDeckStyleReader = getComputedStyle,
): WorkspaceDeckSurfaceSnapshot {
  const style = readStyle(element);
  const beforeStyle = readStyle(element, "::before");
  const glassHost =
    element.querySelector<HTMLElement>('[data-slot="composer-host"]') ??
    element.closest<HTMLElement>('[data-slot="composer-host"]');
  const hostStyle = glassHost ? readStyle(glassHost) : null;
  const hostOutlineStyle = glassHost ? readStyle(glassHost, "::after") : null;
  const frameStyle = firstPaintedFrameStyle(style, beforeStyle, hostStyle, hostOutlineStyle);
  return {
    geometry: captureSurfaceGeometry(element, () => frameStyle),
    opacity: normalizeOpacity(style.opacity),
    appearance: {
      backdropFilter: firstPaintedBackdrop(style, beforeStyle),
      backgroundColor: firstPaintedBackgroundColor(style, beforeStyle),
      borderColor: firstPaintedBorder(style, hostOutlineStyle),
      boxShadow: firstPaintedShadow(style, hostStyle),
    },
  };
}

export function createWorkspaceDeckMorphProxy(input: {
  readonly descriptor: WorkspaceDeckFrameMorphDescriptor;
  readonly from: WorkspaceDeckChromeAppearance;
  readonly host: HTMLElement;
  readonly role: WorkspaceDeckMorphProxyRole;
  readonly to: WorkspaceDeckChromeAppearance;
}): WorkspaceDeckMorphProxy {
  const element = input.host.ownerDocument.createElement("div");
  element.className = "workspace-card-deck__morph-proxy";
  element.dataset.surfaceMorphProxy = `deck-${input.role}`;
  element.setAttribute("aria-hidden", "true");
  element.setAttribute("inert", "");
  applyAppearance(element, input.from);
  input.host.append(element);

  const appearanceAnimation = animateAppearance(element, input);
  const hostRect = input.host.getBoundingClientRect();
  const geometryAnimation = animateGeometry(element, input.descriptor, hostRect);
  const cornerAnimation = animateCorners(element, input.descriptor);
  return { appearanceAnimation, cornerAnimation, element, geometryAnimation };
}

/**
 * Copies a card or peek label that the switch is about to unmount, so it can travel with its
 * frame. The copy sits inside an inert proxy and never takes input.
 */
export function createWorkspaceDeckGhost(
  source: HTMLElement,
  options: { readonly chromeless: boolean; readonly frame?: HTMLElement },
): HTMLElement {
  const rect = source.getBoundingClientRect();
  const frame = (options.frame ?? source).getBoundingClientRect();
  const ghost = source.cloneNode(true) as HTMLElement;
  // The deck tucks its peeks away while it holds a resting composer, which it finds by attribute.
  const stateful = ghost.querySelectorAll<HTMLElement>("[id], [data-chat-composer-resting]");
  for (const node of [ghost, ...stateful]) {
    node.removeAttribute("id");
    node.removeAttribute("data-chat-composer-resting");
  }
  ghost.dataset.deckMorphGhost = "true";
  if (options.chromeless) markWorkspaceDeckMorphSurface(ghost);
  Object.assign(ghost.style, {
    position: "absolute",
    // The proxy's 1px border insets its children, and the proxy matches the frame's outer edge.
    left: `${rect.left - frame.left - 1}px`,
    top: `${rect.top - frame.top - 1}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: "0",
  });
  return ghost;
}

/** A travelling card frame for a card switch. The outgoing one carries its content as a ghost. */
export function createWorkspaceDeckMotionProxy(input: {
  readonly behindFrom: number | null;
  readonly durationMs: number;
  readonly from: WorkspaceDeckChromeAppearance;
  readonly ghost: HTMLElement | null;
  readonly host: HTMLElement;
  readonly liftOffset: number | null;
  readonly motion: WorkspaceDeckBodyMotion;
  readonly role: WorkspaceDeckMorphProxyRole;
  readonly to: WorkspaceDeckChromeAppearance;
}): {
  readonly animations: readonly Animation[];
  readonly element: HTMLDivElement;
  readonly travel: Animation | null;
} {
  const element = input.host.ownerDocument.createElement("div");
  element.className = "workspace-card-deck__morph-proxy";
  element.dataset.surfaceMorphProxy = `deck-${input.role}`;
  element.setAttribute("aria-hidden", "true");
  element.setAttribute("inert", "");
  applyAppearance(element, input.from);
  if (input.ghost) element.append(input.ghost);
  input.host.append(element);
  if (typeof element.animate !== "function") return { animations: [], element, travel: null };

  const options = { duration: input.durationMs, easing: "linear", fill: "both" } as const;
  const outgoing = input.role === "outgoing";
  const travel = element.animate(
    workspaceDeckFrameKeyframes(input.motion.path, input.host.getBoundingClientRect()),
    options,
  );
  const animations = [travel, element.animate(motionAppearanceKeyframes(input), options)];
  if (input.ghost) {
    const ghostFade = outgoing ? input.motion.content : input.motion.label;
    animations.push(input.ghost.animate(workspaceDeckFadeKeyframes(ghostFade), options));
  }
  if (outgoing) {
    animations.push(
      element.animate(workspaceDeckDepthKeyframes(input.behindFrom ?? 0), options),
      element.animate(
        workspaceDeckFadeKeyframes(workspaceDeckLandingFades(input.motion.label).proxy),
        options,
      ),
    );
  }
  return { animations, element, travel };
}

function motionAppearanceKeyframes(input: {
  readonly from: WorkspaceDeckChromeAppearance;
  readonly liftOffset: number | null;
  readonly motion: WorkspaceDeckBodyMotion;
  readonly role: WorkspaceDeckMorphProxyRole;
  readonly to: WorkspaceDeckChromeAppearance;
}): Keyframe[] {
  const first = { ...createWorkspaceDeckAppearanceKeyframe(input.from), offset: 0 };
  const last = { ...createWorkspaceDeckAppearanceKeyframe(input.to), offset: 1 };
  if (input.liftOffset === null) {
    return [{ ...first, easing: input.motion.path[0]?.easing ?? "linear" }, last];
  }
  // Only a full card is lifted: the outgoing one starts as a card, the incoming one ends as one.
  const card = input.role === "outgoing" ? input.from : input.to;
  return [
    first,
    {
      ...createWorkspaceDeckAppearanceKeyframe(card),
      boxShadow: WORKSPACE_DECK_LIFT_SHADOW,
      offset: input.liftOffset,
    },
    last,
  ];
}

export function adaptWorkspaceDeckFrameMorphDescriptor(
  descriptor: Pick<SurfaceMorphDescriptor, "chromeKeyframes" | "options">,
): WorkspaceDeckFrameMorphDescriptor {
  const geometryKeyframes = descriptor.chromeKeyframes.map(geometryOnlyKeyframe);
  return {
    appearanceKeyframes: geometryKeyframes.map(timelineOnlyKeyframe),
    cornerKeyframes: descriptor.chromeKeyframes.map(cornerOnlyKeyframe),
    geometryKeyframes,
    options: descriptor.options,
  };
}

export function localizeWorkspaceDeckChromeKeyframes(
  keyframes: readonly Keyframe[],
  hostOrigin: Pick<SurfaceRect, "left" | "top">,
): Keyframe[] {
  return keyframes.map((keyframe) => ({
    ...keyframe,
    left: localizePixel(keyframe.left, hostOrigin.left),
    top: localizePixel(keyframe.top, hostOrigin.top),
  }));
}

export function markWorkspaceDeckMorphSurface(surface: HTMLElement): () => void {
  const marked = new Set<HTMLElement>([surface]);
  const ancestorGlassHost = surface.closest<HTMLElement>('[data-slot="composer-host"]');
  const descendantGlassHost = surface.querySelector<HTMLElement>('[data-slot="composer-host"]');
  if (ancestorGlassHost) marked.add(ancestorGlassHost);
  if (descendantGlassHost) marked.add(descendantGlassHost);
  for (const element of marked) element.dataset.deckMorphSurface = "true";

  return () => {
    for (const element of marked) delete element.dataset.deckMorphSurface;
  };
}

function animateAppearance(
  element: HTMLElement,
  input: {
    readonly descriptor: WorkspaceDeckFrameMorphDescriptor;
    readonly from: WorkspaceDeckChromeAppearance;
    readonly to: WorkspaceDeckChromeAppearance;
  },
): Animation | null {
  if (typeof element.animate !== "function") return null;
  return element.animate(
    createWorkspaceDeckAppearanceKeyframes(input.descriptor, input.from, input.to),
    input.descriptor.options,
  );
}

function animateGeometry(
  element: HTMLElement,
  descriptor: WorkspaceDeckFrameMorphDescriptor,
  hostRect: Pick<SurfaceRect, "left" | "top">,
): Animation | null {
  if (typeof element.animate !== "function") return null;
  return element.animate(
    localizeWorkspaceDeckChromeKeyframes(descriptor.geometryKeyframes, hostRect),
    descriptor.options,
  );
}

function animateCorners(
  element: HTMLElement,
  descriptor: WorkspaceDeckFrameMorphDescriptor,
): Animation | null {
  if (typeof element.animate !== "function") return null;
  return element.animate([...descriptor.cornerKeyframes], descriptor.options);
}

export function createWorkspaceDeckAppearanceKeyframe(
  appearance: WorkspaceDeckChromeAppearance,
): Keyframe {
  return {
    backdropFilter: appearance.backdropFilter,
    backgroundColor: appearance.backgroundColor,
    borderColor: appearance.borderColor,
    boxShadow: appearance.boxShadow,
  };
}

function createWorkspaceDeckAppearanceKeyframes(
  descriptor: WorkspaceDeckFrameMorphDescriptor,
  from: WorkspaceDeckChromeAppearance,
  to: WorkspaceDeckChromeAppearance,
): Keyframe[] {
  return descriptor.appearanceKeyframes.map((keyframe, index) => ({
    ...createWorkspaceDeckAppearanceKeyframe(index === 0 ? from : to),
    ...(keyframe.offset === undefined ? {} : { offset: keyframe.offset }),
    ...(keyframe.easing === undefined ? {} : { easing: keyframe.easing }),
  }));
}

function applyAppearance(element: HTMLElement, appearance: WorkspaceDeckChromeAppearance): void {
  element.style.backdropFilter = appearance.backdropFilter;
  element.style.setProperty("-webkit-backdrop-filter", appearance.backdropFilter);
  element.style.backgroundColor = appearance.backgroundColor;
  element.style.borderColor = appearance.borderColor;
  element.style.boxShadow = appearance.boxShadow;
}

function geometryOnlyKeyframe(keyframe: Keyframe): Keyframe {
  const geometry = { ...keyframe };
  delete geometry.borderRadius;
  return geometry;
}

function cornerOnlyKeyframe(keyframe: Keyframe): Keyframe {
  return {
    borderRadius: keyframe.borderRadius,
    ...(keyframe.offset === undefined ? {} : { offset: keyframe.offset }),
    ...(keyframe.easing === undefined ? {} : { easing: keyframe.easing }),
  };
}

function timelineOnlyKeyframe(keyframe: Keyframe): Keyframe {
  return {
    ...(keyframe.offset === undefined ? {} : { offset: keyframe.offset }),
    ...(keyframe.easing === undefined ? {} : { easing: keyframe.easing }),
  };
}

function normalizeOpacity(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 1;
  return Math.min(1, Math.max(0, parsed));
}

function localizePixel(value: unknown, origin: number): string {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value));
  const localized = Number.isFinite(parsed) ? parsed - origin : 0;
  return `${Object.is(localized, -0) ? 0 : localized}px`;
}

function firstPaintedBackdrop(...styles: readonly (CSSStyleDeclaration | null)[]): string {
  for (const style of styles) {
    if (!style) continue;
    const filter = style.backdropFilter || style.getPropertyValue("-webkit-backdrop-filter");
    if (filter && filter !== "none") return filter;
  }
  return "none";
}

function firstPaintedBackgroundColor(...styles: readonly (CSSStyleDeclaration | null)[]): string {
  for (const style of styles) {
    if (!style) continue;
    if (!isTransparentColor(style.backgroundColor)) return style.backgroundColor;
  }
  return "transparent";
}

function firstPaintedBorder(...styles: readonly (CSSStyleDeclaration | null)[]): string {
  for (const style of styles) {
    if (!style || !hasPaintedBorder(style)) continue;
    return style.borderColor;
  }
  return "transparent";
}

function firstPaintedShadow(...styles: readonly (CSSStyleDeclaration | null)[]): string {
  for (const style of styles) {
    if (style?.boxShadow && style.boxShadow !== "none") return style.boxShadow;
  }
  return "none";
}

function firstPaintedFrameStyle(
  fallback: CSSStyleDeclaration,
  ...styles: readonly (CSSStyleDeclaration | null)[]
): CSSStyleDeclaration {
  for (const style of [fallback, ...styles]) {
    if (style && paintsFrame(style)) return style;
  }
  return fallback;
}

function paintsFrame(style: CSSStyleDeclaration): boolean {
  if (style.display === "none" || style.visibility === "hidden") return false;
  if (normalizeOpacity(style.opacity) === 0) return false;
  const backdrop = style.backdropFilter || style.getPropertyValue("-webkit-backdrop-filter");
  return (
    (backdrop !== "" && backdrop !== "none") ||
    !isTransparentColor(style.backgroundColor) ||
    hasPaintedBorder(style) ||
    (style.boxShadow !== "" && style.boxShadow !== "none")
  );
}

function hasPaintedBorder(style: CSSStyleDeclaration): boolean {
  const borderWidth =
    Number.parseFloat(style.borderTopWidth) +
    Number.parseFloat(style.borderRightWidth) +
    Number.parseFloat(style.borderBottomWidth) +
    Number.parseFloat(style.borderLeftWidth);
  return borderWidth > 0 && style.borderStyle !== "none" && !isTransparentColor(style.borderColor);
}

function isTransparentColor(color: string): boolean {
  return color === "transparent" || color === "rgba(0, 0, 0, 0)" || color === "rgb(0 0 0 / 0)";
}
