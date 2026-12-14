import { animationSpeed } from "~/animationSpeed";
import { observeResize } from "~/lib/observeResize";
import { isMicroMotionActive } from "~/microMotion";

import { measureComposerOcclusion, pinComposerOcclusion } from "./composerOcclusion";

/** What stands at the bottom of a chat: the composer, or a provider subagent's read-only bar. */
type ComposerSwapKind = "composer" | "subagent";

const DURATION_MS = 220;
// Fade through: the leaving UI is nearly gone before the arriving one shows, so their rows
// never read on top of each other.
const FADE_OUT_MS = 90;
const FADE_IN_DELAY_MS = 70;
// `ease-drawer`, the micro-animation curve.
const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
// A suspended document timeline can leave `finished` pending; the timer restores the layout then,
// late enough that a slow first render of the new thread does not cut the swap short.
const CLEANUP_BUFFER_MS = 300;
const STALL_MS = 50;
const FRAME_MS = 1000 / 60;
// Copies keep their look but lose what the app finds them by, like the deck's morph ghosts.
const GHOST_IDENTITY_ATTRIBUTES = [
  "id",
  "data-testid",
  "data-chat-composer-resting",
  "data-chat-composer-main-surface",
  "data-composer-banner-surface",
];

interface Swap {
  readonly pane: HTMLElement;
  readonly outgoingKind: ComposerSwapKind;
  readonly ghostOpacity: () => number;
  readonly paneOpacity: () => number;
  readonly finish: () => void;
}

interface Snapshot {
  readonly kind: ComposerSwapKind;
  readonly ghost: HTMLElement;
  readonly height: number;
  readonly opacity: number;
  /** The UI an interrupted swap was fading out, so turning back resumes from its opacity. */
  readonly handoff: { readonly kind: ComposerSwapKind; readonly opacity: number } | null;
}

interface Host {
  /** The last painted height, so a swap starts from what the user saw. */
  height: number | null;
  snapshot: Snapshot | null;
  swap: Swap | null;
}

const hosts = new WeakMap<HTMLElement, Host>();

function progress(animation: Animation): number {
  return animation.playState === "finished"
    ? 1
    : (animation.effect?.getComputedTiming().progress ?? 0);
}

function attachHost(element: HTMLDivElement | null) {
  if (element === null) return;
  const host: Host = { height: null, snapshot: null, swap: null };
  hosts.set(element, host);
  const stopObserving = observeResize(element, (entries) => {
    const entry = entries.at(-1);
    if (entry) host.height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
  });
  return () => {
    stopObserving();
    host.swap?.finish();
    hosts.delete(element);
  };
}

// React detaches a removed element's ref before its children unmount, while its DOM is intact;
// the composer's editor moves its own content out later in the same commit.
function capture(pane: HTMLElement, kind: ComposerSwapKind) {
  const element = pane.parentElement;
  const host = element === null ? undefined : hosts.get(element);
  if (host === undefined || host.height === null) return;
  if (!isMicroMotionActive() || document.visibilityState !== "visible") return;
  const swap = host.swap?.pane === pane ? host.swap : null;
  const ghost = pane.cloneNode(true) as HTMLElement;
  const selector = GHOST_IDENTITY_ATTRIBUTES.map((attribute) => `[${attribute}]`).join(", ");
  for (const node of [ghost, ...ghost.querySelectorAll(selector)]) {
    for (const attribute of GHOST_IDENTITY_ATTRIBUTES) node.removeAttribute(attribute);
  }
  const snapshot: Snapshot = {
    kind,
    ghost,
    height: host.height,
    opacity: swap === null ? 1 : swap.paneOpacity(),
    handoff: swap === null ? null : { kind: swap.outgoingKind, opacity: swap.ghostOpacity() },
  };
  host.snapshot = snapshot;
  // A pane that mounts in this commit takes the snapshot; StrictMode's replayed detach leaves the
  // pane in place, and a pane removed for good ends its swap here.
  queueMicrotask(() => {
    if (host.snapshot === snapshot) host.snapshot = null;
    if (host.swap !== null && !host.swap.pane.isConnected) host.swap.finish();
  });
}

function pinOverlay(overlay: HTMLElement): () => void {
  const height = overlay.getBoundingClientRect().height;
  const releaseOcclusion = pinComposerOcclusion(overlay, measureComposerOcclusion(overlay, height));
  const pinned = `${String(height)}px`;
  // The chat view re-renders on every overlay resize; holding the destination height keeps that
  // to one update, as the composer's own resting transition does.
  Object.assign(overlay.style, {
    height: pinned,
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
  });
  return () => {
    releaseOcclusion();
    // The composer's resting transition may have pinned the overlay since.
    if (overlay.style.height !== pinned) return;
    for (const property of ["height", "display", "flex-direction", "justify-content"]) {
      overlay.style.removeProperty(property);
    }
  };
}

