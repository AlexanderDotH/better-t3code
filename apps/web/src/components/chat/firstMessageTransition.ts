import type { FirstMessageTransition } from "@t3tools/contracts";
import { createFlightGhost } from "~/lib/ghostFlight";
import { measureComposerOcclusion, pinComposerOcclusion } from "./composerOcclusion";

export const FIRST_MESSAGE_DURATION_MS = {
  lift: 560,
  fold: 620,
  wave: 680,
} as const satisfies Record<FirstMessageTransition, number>;

// Launching the thread keeps the main thread busy for a few hundred milliseconds in the middle
// of this transition. Every part therefore animates only transform or opacity, which the
// compositor keeps running; one clip-path or size keyframe would move its whole effect back.
export const EASING = "cubic-bezier(.3, .15, .45, 1)";
const REST = "translate3d(0, 0, 0)";
const TEXT_MARK = "data-first-message-text";
const BANNER = "[data-chat-composer-floating-bubble-host], [data-composer-banner-stack]";

interface PositionedWord {
  readonly text: string;
  readonly rect: DOMRect;
  readonly continuation: boolean;
}

interface Offset {
  readonly x: number;
  readonly y: number;
}

/** The composer as it looked on send, shown until the docked one has taken its place. */
interface OldComposer {
  /** How far the copy has moved since the message was sent. */
  readonly drift: () => Offset;
  /** The flying message carries the text from here on. */
  readonly hideText: (fadeMs: number) => void;
  readonly foldInto: (bubble: DOMRect, durationMs: number) => void;
  readonly dismiss: () => void;
}

export interface FirstMessageOrigin {
  readonly style: FirstMessageTransition;
  readonly speed: number;
  readonly editor: HTMLElement;
  readonly text: DOMRect;
  readonly surface: DOMRect;
  readonly words: readonly PositionedWord[];
  /** Set once the composer docks. The message flight starts in a later render. */
  old?: OldComposer;
}

// The editor and the Markdown renderer can wrap the same sentence at different words.
export function measureWords(root: Element): PositionedWord[] {
  const words: PositionedWord[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // A hyphenated word may wrap in just one of the two layouts.
    const value = node.textContent ?? "";
    for (const match of value.matchAll(/[^\s-]+-*|-+/gu)) {
      if (words.length >= 120) return [];
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rects = range.getClientRects();
      if (rects.length !== 1 || !rects[0]?.width) return [];
      words.push({ text: match[0], rect: rects[0], continuation: value[match.index - 1] === "-" });
    }
  }
  return words;
}

const shift = (x: number, y: number) => `translate3d(${x}px, ${y}px, 0)`;

function arc(x: number, y: number) {
  const lift = Math.min(42, Math.hypot(x, y) * 0.12);
  // One easing along the whole arc keeps the speed continuous through the bend.
  return Array.from({ length: 17 }, (_, index) => {
    const t = index / 16;
    return { transform: shift(x * (1 - t), y * (1 - t) - lift * 4 * t * (1 - t)) };
  });
}

function fade(element: HTMLElement, from: number, to: number, start: number, end: number) {
  return element.animate([{ opacity: from }, { opacity: to }], {
    delay: start,
    duration: end - start,
    fill: "both",
  });
}

