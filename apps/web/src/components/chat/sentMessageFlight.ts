import { isLargeMotionActive } from "~/largeMotion";
import { createFlightGhost, flyGhost } from "~/lib/ghostFlight";
import { DRAFT_HERO_TRANSITION_ANIMATION_ID } from "./draftHeroTransition";

const FLIGHT_DURATION_MS = 380;
const FIRST_MESSAGE_DURATION_MS = 480;
const MAX_WAIT_FRAMES = 6;
const MIN_VIEWPORT_WIDTH = 640;
const MAX_BUBBLE_VIEWPORT_SHARE = 0.4;

const composerTextRectReaders = new Map<string, () => DOMRect | null>();
const claimedMessages = new Map<string, Set<(landed: boolean) => void>>();

/** The mounted composer editor for `draftKey` tells the send code where its text is on screen. */
export function registerComposerTextRect(draftKey: string, read: () => DOMRect | null) {
  composerTextRectReaders.set(draftKey, read);
  return () => {
    if (composerTextRectReaders.get(draftKey) === read) composerTextRectReaders.delete(draftKey);
  };
}

/** Viewport box of the editor's text nodes, clipped to the editor's visible box. */
export function readEditorTextRect(root: HTMLElement): DOMRect | null {
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
  }
  const visible = root.getBoundingClientRect();
  left = Math.max(left, visible.left);
  top = Math.max(top, visible.top);
  right = Math.min(right, visible.right);
  bottom = Math.min(bottom, visible.bottom);
  if (right <= left || bottom <= top) return null;
  return new DOMRect(left, top, right - left, bottom - top);
}

/**
 * While a sent message flies, the presentation motion leaves its bubble alone and hands over
 * the flight's end to it. Returns null when the message is not flying.
 */
export function deferUntilSentMessageLands(messageId: string, onEnd: (landed: boolean) => void) {
  const listeners = claimedMessages.get(messageId);
  if (!listeners) return null;
  listeners.add(onEnd);
  return () => {
    listeners.delete(onEnd);
  };
}

function releaseClaim(messageId: string, landed: boolean) {
  const listeners = claimedMessages.get(messageId);
  claimedMessages.delete(messageId);
  for (const onEnd of listeners ?? []) onEnd(landed);
}

function findBubble(messageId: string) {
  return document.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"] [data-user-message-bubble]`,
  );
}

function firstTextOffset(bubble: HTMLElement, bounds: DOMRect) {
  const body = bubble.querySelector("[data-user-message-body]") ?? bubble;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    const rect = range.getClientRects()[0];
    if (rect) return { x: rect.left - bounds.left, y: rect.top - bounds.top };
  }
  return { x: 0, y: 0 };
}

export function captureComposerText(draftKey: string) {
  if (!isLargeMotionActive() || window.innerWidth < MIN_VIEWPORT_WIDTH) return null;
  return composerTextRectReaders.get(draftKey)?.() ?? null;
}

function unfoldFirstMessage(ghost: HTMLElement, bounds: DOMRect) {
  const tilt = Math.min(2.5, 800 / bounds.width);
  const animation = ghost.animate(
    [
      {
        transform: "none",
        clipPath: "inset(8px 10px round 12px)",
        easing: "ease-out",
      },
      {
        offset: 0.24,
        transform: `rotate(-${tilt}deg) scale(1.025)`,
        clipPath: "inset(0 -10px 0 0 round 0px)",
        easing: "ease-in-out",
      },
      { offset: 0.72, transform: `rotate(${tilt * 0.2}deg) scale(0.99)`, easing: "ease-out" },
      { transform: "none", clipPath: "inset(0 -10px 0 0 round 0px)" },
    ],
    { duration: FIRST_MESSAGE_DURATION_MS },
  );
  // A fast server can promote the draft while its message is still travelling.
  animation.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
}

/**
 * Call right before the optimistic message for `messageId` is committed. When large motion is
 * on, the bubble that appears rises out of the composer text into its place in the timeline.
 */
export function flySentMessage(
  draftKey: string,
  messageId: string,
  draftHeroText: DOMRect | null = null,
): void {
  const text = draftHeroText ?? captureComposerText(draftKey);
  if (!text) return;
  const durationMs = draftHeroText ? FIRST_MESSAGE_DURATION_MS : FLIGHT_DURATION_MS;
  claimedMessages.set(messageId, new Set());
  let frames = 0;
  const start = (bubble: HTMLElement) => {
    const bounds = bubble.getBoundingClientRect();
    if (
      bounds.width <= 0 ||
      bounds.height <= 0 ||
      bounds.height > window.innerHeight * MAX_BUBBLE_VIEWPORT_SHARE ||
      typeof bubble.animate !== "function"
    ) {
      releaseClaim(messageId, false);
      return;
    }
    const offset = firstTextOffset(bubble, bounds);
    const ghost = createFlightGhost(bubble);
    ghost.querySelector(".better-chat-actions")?.remove();
    ghost.style.setProperty(
      "--chat-surface",
      getComputedStyle(bubble).getPropertyValue("--chat-surface"),
    );
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const hidden = bubble.animate({ opacity: [0, 0] }, { duration: durationMs, fill: "both" });
    flyGhost({
      ghost,
      from: { x: text.left - offset.x, y: text.top - offset.y },
      durationMs,
      arc: draftHeroText !== null,
      getTarget: () =>
        bubble.isConnected &&
        !reducedMotion.matches &&
        bubble.closest<HTMLElement>("[data-message-id]")?.dataset.messageId === messageId
          ? bubble.getBoundingClientRect()
          : null,
      onEnd: (landed) => {
        hidden.cancel();
        releaseClaim(messageId, landed);
      },
    });
    if (draftHeroText) unfoldFirstMessage(ghost, bounds);
  };
  const find = () => {
    frames += 1;
    const bubble = findBubble(messageId);
    if (bubble) start(bubble);
    else if (frames < MAX_WAIT_FRAMES) requestAnimationFrame(find);
    else releaseClaim(messageId, false);
  };
  requestAnimationFrame(find);
}
