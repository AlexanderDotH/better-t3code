import { animationDuration, animationSpeed } from "~/animationSpeed";
import type { FirstMessageTransition } from "@t3tools/contracts";
import { isLargeMotionActive } from "~/largeMotion";
import { createFlightGhost, flyGhost } from "~/lib/ghostFlight";
import { DRAFT_HERO_TRANSITION_ANIMATION_ID } from "./draftHeroTransition";
import {
  animateFirstMessage,
  EASING,
  FIRST_MESSAGE_DURATION_MS,
  measureWords,
  type FirstMessageOrigin,
} from "./firstMessageTransition";

const FLIGHT_DURATION_MS = 420;
const MAX_WAIT_FRAMES = 6;
const MIN_VIEWPORT_WIDTH = 640;
const MAX_BUBBLE_VIEWPORT_SHARE = 0.4;

const composerEditors = new Map<string, () => HTMLElement | null>();
const claimedMessages = new Map<string, Set<(landed: boolean) => void>>();
let rowGlides: Animation[] = [];

/** The mounted composer editor for `draftKey` tells the send code where its text is on screen. */
export function registerComposerEditor(draftKey: string, read: () => HTMLElement | null) {
  composerEditors.set(draftKey, read);
  return () => {
    if (composerEditors.get(draftKey) === read) composerEditors.delete(draftKey);
  };
}

/** Viewport box of the editor's text nodes, clipped to the editor's visible box. */
function readEditorTextRect(root: HTMLElement): DOMRect | null {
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

function composerEditor(draftKey: string) {
  if (!isLargeMotionActive() || window.innerWidth < MIN_VIEWPORT_WIDTH) return null;
  return composerEditors.get(draftKey)?.() ?? null;
}

export function captureFirstMessage(
  draftKey: string,
  style: FirstMessageTransition,
): FirstMessageOrigin | null {
  const editor = composerEditor(draftKey);
  if (!editor) return null;
  const text = readEditorTextRect(editor);
  if (!text) return null;
  return {
    style,
    speed: animationSpeed("large"),
    editor,
    text,
    surface: editor.closest("[data-chat-composer-surface]")?.getBoundingClientRect() ?? text,
    words: style === "wave" ? measureWords(editor) : [],
  };
}

function chatColumn(draftKey: string) {
  return composerEditors
    .get(draftKey)?.()
    ?.closest<HTMLElement>("[data-chat-column], [data-animation-example]");
}

function measureRows(column: HTMLElement) {
  return new Map(
    Array.from(column.querySelectorAll<HTMLElement>(".messages-timeline-row-frame"), (row) => [
      row,
      row.getBoundingClientRect().top,
    ]),
  );
}

/** The list jumps up to make room for the new message. Let the rows on screen glide there. */
function glideRows(previous: ReadonlyMap<HTMLElement, number>, duration: number) {
  for (const glide of rowGlides) glide.cancel();
  const moved = Array.from(previous, ([row, top]) => ({
    row,
    distance: row.isConnected ? top - row.getBoundingClientRect().top : 0,
  })).filter(({ distance }) => distance !== 0 && Math.abs(distance) < window.innerHeight);
  rowGlides = moved.flatMap(({ row, distance }) => {
    // The list item around a row clips its content, so the item itself has to move.
    const glide = row.parentElement?.animate(
      { transform: [`translate3d(0, ${distance}px, 0)`, "translate3d(0, 0, 0)"] },
      { duration, easing: EASING },
    );
    return glide ? [glide] : [];
  });
}

/**
 * Call right before the optimistic message for `messageId` is committed. When large motion is
 * on, the bubble that appears rises out of the composer text into its place in the timeline.
 */
export function flySentMessage(
  draftKey: string,
  messageId: string,
  first: FirstMessageOrigin | null = null,
): void {
  const editor = first ? null : composerEditor(draftKey);
  const text = first?.text ?? (editor && readEditorTextRect(editor));
  if (!text) return;
  const durationMs = first
    ? FIRST_MESSAGE_DURATION_MS[first.style] / first.speed
    : animationDuration("send", FLIGHT_DURATION_MS);
  claimedMessages.set(messageId, new Set());
  const column = chatColumn(draftKey);
  const rows = first || !column ? null : measureRows(column);
  let frames = 0;
  const giveUp = () => {
    // Nothing takes the draft composer's copy over, so it leaves on its own.
    first?.old?.dismiss();
    releaseClaim(messageId, false);
  };
  const start = (bubble: HTMLElement) => {
    const bounds = bubble.getBoundingClientRect();
    if (
      bounds.width <= 0 ||
      bounds.height <= 0 ||
      bounds.height > window.innerHeight * MAX_BUBBLE_VIEWPORT_SHARE ||
      typeof bubble.animate !== "function"
    ) {
      giveUp();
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
    if (first) {
      // Keep draft promotion from remounting the timeline before the message lands.
      hidden.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
    }
    flyGhost({
      ghost,
      from: first ? null : { x: text.left - offset.x, y: text.top - offset.y },
      durationMs,
      easing: EASING,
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
    if (first && ghost.isConnected) {
      const landed = readEditorTextRect(
        bubble.querySelector<HTMLElement>("[data-user-message-body]") ?? bubble,
      );
      // The bubble is narrower than the editor, so a longer message may wrap at other words.
      const rewrapped =
        landed !== null &&
        (Math.abs(landed.width - first.text.width) > 2 ||
          Math.abs(landed.height - first.text.height) > 2);
      animateFirstMessage(first, bubble, bounds, ghost, offset, rewrapped);
    }
  };
  // The optimistic row can commit after the frame callback. Claim it before that paint so
  // the message never flashes in the timeline before leaving the editor.
  let frame: number;
  const observer = new MutationObserver(tryStart);
  function tryStart() {
    const bubble = findBubble(messageId);
    if (!bubble) return false;
    observer.disconnect();
    cancelAnimationFrame(frame);
    if (!rows || bubble.offsetHeight === 0) {
      start(bubble);
      return true;
    }
    // The composer shrinks with the send and the list scrolls for it, both in this frame's
    // layout. The newest observer runs after theirs and still before the paint.
    // oxlint-disable-next-line t3code/no-raw-resize-observer -- sets no React state; the shared observer would run before the list has scrolled
    const settled = new ResizeObserver(() => {
      settled.disconnect();
      glideRows(rows, durationMs);
      start(bubble);
    });
    settled.observe(bubble);
    return true;
  }
  const find = () => {
    if (tryStart()) return;
    if (++frames < MAX_WAIT_FRAMES) frame = requestAnimationFrame(find);
    else {
      observer.disconnect();
      giveUp();
    }
  };
  observer.observe(column ?? document.body, { childList: true, subtree: true });
  frame = requestAnimationFrame(find);
}