function animateWords(
  origin: FirstMessageOrigin,
  bubble: HTMLElement,
  bounds: DOMRect,
  ghost: HTMLElement,
  drift: Offset,
  dissolveMs: number,
) {
  const body = bubble.querySelector<HTMLElement>("[data-user-message-body]");
  const copy = ghost.querySelector<HTMLElement>("[data-user-message-body]");
  if (!body || !copy || !origin.words.length) return false;
  const words = measureWords(body);
  if (
    words.length !== origin.words.length ||
    words.some((word, i) => word.text !== origin.words[i]?.text)
  ) {
    return false;
  }

  // Keep wrapped lines together and launch the top line first so they never cross.
  const multiline = words.some(({ rect }) => rect.top !== words[0]!.rect.top);
  const chunks: { start: DOMRect; end: DOMRect; text: string }[] = [];
  for (const [i, word] of words.entries()) {
    const previous = chunks.at(-1);
    if (previous && (multiline || word.continuation) && previous.end.top === word.rect.top) {
      previous.text += (word.continuation ? "" : " ") + word.text;
    } else {
      chunks.push({ start: origin.words[i]!.rect, end: word.rect, text: word.text });
    }
  }
  const { font, letterSpacing } = getComputedStyle(body.querySelector("p") ?? body);
  const colors = getComputedStyle(bubble);
  const surface = colors.getPropertyValue("--chat-surface") || colors.backgroundColor;
  copy.style.visibility = "hidden";
  const stagger = Math.min(32, 192 / Math.max(1, chunks.length - 1)) / origin.speed;
  for (const [i, { start, end, text }] of chunks.entries()) {
    const span = document.createElement("span");
    span.textContent = text;
    Object.assign(span.style, {
      position: "absolute",
      whiteSpace: "pre",
      font,
      letterSpacing,
      backgroundColor: surface,
      borderRadius: "4px",
      boxShadow: `0 0 0 3px ${surface}`,
      left: `${end.left - bounds.left}px`,
      top: `${end.top - bounds.top}px`,
      lineHeight: `${end.height}px`,
    });
    ghost.append(span);
    const dx =
      (multiline ? origin.text.left - chunks[0]!.end.left : start.left - end.left) + drift.x;
    const dy = (multiline ? origin.text.top - chunks[0]!.end.top : start.top - end.top) + drift.y;
    const delay = (multiline ? i : chunks.length - i - 1) * stagger;
    span.animate(arc(dx, dy), {
      duration: 460 / origin.speed,
      easing: EASING,
      delay,
      fill: "backwards",
    });
    if (dissolveMs) fade(span, 0, 1, 0, dissolveMs);
  }
  return true;
}

export function animateFirstMessage(
  origin: FirstMessageOrigin,
  bubble: HTMLElement,
  bounds: DOMRect,
  ghost: HTMLElement,
  offset: Offset,
  rewrapped: boolean,
) {
  const duration = FIRST_MESSAGE_DURATION_MS[origin.style] / origin.speed;
  const drift = origin.old?.drift() ?? { x: 0, y: 0 };
  // Text that wraps differently in the bubble dissolves into its new lines instead of jumping.
  const dissolveMs = rewrapped && origin.old ? 120 / origin.speed : 0;
  origin.old?.hideText(dissolveMs);
  const text = ghost.querySelector<HTMLElement>("[data-user-message-body]");
  if (dissolveMs && text) fade(text, 0, 1, 0, dissolveMs);
  const surface =
    ghost.querySelector<HTMLElement>("[data-presentation-surface]") ??
    document.createElement("div");
  if (!surface.parentElement) {
    Object.assign(surface.style, {
      position: "absolute",
      inset: "0",
      zIndex: "-1",
      borderRadius: "inherit",
      backgroundColor: getComputedStyle(bubble).backgroundColor,
    });
    ghost.style.backgroundColor = "transparent";
    ghost.prepend(surface);
  }
  // A scaled tail would stick out of the folding card, so it joins the bubble as it lands.
  ghost.setAttribute("data-bubble-tailless", "");
  const showTail = () => {
    ghost.setAttribute("data-first-message-flight", "");
    ghost.removeAttribute("data-bubble-tailless");
  };
  // An empty effect keeps this on the flight's own clock.
  void ghost.animate(null, { duration: duration * 0.72 }).finished.then(showTail, showTail);

  if (origin.style === "wave" && animateWords(origin, bubble, bounds, ghost, drift, dissolveMs)) {
    surface.style.transformOrigin = "right center";
    surface.animate([{ transform: "scale(.9, .8)" }, { transform: "scale(1, 1)" }], {
      delay: duration * 0.25,
      duration: duration * 0.55,
      easing: EASING,
      fill: "backwards",
    });
    fade(surface, 0, 1, duration * 0.25, duration * 0.6);
    return;
  }

  // The text starts where it stood in the editor and ends where the bubble shows it.
  const x = origin.text.left + drift.x - offset.x;
  const y = origin.text.top + drift.y - offset.y;
  const options = { duration, easing: EASING };
  if (origin.style === "fold") {
    // Folded over the same straight path and easing, the card stays around its text.
    ghost.animate([{ transform: shift(x - bounds.left, y - bounds.top) }, { transform: REST }], {
      ...options,
    });
    const scale = `scale(${origin.surface.width / bounds.width}, ${origin.surface.height / bounds.height})`;
    surface.style.transformOrigin = "top left";
    surface.animate(
      [
        { transform: `${shift(origin.surface.left - x, origin.surface.top - y)} ${scale}` },
        { transform: `${REST} scale(1, 1)` },
      ],
      options,
    );
    fade(surface, 0, 1, 0, duration * 0.3);
    origin.old?.foldInto(bounds, duration);
    return;
  }
  ghost.animate(arc(x - bounds.left, y - bounds.top), options);
  surface.animate([{ transform: "scale(.94, .8)" }, { transform: "scale(1, 1)" }], {
    duration: duration * 0.5,
    easing: "cubic-bezier(.2, .7, .3, 1)",
  });
  // Opaque early: the text passes over the composer's own labels on its way up.
  fade(surface, 0, 1, 0, 90 / origin.speed);
}