function startSwap(element: HTMLElement, host: Host, pane: HTMLElement, kind: ComposerSwapKind) {
  const snapshot = host.snapshot;
  host.snapshot = null;
  // StrictMode replays a fresh pane's ref; its swap keeps running.
  if (host.swap?.pane === pane) return;
  host.swap?.finish();
  if (snapshot === null || snapshot.kind === kind) return;
  if (!isMicroMotionActive() || document.visibilityState !== "visible") return;
  const overlay = element.closest<HTMLElement>('[data-chat-composer-overlay="true"]');
  if (overlay?.dataset.chatComposerPlacement === "hero" || element.closest("[inert]") !== null) {
    return;
  }
  const to = element.getBoundingClientRect().height;
  if (to <= 0) return;
  const releaseOverlay = overlay === null ? () => {} : pinOverlay(overlay);

  const layer = document.createElement("div");
  layer.dataset.composerSwapGhost = "";
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  Object.assign(layer.style, { position: "absolute", inset: "0", pointerEvents: "none" });
  snapshot.ghost.removeAttribute("style");
  Object.assign(snapshot.ghost.style, { position: "absolute", insetInline: "0", bottom: "0" });
  layer.append(snapshot.ghost);
  // Both UIs keep the card's bottom edge while its height moves between theirs.
  element.prepend(layer);
  // A copy would replay its controls' entry transitions while it fades.
  for (const animation of snapshot.ghost.getAnimations({ subtree: true })) animation.cancel();
  element.style.overflow = "clip";
  Object.assign(pane.style, { position: "absolute", insetInline: "0", bottom: "0" });

  const fadeFrom = snapshot.handoff?.kind === kind ? snapshot.handoff.opacity : 0;
  const speed = animationSpeed("micro");
  const duration = DURATION_MS / speed;
  const delay = FADE_IN_DELAY_MS / speed;
  const resize = element.animate(
    { height: [`${String(snapshot.height)}px`, `${String(to)}px`] },
    { duration, easing: EASING, fill: "forwards" },
  );
  const fadeOut = snapshot.ghost.animate(
    { opacity: [snapshot.opacity, 0] },
    { duration: FADE_OUT_MS / speed, easing: "ease-out", fill: "forwards" },
  );
  const fadeIn = pane.animate(
    { opacity: [fadeFrom, 1] },
    {
      duration: duration - delay,
      delay,
      easing: "ease-out",
      fill: "backwards",
    },
  );
  const animations = [resize, fadeOut, fadeIn];
  let timeout = 0;
  let frame = 0;
  const swap: Swap = {
    pane,
    outgoingKind: snapshot.kind,
    ghostOpacity: () => snapshot.opacity * (1 - progress(fadeOut)),
    paneOpacity: () => fadeFrom + (1 - fadeFrom) * progress(fadeIn),
    finish: () => {
      if (host.swap !== swap) return;
      host.swap = null;
      window.clearTimeout(timeout);
      window.cancelAnimationFrame(frame);
      for (const property of ["position", "inset-inline", "bottom"]) {
        pane.style.removeProperty(property);
      }
      element.style.removeProperty("overflow");
      for (const animation of animations) animation.cancel();
      layer.remove();
      releaseOverlay();
    },
  };
  host.swap = swap;
  const armTimeout = () => {
    window.clearTimeout(timeout);
    const remaining = duration - Number(resize.currentTime ?? 0);
    timeout = window.setTimeout(swap.finish, Math.max(0, remaining) + CLEANUP_BUFFER_MS);
  };
  armTimeout();
  // The new thread's first renders can hold the main thread for several frames right after the
  // switch; the swap resumes from the frame the user last saw instead of jumping ahead.
  let previousFrame: number | null = null;
  const followFrames = (now: number) => {
    if (previousFrame !== null && now - previousFrame > STALL_MS) {
      const lost = now - previousFrame - FRAME_MS;
      for (const animation of animations) {
        animation.currentTime = Math.max(0, Number(animation.currentTime ?? 0) - lost);
      }
      armTimeout();
    }
    previousFrame = now;
    frame = window.requestAnimationFrame(followFrames);
  };
  frame = window.requestAnimationFrame(followFrames);
  void Promise.all(animations.map((animation) => animation.finished)).then(swap.finish, () => {});
}

function paneRef(kind: ComposerSwapKind) {
  return (pane: HTMLDivElement | null) => {
    if (pane === null) return;
    const element = pane.parentElement;
    const host = element === null ? undefined : hosts.get(element);
    if (element !== null && host !== undefined) startSwap(element, host, pane, kind);
    return () => capture(pane, kind);
  };
}

/**
 * Refs for the chat's bottom card (`host`) and the two UIs it switches between. Opening a
 * provider subagent or its parent in the same chat view morphs the card between them under
 * micro-animations; without them, or with reduced motion, the switch stays instant.
 */
export const composerSwapRefs = {
  host: attachHost,
  composer: paneRef("composer"),
  subagent: paneRef("subagent"),
};
