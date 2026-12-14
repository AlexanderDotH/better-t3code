import {
  captureFirstComposer,
  dismissDraftHeadline,
  dockFirstComposer,
  type FirstMessageOrigin,
} from "./firstMessageTransition";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useLayoutEffect, useRef } from "react";
import {
  DRAFT_HERO_TRANSITION_ANIMATION_ID,
  DRAFT_HERO_TRANSITION_EASING,
} from "./draftHeroTransition";

export function useDraftHeroLayoutTransition(
  isDraftHeroState: boolean,
  animationsActive: boolean,
  animationDurationMs: number,
) {
  const transitionGroupRef = useRef<HTMLDivElement | null>(null);
  const composerAnchorRef = useRef<HTMLDivElement | null>(null);
  const previousStateRef = useRef(isDraftHeroState);
  const previousComposerRectRef = useRef<DOMRect | null>(null);
  const animationRef = useRef<Animation | null>(null);
  const firstTransitionRef = useRef<
    { message: FirstMessageOrigin; composer: ReturnType<typeof captureFirstComposer> } | undefined
  >(undefined);
  const captureComposerRect = useStableCallback((message: FirstMessageOrigin | undefined) => {
    const group = transitionGroupRef.current;
    previousComposerRectRef.current = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    firstTransitionRef.current =
      message && group ? { message, composer: captureFirstComposer(group, message) } : undefined;
    if (message && group) dismissDraftHeadline(group, message.speed);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the committed composer rect and starts a FLIP Web Animation before paint
  useLayoutEffect(() => {
    const transitionGroup = transitionGroupRef.current;
    const nextComposerRect = composerAnchorRef.current?.getBoundingClientRect() ?? null;
    const stateChanged = previousStateRef.current !== isDraftHeroState;
    const mobileComposerTransitionActive =
      typeof document !== "undefined" &&
      document.documentElement.dataset.mobileComposerRouteTransition === "true";

    animationRef.current?.cancel();
    animationRef.current = null;
    const previousComposerRect = previousComposerRectRef.current;
    const transition = !isDraftHeroState ? firstTransitionRef.current : undefined;
    firstTransitionRef.current = undefined;
    if (
      stateChanged &&
      (transition || animationsActive) &&
      !mobileComposerTransitionActive &&
      transitionGroup &&
      previousComposerRect &&
      nextComposerRect &&
      typeof transitionGroup.animate === "function"
    ) {
      const translateX = previousComposerRect.left - nextComposerRect.left;
      const translateY = previousComposerRect.top - nextComposerRect.top;
      if (transition || Math.abs(translateX) >= 0.5 || Math.abs(translateY) >= 0.5) {
        const animation = transition
          ? dockFirstComposer(transitionGroup, transition.message, transition.composer)
          : transitionGroup.animate(
              [
                { transform: `translate3d(${translateX}px, ${translateY}px, 0)` },
                { transform: "translate3d(0, 0, 0)" },
              ],
              {
                duration: animationDurationMs,
                easing: DRAFT_HERO_TRANSITION_EASING,
              },
            );
        animation.id = DRAFT_HERO_TRANSITION_ANIMATION_ID;
        animationRef.current = animation;
        void animation.finished
          .catch(() => undefined)
          .then(() => {
            if (animationRef.current === animation) animationRef.current = null;
          });
      }
    }
    previousStateRef.current = isDraftHeroState;
    previousComposerRectRef.current = nextComposerRect;
  }, [animationDurationMs, animationsActive, isDraftHeroState]);

  return { transitionGroupRef, composerAnchorRef, captureComposerRect } as const;
}