export function dismissDraftHeadline(group: HTMLElement, speed: number) {
  const title = group.querySelector<HTMLElement>("[data-draft-hero-headline]");
  if (!title || !title.animate) return;
  const { left, top } = title.getBoundingClientRect();
  const copy = createFlightGhost(title);
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    position: "fixed",
    left: `${left}px`,
    top: `${top}px`,
    pointerEvents: "none",
    zIndex: "20",
  });
  document.body.append(copy);
  const exit = copy.animate(
    [
      { transform: "none", opacity: 1 },
      { transform: "translateY(-32px) scale(.95)", opacity: 0 },
    ],
    { duration: 145 / speed, easing: "cubic-bezier(.15,.7,.25,1)", fill: "forwards" },
  );
  const remove = () => copy.remove();
  void exit.finished.then(remove, remove);
}

function composerBanner(group: HTMLElement) {
  return group.querySelector<HTMLElement>(BANNER);
}

function composerBounds(group: HTMLElement) {
  const surface = group.querySelector<HTMLElement>("[data-chat-composer-surface]") ?? group;
  return {
    surface: surface.getBoundingClientRect(),
    banner: composerBanner(group)?.getBoundingClientRect(),
  };
}

/** Call before the composer leaves the draft layout: its look is gone after the next render. */
export function captureFirstComposer(group: HTMLElement, origin: FirstMessageOrigin) {
  const stack = group.childElementCount === 1 ? group.firstElementChild : group;
  if (!(stack instanceof HTMLElement) || typeof stack.animate !== "function") {
    return { ...composerBounds(group), copy: null, rect: null };
  }
  origin.editor.setAttribute(TEXT_MARK, "");
  const copy = createFlightGhost(stack);
  origin.editor.removeAttribute(TEXT_MARK);
  // The headline leaves on its own, upwards, while this copy follows the composer.
  copy
    .querySelector<HTMLElement>("[data-draft-hero-headline]")
    ?.style.setProperty("visibility", "hidden");
  return { ...composerBounds(group), copy, rect: stack.getBoundingClientRect() };
}

