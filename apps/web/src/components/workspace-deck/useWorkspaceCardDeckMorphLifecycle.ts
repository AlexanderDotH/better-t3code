import { animationDuration } from "~/animationSpeed";
import { useStableCallback } from "~/hooks/useStableCallback";
import {
  type AnimationEvent,
  type TransitionEvent as ReactTransitionEvent,
  useEffect,
  useLayoutEffect,
} from "react";

import {
  buildSurfaceMorphDescriptor,
  createSurfaceMorphCoordinator,
  SURFACE_MORPH_EXIT_DURATION_MS,
  SURFACE_MORPH_SECONDARY_DURATION_MS,
} from "../chat/surfaceMorph";
import {
  resolveWorkspaceDeckCompactHeight,
  resolveWorkspaceDeckDirection,
  resolveWorkspaceDeckMorphRoles,
  type WorkspaceDeckSelectionMode,
} from "./workspaceCardDeck.logic";
import {
  adaptWorkspaceDeckFrameMorphDescriptor,
  captureWorkspaceDeckSurface,
  createWorkspaceDeckGhost,
  createWorkspaceDeckMorphProxy,
  createWorkspaceDeckMotionProxy,
  disposeWorkspaceDeckMorph,
  markWorkspaceDeckMorphSurface,
  type WorkspaceDeckMorphCapture,
  type WorkspaceDeckMorphIntent,
  type WorkspaceDeckSurfaceSnapshot,
} from "./workspaceCardDeck.morph";
import {
  buildWorkspaceDeckMotionPlan,
  workspaceDeckFadeKeyframes,
  workspaceDeckLandingFades,
  workspaceDeckMotionDurationMs,
  workspaceDeckOrbitKeyframes,
  workspaceDeckOrbitTriggerKeyframes,
  workspaceDeckRideKeyframes,
  type WorkspaceDeckMotionStyle,
} from "./workspaceCardDeck.motion";
import {
  findWorkspaceDeckCompactContent,
  findWorkspaceDeckCompactSurface,
  readNaturalCompactBlockSize,
  type WorkspaceDeckMeasurements,
} from "./useWorkspaceCardDeckMeasurements";
import { useWorkspaceCardDeckRetainedState } from "./useWorkspaceCardDeckRetainedState";