function showOldComposer(
  copy: HTMLElement,
  rect: DOMRect,
  surface: DOMRect,
  keepBanner: boolean,
  speed: number,
): OldComposer {
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("data-first-message-composer-copy", "");
  if (!keepBanner) composerBanner(copy)?.style.setProperty("visibility", "hidden");
  Object.assign(copy.style, {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    margin: "0",
    pointerEvents: "none",
    // Below the flying message, above the docked composer.
    zIndex: "140",
  });
  document.body.append(copy);
  let leaving = false;
  const leave = (start: number, end: number) => {
    if (leaving) return;
    leaving = true;
    const remove = () => copy.remove();
    void fade(copy, 1, 0, start, end).finished.then(remove, remove);
  };
  return {
    drift: () => {
      if (!copy.isConnected) return { x: 0, y: 0 };
      const now = copy.getBoundingClientRect();
      return { x: now.left - rect.left, y: now.top - rect.top };
    },
    hideText: (fadeMs) => {
      const text = copy.querySelector<HTMLElement>(`[${TEXT_MARK}]`);
      if (text && fadeMs) fade(text, 1, 0, 0, fadeMs);
      else text?.style.setProperty("visibility", "hidden");
    },
    foldInto: (bubble, durationMs) => {
      if (leaving || !copy.isConnected) return;
      copy.style.transformOrigin = `${surface.left - rect.left}px ${surface.top - rect.top}px`;
      const scale = `scale(${bubble.width / surface.width}, ${bubble.height / surface.height})`;
      copy.animate(
        [
          { transform: `${REST} scale(1, 1)` },
          { transform: `${shift(bubble.left - surface.left, bubble.top - surface.top)} ${scale}` },
        ],
        { duration: durationMs, easing: EASING },
      );
      // The bubble's own surface is opaque above it by then, so the card never thins out.
      leave(durationMs * 0.1, durationMs * 0.45);
    },
    dismiss: () => leave(0, 140 / speed),
  };
}

export function dockFirstComposer(
  group: HTMLElement,
  origin: FirstMessageOrigin,
  previous: ReturnType<typeof captureFirstComposer>,
) {
  const fold = origin.style === "fold";
  const next = composerBounds(group);
  const overlay = group.closest<HTMLElement>("[data-chat-composer-overlay]");
  // The timeline must reserve the docked height, even while the usage card is still in mid-air.
  const unpin =
    overlay &&
    pinComposerOcclusion(
      overlay,
      measureComposerOcclusion(overlay, overlay.getBoundingClientRect().height),
    );
  const duration = FIRST_MESSAGE_DURATION_MS[origin.style] / origin.speed;
  const options = { duration, easing: EASING };
  const x = previous.surface.left - next.surface.left;
  // A folded composer becomes the message, so a fresh one rises into the dock instead.
  const y = fold ? group.offsetHeight : previous.surface.top - next.surface.top;
  const banner = composerBanner(group);
  const moved = banner && previous.banner?.height && next.banner?.height ? previous.banner : null;
  // Without a deck the usage card sits below the draft editor and above the docked one.
  const crossesEditor = moved !== null && moved.top >= previous.surface.bottom && y < 0;
  const parts: Animation[] = [];
  if (banner && moved && next.banner && !fold) {
    parts.push(
      crossesEditor
        ? fade(banner, 0, 1, duration * 0.35, duration * 0.7)
        : banner.animate(
            [
              {
                transform: shift(
                  moved.left - next.banner.left - x,
                  moved.top - next.banner.top - y,
                ),
              },
              { transform: REST },
            ],
            options,
          ),
    );
  }
  const copy = previous.copy;
  if (copy && previous.rect) {
    origin.old = showOldComposer(
      copy,
      previous.rect,
      previous.surface,
      fold || crossesEditor,
      origin.speed,
    );
    if (!fold) {
      // In step with the docking composer below it, whose controls differ from the draft's.
      parts.push(copy.animate([{ transform: REST }, { transform: shift(-x, -y) }], options));
      origin.old.dismiss();
    }
  }
  if (fold) parts.push(fade(group, 0, 1, duration * 0.1, duration * 0.5));
  const animation = group.animate([{ transform: shift(x, y) }, { transform: REST }], options);
  const release = () => {
    for (const part of parts) part.cancel();
    unpin?.();
    copy?.remove();
  };
  void animation.finished.then(release, release);
  return animation;
}