const TRANSITION_FALLBACK_SLACK_MS = 120;
const PEEK_CONTENT_SELECTOR = ".workspace-card-deck__peek-content";
const PEEK_TRIGGER_SELECTOR = "[data-workspace-card-peek-trigger]";
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function useWorkspaceCardDeckMorphLifecycle<CardId extends string>(input: {
  readonly activeCard: CardId;
  readonly cardIds: readonly CardId[];
  readonly compactHeightReferenceCard: CardId;
  readonly expandedCard: CardId | null;
  readonly focusDestination: (cardId: CardId) => void;
  readonly intrinsicElementRefs: WorkspaceDeckMeasurements<CardId>["intrinsicElementRefs"];
  readonly measurements: WorkspaceDeckMeasurements<CardId>["measurements"];
  readonly motionStyle: WorkspaceDeckMotionStyle;
  readonly onExpandedCardCollapseComplete: ((cardId: CardId) => void) | undefined;
  readonly prefersReducedMotion: boolean;
  readonly requestedActiveCard: CardId;
  readonly resetKey: string;
  readonly selectionMode: WorkspaceDeckSelectionMode;
}) {
  const retained = useWorkspaceCardDeckRetainedState({
    activeCard: input.activeCard,
    cardIds: input.cardIds,
    expandedCard: input.expandedCard,
    onExpandedCardCollapseComplete: input.onExpandedCardCollapseComplete,
    resetKey: input.resetKey,
  });
  const {
    activeExpansionMorphRef,
    activeMorphRef,
    cardIdsRef,
    collapseCompleteCallbackRef,
    collapsingCard,
    collapsingCardRef,
    deckRef,
    expansionMorphTokenRef,
    morphFrontRefs,
    morphHostRefs,
    peekSlotRefs,
    pendingMorphCaptureRef,
    pendingMorphIntentRef,
    previousActiveCardRef,
    previousCollapseResetKeyRef,
    previousExpandedCardRef,
    previousMorphExpandedCardRef,
    previousMorphResetKeyRef,
    previousResetKeyRef,
    setCollapsingCard,
    setFrozenCompactHeight,
    setTransition,
    surfaceSnapshotByCardRef,
    transition,
    transitionRef,
    transitionTokenRef,
  } = retained;

  const cleanupActiveMorph = useStableCallback(() => {
    const activeMorph = activeMorphRef.current;
    if (activeMorph === null) return;
    activeMorphRef.current = null;
    disposeWorkspaceDeckMorph(activeMorph);
  });

  const cleanupExpansionMorph = useStableCallback(() => {
    const activeMorph = activeExpansionMorphRef.current;
    if (activeMorph === null) return;
    activeExpansionMorphRef.current = null;
    disposeWorkspaceDeckMorph(activeMorph);
  });

  const findPeek = (cardId: CardId) => {
    const slot = peekSlotRefs.current.get(cardId);
    return slot?.querySelector<HTMLElement>("[data-workspace-card-peek]") ?? null;
  };

  const capturePeekSurface = (cardId: CardId) => {
    const peek = findPeek(cardId);
    return peek ? captureWorkspaceDeckSurface(peek) : null;
  };

  const captureMorphRequest = (intent: WorkspaceDeckMorphIntent<CardId>) => {
    const activeIntrinsic = input.intrinsicElementRefs.current.get(intent.fromId);
    if (!activeIntrinsic) return null;
    const activeProxy = morphHostRefs.current
      .get(intent.fromId)
      ?.querySelector<HTMLElement>('[data-surface-morph-proxy^="deck-"]');
    const activeSurface =
      activeProxy ??
      findWorkspaceDeckCompactSurface(
        activeIntrinsic,
        findWorkspaceDeckCompactContent(activeIntrinsic) ?? activeIntrinsic,
      );
    const peeks = new Map<CardId, WorkspaceDeckSurfaceSnapshot>();
    for (const cardId of cardIdsRef.current) {
      const snapshot = capturePeekSurface(cardId);
      if (snapshot) peeks.set(cardId, snapshot);
    }
    if (!peeks.has(intent.toId)) return null;
    const animated = input.selectionMode === "animate" && !input.prefersReducedMotion;
    const incomingPeek = findPeek(intent.toId);
    const incomingLabel = incomingPeek?.querySelector<HTMLElement>(PEEK_CONTENT_SELECTOR);
    return {
      ...intent,
      active: captureWorkspaceDeckSurface(activeSurface),
      incomingLabelGhost:
        animated && incomingPeek && incomingLabel
          ? createWorkspaceDeckGhost(incomingLabel, { chromeless: false, frame: incomingPeek })
          : null,
      // A frame caught mid-flight has no card of its own to copy.
      outgoingGhost:
        animated && !activeProxy
          ? createWorkspaceDeckGhost(activeSurface, { chromeless: true })
          : null,
      peeks,
    } satisfies WorkspaceDeckMorphCapture<CardId>;
  };

  const finishTransition = useStableCallback((token?: number) => {
    const currentTransition = transitionRef.current;
    if (currentTransition === null) return;
    if (token !== undefined && currentTransition.token !== token) return;
    cleanupActiveMorph();
    pendingMorphCaptureRef.current = null;
    pendingMorphIntentRef.current = null;
    input.focusDestination(currentTransition.toId);
    transitionRef.current = null;
    setTransition(null);
    setFrozenCompactHeight(null);
  });

  const cancelCollapse = () => {
    collapsingCardRef.current = null;
    setCollapsingCard(null);
  };

  const finishCollapse = useStableCallback(() => {
    const collapsedCard = collapsingCardRef.current;
    if (collapsedCard === null) return;
    cleanupExpansionMorph();
    const pendingIntent = pendingMorphIntentRef.current;
    if (pendingIntent?.fromId === collapsedCard) {
      pendingMorphCaptureRef.current = captureMorphRequest(pendingIntent);
    }
    collapsingCardRef.current = null;
    setCollapsingCard(null);
    collapseCompleteCallbackRef.current?.(collapsedCard);
  });

  useIsomorphicLayoutEffect(() => {
    const resetChanged = previousCollapseResetKeyRef.current !== input.resetKey;
    previousCollapseResetKeyRef.current = input.resetKey;
    const previousExpandedCard = previousExpandedCardRef.current;
    previousExpandedCardRef.current = input.expandedCard;

    if (resetChanged) {
      cancelCollapse();
      return;
    }
    if (input.expandedCard !== null) {
      cancelCollapse();
      return;
    }
    if (previousExpandedCard === null) return;

    collapsingCardRef.current = previousExpandedCard;
    setCollapsingCard(previousExpandedCard);
  }, [
    cancelCollapse,
    collapsingCardRef,
    input.expandedCard,
    input.resetKey,
    previousCollapseResetKeyRef,
    previousExpandedCardRef,
    setCollapsingCard,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the collapse completion timer until the CSS viewport transition finishes
  useEffect(() => {
    if (collapsingCard === null) return;
    if (input.prefersReducedMotion || input.selectionMode === "immediate") {
      finishCollapse();
      return;
    }
    const fallback = window.setTimeout(
      finishCollapse,
      animationDuration("cards", SURFACE_MORPH_EXIT_DURATION_MS) + 60,
    );
    return () => window.clearTimeout(fallback);
  }, [collapsingCard, finishCollapse, input.prefersReducedMotion, input.selectionMode]);

  useIsomorphicLayoutEffect(() => {
    const resetChanged = previousResetKeyRef.current !== input.resetKey;
    previousResetKeyRef.current = input.resetKey;
    if (resetChanged) {
      cleanupActiveMorph();
      previousActiveCardRef.current = input.activeCard;
      pendingMorphCaptureRef.current = null;
      pendingMorphIntentRef.current = null;
      transitionRef.current = null;
      setTransition(null);
      setFrozenCompactHeight(null);
      return;
    }

    const previousActiveCard = previousActiveCardRef.current;
    if (previousActiveCard === input.activeCard) return;
    previousActiveCardRef.current = input.activeCard;
    cleanupExpansionMorph();

    const direction = resolveWorkspaceDeckDirection(
      input.cardIds,
      previousActiveCard,
      input.activeCard,
    );
    const activeCardWasRemoved = !input.cardIds.includes(input.requestedActiveCard);
    if (
      direction === null ||
      activeCardWasRemoved ||
      input.selectionMode === "immediate" ||
      input.prefersReducedMotion
    ) {
      cleanupActiveMorph();
      pendingMorphCaptureRef.current = null;
      pendingMorphIntentRef.current = null;
      transitionRef.current = null;
      setTransition(null);
      setFrozenCompactHeight(null);
      input.focusDestination(input.activeCard);
      return;
    }

    const incomingIntrinsic = input.intrinsicElementRefs.current.get(input.activeCard);
    // A card that sets its own height has no measurement on the commit that mounts it. Holding
    // the outgoing height instead would move the deck when the transition ends.
    const ownHeight =
      input.compactHeightReferenceCard === input.activeCard && incomingIntrinsic
        ? readNaturalCompactBlockSize(incomingIntrinsic)
        : 0;
    const compactHeight =
      Number.isFinite(ownHeight) && ownHeight > 0
        ? ownHeight
        : resolveWorkspaceDeckCompactHeight({
            activeCard: previousActiveCard,
            cardIds: input.cardIds,
            referenceCard: input.compactHeightReferenceCard,
            measurements: input.measurements,
          });
    const capture = pendingMorphCaptureRef.current;
    const capturedIntentMatches =
      capture?.fromId === previousActiveCard && capture.toId === input.activeCard;
    const motion =
      capturedIntentMatches && typeof incomingIntrinsic?.animate === "function"
        ? "morph"
        : "fallback";
    transitionTokenRef.current += 1;
    const nextTransition = {
      fromId: previousActiveCard,
      toId: input.activeCard,
      direction,
      motion,
      token: transitionTokenRef.current,
    } as const;
    setFrozenCompactHeight(compactHeight);
    transitionRef.current = nextTransition;
    setTransition(nextTransition);
  }, [
    cleanupActiveMorph,
    cleanupExpansionMorph,
    input.activeCard,
    input.cardIds,
    input.compactHeightReferenceCard,
    input.focusDestination,
    input.intrinsicElementRefs,
    input.measurements,
    input.prefersReducedMotion,
    input.requestedActiveCard,
    input.resetKey,
    input.selectionMode,
    pendingMorphCaptureRef,
    pendingMorphIntentRef,
    previousActiveCardRef,
    previousResetKeyRef,
    setFrozenCompactHeight,
    setTransition,
    transitionRef,
    transitionTokenRef,
  ]);

  useIsomorphicLayoutEffect(() => {
    if ((input.selectionMode !== "immediate" && !input.prefersReducedMotion) || transition === null)
      return;
    cleanupActiveMorph();
    input.focusDestination(input.activeCard);
    transitionRef.current = null;
    setTransition(null);
    setFrozenCompactHeight(null);
  }, [
    cleanupActiveMorph,
    input.activeCard,
    input.focusDestination,
    input.prefersReducedMotion,
    input.selectionMode,
    setFrozenCompactHeight,
    setTransition,
    transition,
    transitionRef,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the transition fallback timer until the native animation completes
  useEffect(() => {
    if (transition === null) return;
    const fallback = window.setTimeout(
      () => finishTransition(transition.token),
      animationDuration("cards", workspaceDeckMotionDurationMs(input.motionStyle)) +
        TRANSITION_FALLBACK_SLACK_MS,
    );
    return () => window.clearTimeout(fallback);
  }, [finishTransition, input.motionStyle, transition]);

  useIsomorphicLayoutEffect(() => {
    if (transition?.motion !== "morph") return;
    if (transitionRef.current !== transition) return;
    // Content and measurement updates must not replay an already running transition.
    if (activeMorphRef.current?.token === transition.token) return;
    const capture = pendingMorphCaptureRef.current;
    if (
      capture === null ||
      capture.fromId !== transition.fromId ||
      capture.toId !== transition.toId
    ) {
      transitionRef.current = { ...transition, motion: "fallback" };
      setTransition(transitionRef.current);
      return;
    }

    const incomingIntrinsic = input.intrinsicElementRefs.current.get(transition.toId);
    const incomingHost = morphHostRefs.current.get(transition.toId);
    const incomingFront = morphFrontRefs.current.get(transition.toId);
    const incomingContent = incomingIntrinsic
      ? findWorkspaceDeckCompactContent(incomingIntrinsic)
      : null;
    const sourcePeek = capture.peeks.get(transition.toId);
    const targetPeekElement = findPeek(transition.fromId);
    const targetPeek = targetPeekElement ? captureWorkspaceDeckSurface(targetPeekElement) : null;
    if (
      !incomingIntrinsic ||
      !incomingHost ||
      !incomingFront ||
      !sourcePeek ||
      !targetPeekElement ||
      !targetPeek
    ) {
      transitionRef.current = { ...transition, motion: "fallback" };
      setTransition(transitionRef.current);
      return;
    }

    const incomingSurface = findWorkspaceDeckCompactSurface(
      incomingIntrinsic,
      incomingContent ?? incomingIntrinsic,
    );
    const incomingTarget = captureWorkspaceDeckSurface(incomingSurface);
    const plan = buildWorkspaceDeckMotionPlan({
      direction: transition.direction,
      incoming: { from: sourcePeek.geometry, to: incomingTarget.geometry },
      outgoing: { from: capture.active.geometry, to: targetPeek.geometry },
      style: input.motionStyle,
    });
    const orbitId = resolveWorkspaceDeckMorphRoles(
      input.cardIds,
      transition.fromId,
      transition.toId,
    ).find((role) => role.morph === "orbiting")?.id;
    const orbitPeek = orbitId === undefined ? null : findPeek(orbitId);
    const orbitFrom = orbitId === undefined ? undefined : capture.peeks.get(orbitId);

    cleanupActiveMorph();
    try {
      const durationMs = animationDuration("cards", plan.durationMs);
      const options = { duration: durationMs, easing: "linear", fill: "both" } as const;
      const incomingProxy = createWorkspaceDeckMotionProxy({
        behindFrom: null,
        durationMs,
        from: sourcePeek.appearance,
        ghost: capture.incomingLabelGhost,
        host: incomingHost,
        liftOffset: plan.lift?.body === "incoming" ? plan.lift.offset : null,
        motion: plan.incoming,
        role: "incoming",
        to: incomingTarget.appearance,
      });
      // The outgoing frame sits in the layer above the card's content, so it can cover it.
      const outgoingProxy = createWorkspaceDeckMotionProxy({
        behindFrom: plan.outgoingBehindFrom,
        durationMs,
        from: capture.active.appearance,
        ghost: capture.outgoingGhost,
        host: incomingFront,
        liftOffset: plan.lift?.body === "outgoing" ? plan.lift.offset : null,
        motion: plan.outgoing,
        role: "outgoing",
        to: targetPeek.appearance,
      });
      const animations: Animation[] = [...incomingProxy.animations, ...outgoingProxy.animations];
      activeMorphRef.current = {
        animations,
        cleanupCallbacks: [markWorkspaceDeckMorphSurface(incomingSurface)],
        coordinators: [],
        proxies: [incomingProxy.element, outgoingProxy.element],
        token: transition.token,
      };
      animations.push(
        incomingSurface.animate(workspaceDeckRideKeyframes(plan.incoming.path), options),
        (incomingContent ?? incomingSurface).animate(
          workspaceDeckFadeKeyframes(plan.incoming.content),
          options,
        ),
        targetPeekElement.animate(
          workspaceDeckFadeKeyframes(workspaceDeckLandingFades(plan.outgoing.label).peek),
          options,
        ),
      );
      if (orbitPeek && orbitFrom) {
        const orbit = workspaceDeckOrbitKeyframes({
          from: orbitFrom.geometry,
          orbit: plan.orbit,
          to: captureWorkspaceDeckSurface(orbitPeek).geometry,
        });
        animations.push(orbitPeek.animate(orbit, options));
        const orbitTrigger = orbitPeek.querySelector<HTMLElement>(PEEK_TRIGGER_SELECTOR);
        if (orbitTrigger) {
          animations.push(orbitTrigger.animate(workspaceDeckOrbitTriggerKeyframes(orbit), options));
        }
      }

      const completionAnimation = incomingProxy.travel;
      if (!completionAnimation) {
        cleanupActiveMorph();
        transitionRef.current = { ...transition, motion: "fallback" };
        setTransition(transitionRef.current);
        return;
      }
      const settleTransition = () => {
        if (activeMorphRef.current?.token === transition.token) {
          finishTransition(transition.token);
        }
      };
      void completionAnimation.finished.then(settleTransition, settleTransition);
    } catch {
      cleanupActiveMorph();
      transitionRef.current = { ...transition, motion: "fallback" };
      setTransition(transitionRef.current);
    }
  }, [
    activeMorphRef,
    cleanupActiveMorph,
    findPeek,
    finishTransition,
    input.cardIds,
    input.intrinsicElementRefs,
    input.motionStyle,
    morphFrontRefs,
    morphHostRefs,
    pendingMorphCaptureRef,
    setTransition,
    transition,
    transitionRef,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles running native morph animations when browser geometry or navigation changes
  useEffect(() => {
    if (transition?.motion !== "morph") return;
    const token = transition.token;
    const settle = () => finishTransition(token);
    const settleWhenHidden = () => {
      if (document.hidden) settle();
    };
    // The timeline beside the deck scrolls to follow the composer's height; only a scroller that
    // holds the deck moves it.
    const settleWhenDeckScrolls = (event: Event) => {
      const deck = deckRef.current;
      if (deck && event.target instanceof Node && !event.target.contains(deck)) return;
      settle();
    };
    window.addEventListener("resize", settle);
    window.addEventListener("scroll", settleWhenDeckScrolls, true);
    window.addEventListener("pagehide", settle);
    window.addEventListener("popstate", settle);
    window.addEventListener("hashchange", settle);
    document.addEventListener("visibilitychange", settleWhenHidden);
    return () => {
      window.removeEventListener("resize", settle);
      window.removeEventListener("scroll", settleWhenDeckScrolls, true);
      window.removeEventListener("pagehide", settle);
      window.removeEventListener("popstate", settle);
      window.removeEventListener("hashchange", settle);
      document.removeEventListener("visibilitychange", settleWhenHidden);
    };
  }, [deckRef, finishTransition, transition]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes native animations and their proxy DOM nodes when the deck unmounts
  useEffect(
    () => () => {
      cleanupActiveMorph();
      cleanupExpansionMorph();
    },
    [cleanupActiveMorph, cleanupExpansionMorph],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the deck DOM to CSS animation cancellation
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck) return;
    const onAnimationCancel = (event: Event) => {
      if (!(event.target instanceof HTMLElement)) return;
      if (!event.target.hasAttribute("data-transition-role")) return;
      const currentTransition = transitionRef.current;
      if (currentTransition?.motion !== "fallback") return;
      finishTransition(currentTransition.token);
    };
    deck.addEventListener("animationcancel", onAnimationCancel);
    return () => deck.removeEventListener("animationcancel", onAnimationCancel);
  }, [deckRef, finishTransition, transitionRef]);

  useIsomorphicLayoutEffect(() => {
    const resetChanged = previousMorphResetKeyRef.current !== input.resetKey;
    previousMorphResetKeyRef.current = input.resetKey;
    const previousExpandedCard = previousMorphExpandedCardRef.current;
    previousMorphExpandedCardRef.current = input.expandedCard;
    const changedCard = input.expandedCard ?? previousExpandedCard ?? input.activeCard;

    const intrinsic = input.intrinsicElementRefs.current.get(changedCard);
    const host = morphHostRefs.current.get(changedCard);
    const compactContent = intrinsic ? findWorkspaceDeckCompactContent(intrinsic) : null;
    if (!intrinsic || !host) return;
    const surface = findWorkspaceDeckCompactSurface(intrinsic, compactContent ?? intrinsic);
    const currentSnapshot = captureWorkspaceDeckSurface(surface);
    const previousSnapshot = surfaceSnapshotByCardRef.current.get(changedCard);
    surfaceSnapshotByCardRef.current.set(changedCard, currentSnapshot);

    const expansionChanged = previousExpandedCard !== input.expandedCard;
    if (
      !expansionChanged ||
      !previousSnapshot ||
      resetChanged ||
      input.prefersReducedMotion ||
      input.selectionMode === "immediate" ||
      typeof intrinsic.animate !== "function"
    ) {
      cleanupExpansionMorph();
      return;
    }

    const visibleProxy = activeExpansionMorphRef.current
      ? host.querySelector<HTMLElement>('[data-surface-morph-proxy^="deck-"]')
      : null;
    const fromSnapshot = visibleProxy
      ? captureWorkspaceDeckSurface(visibleProxy)
      : previousSnapshot;
    cleanupExpansionMorph();
    const opening = input.expandedCard === changedCard;
    const duration = animationDuration(
      "cards",
      opening ? SURFACE_MORPH_SECONDARY_DURATION_MS : SURFACE_MORPH_EXIT_DURATION_MS,
    );
    const descriptor = buildSurfaceMorphDescriptor({
      durationMs: duration,
      from: fromSnapshot.geometry,
      to: currentSnapshot.geometry,
    });
    const proxyDescriptor = adaptWorkspaceDeckFrameMorphDescriptor(descriptor);
    try {
      const proxy = createWorkspaceDeckMorphProxy({
        descriptor: proxyDescriptor,
        from: fromSnapshot.appearance,
        host,
        role: opening ? "incoming" : "outgoing",
        to: currentSnapshot.appearance,
      });
      const coordinator = createSurfaceMorphCoordinator({
        documentTarget: null,
        reducedMotion: () => input.prefersReducedMotion,
        windowTarget: null,
      });
      const deck = deckRef.current;
      if (deck) deck.dataset.deckExpansionMorph = opening ? "opening" : "closing";
      expansionMorphTokenRef.current += 1;
      const token = expansionMorphTokenRef.current;
      const cleanupCallbacks = [
        markWorkspaceDeckMorphSurface(surface),
        () => {
          if (deck) delete deck.dataset.deckExpansionMorph;
        },
      ];
      const animations = [
        proxy.appearanceAnimation,
        proxy.geometryAnimation,
        proxy.cornerAnimation,
      ].filter((animation): animation is Animation => animation !== null);
      activeExpansionMorphRef.current = {
        animations,
        cleanupCallbacks,
        coordinators: [coordinator],
        proxies: [proxy.element],
        token,
      };
      const run = coordinator.run({
        animationId: `workspace-deck-${opening ? "expand" : "collapse"}-${String(changedCard)}`,
        durationMs: duration,
        element: intrinsic,
        from: fromSnapshot.geometry,
        to: currentSnapshot.geometry,
      });
      if (!run.started) {
        cleanupExpansionMorph();
        return;
      }
      void run.finished.then(() => {
        if (activeExpansionMorphRef.current?.token === token) cleanupExpansionMorph();
      });
    } catch {
      cleanupExpansionMorph();
    }
  }, [
    activeExpansionMorphRef,
    cleanupExpansionMorph,
    deckRef,
    expansionMorphTokenRef,
    input.activeCard,
    input.expandedCard,
    input.intrinsicElementRefs,
    input.prefersReducedMotion,
    input.resetKey,
    input.selectionMode,
    morphHostRefs,
    previousMorphExpandedCardRef,
    previousMorphResetKeyRef,
    surfaceSnapshotByCardRef,
  ]);

  const registerMorphHost = (cardId: CardId, element: HTMLDivElement | null) => {
    if (element === null) {
      morphHostRefs.current.delete(cardId);
      return;
    }
    morphHostRefs.current.set(cardId, element);
  };

  const registerMorphFront = (cardId: CardId, element: HTMLDivElement | null) => {
    if (element === null) {
      morphFrontRefs.current.delete(cardId);
      return;
    }
    morphFrontRefs.current.set(cardId, element);
  };

  const registerPeekSlot = (cardId: CardId, element: HTMLDivElement | null) => {
    if (element === null) {
      peekSlotRefs.current.delete(cardId);
      return;
    }
    peekSlotRefs.current.set(cardId, element);
  };

  const onMotionEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLElement)) return;
    if (event.target.dataset.transitionRole !== "incoming") return;
    const currentTransition = transitionRef.current;
    if (currentTransition?.motion !== "fallback") return;
    finishTransition(currentTransition.token);
  };

  const onViewportTransitionEnd = (event: ReactTransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "height") return;
    finishCollapse();
  };

  return {
    ...retained,
    captureMorphRequest,
    cleanupActiveMorph,
    onMotionEnd,
    onViewportTransitionEnd,
    registerMorphFront,
    registerMorphHost,
    registerPeekSlot,
  };
}
