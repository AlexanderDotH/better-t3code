import { type CSSProperties, useSyncExternalStore } from "react";

import { cn } from "~/lib/utils";

import {
  resolveWorkspaceDeckCompactHeight,
  type WorkspaceDeckDirection,
  type WorkspaceDeckPosition,
  type WorkspaceDeckSelectionMode,
  type WorkspaceDeckTransition,
} from "./workspaceCardDeck.logic";
import {
  prepareWorkspaceCardDeckView,
  type WorkspaceDeckCardDefinition,
} from "./workspaceCardDeck.model";
import {
  DEFAULT_WORKSPACE_DECK_MOTION_STYLE,
  type WorkspaceDeckMotionStyle,
} from "./workspaceCardDeck.motion";
import { WorkspaceCardDeckBody, WorkspaceCardDeckPeeks } from "./WorkspaceCardDeckPresentation";
import { useWorkspaceCardDeckActivation } from "./useWorkspaceCardDeckActivation";
import { useWorkspaceCardDeckMeasurements } from "./useWorkspaceCardDeckMeasurements";
import { useWorkspaceCardDeckMorphLifecycle } from "./useWorkspaceCardDeckMorphLifecycle";
import { useWorkspaceCardDeckNavigation } from "./useWorkspaceCardDeckNavigation";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export interface WorkspaceCardDeckProps<CardId extends string> {
  readonly activeCard: CardId;
  readonly cards: readonly WorkspaceDeckCardDefinition<CardId>[];
  readonly compactHeightReferenceCard: CardId;
  readonly expandedCard: CardId | null;
  readonly resetKey: string;
  readonly selectionMode: WorkspaceDeckSelectionMode;
  readonly onRequestCard: (cardId: CardId, direction: WorkspaceDeckDirection) => boolean | void;
  readonly onExpandedCardCollapseComplete?: (cardId: CardId) => void;
  readonly selectionLocked?: boolean;
  readonly motionStyle?: WorkspaceDeckMotionStyle;
  readonly className?: string;
}

interface WorkspaceDeckStyle extends CSSProperties {
  "--workspace-card-deck-compact-height"?: string;
  "--workspace-card-deck-expanded-height"?: string;
}

function readReducedMotionPreference(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

function subscribeReducedMotionPreference(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotionPreference,
    readReducedMotionPreference,
    () => false,
  );
}

function workspaceDeckStyle(input: {
  readonly activeCardExpanded: boolean;
  readonly compactHeight: number | null;
  readonly expandedHeight: number | null;
}): WorkspaceDeckStyle {
  return {
    ...(input.compactHeight === null
      ? {}
      : { "--workspace-card-deck-compact-height": `${input.compactHeight}px` }),
    ...(!input.activeCardExpanded || input.expandedHeight === null
      ? {}
      : { "--workspace-card-deck-expanded-height": `${input.expandedHeight}px` }),
  };
}

export function WorkspaceCardDeck<CardId extends string>(props: WorkspaceCardDeckProps<CardId>) {
  const view = prepareWorkspaceCardDeckView({
    activeCard: props.activeCard,
    cards: props.cards,
    compactHeightReferenceCard: props.compactHeightReferenceCard,
  });
  const prefersReducedMotion = usePrefersReducedMotion();
  const navigation = useWorkspaceCardDeckNavigation<CardId>();
  const measurements = useWorkspaceCardDeckMeasurements({
    cardIds: view.cardIds,
    compactHeightReferenceCard: view.compactHeightReferenceCard,
    expandedCard: props.expandedCard,
    resetKey: props.resetKey,
  });
  const {
    activeCardRef,
    captureMorphRequest,
    cleanupActiveMorph,
    collapsingCard,
    deckRef,
    expandedCardRef,
    frozenCompactHeight,
    onMotionEnd,
    onViewportTransitionEnd,
    pendingMorphCaptureRef,
    pendingMorphIntentRef,
    registerMorphFront,
    registerMorphHost,
    registerPeekSlot,
    transition,
  } = useWorkspaceCardDeckMorphLifecycle({
    activeCard: view.activeCard,
    cardIds: view.cardIds,
    compactHeightReferenceCard: view.compactHeightReferenceCard,
    expandedCard: props.expandedCard,
    focusDestination: navigation.focusDestination,
    intrinsicElementRefs: measurements.intrinsicElementRefs,
    measurements: measurements.measurements,
    motionStyle: props.motionStyle ?? DEFAULT_WORKSPACE_DECK_MOTION_STYLE,
    onExpandedCardCollapseComplete: props.onExpandedCardCollapseComplete,
    prefersReducedMotion,
    requestedActiveCard: props.activeCard,
    resetKey: props.resetKey,
    selectionMode: props.selectionMode,
  });
  const interactionLocked = collapsingCard !== null || props.selectionLocked === true;
  const requestActivation = useWorkspaceCardDeckActivation({
    activeCardRef: activeCardRef,
    captureMorphRequest: captureMorphRequest,
    cleanupActiveMorph: cleanupActiveMorph,
    expandedCardRef: expandedCardRef,
    interactionLocked,
    onRequestCard: props.onRequestCard,
    pendingMorphCaptureRef: pendingMorphCaptureRef,
    pendingMorphIntentRef: pendingMorphIntentRef,
  });
  const compactHeight = resolveWorkspaceDeckCompactHeight({
    activeCard: view.activeCard,
    cardIds: view.cardIds,
    frozenHeight: frozenCompactHeight,
    referenceCard: view.compactHeightReferenceCard,
    measurements: measurements.measurements,
  });
  const activeExpandedHeight =
    measurements.expandedMeasurement?.id === view.activeCard
      ? measurements.expandedMeasurement.height
      : null;
  const style = workspaceDeckStyle({
    activeCardExpanded: props.expandedCard === view.activeCard,
    compactHeight,
    expandedHeight: activeExpandedHeight,
  });

  return (
    <div
      ref={deckRef}
      className={cn("workspace-card-deck", props.className)}
      data-workspace-card-deck="true"
      data-deck-animations={props.selectionMode === "animate" && !prefersReducedMotion}
      data-active-card={view.activeCard}
      data-deck-collapsing={collapsingCard ?? undefined}
      data-expanded-card={props.expandedCard ?? undefined}
      data-deck-transition={transition?.direction}
      data-deck-motion={transition?.motion}
      data-deck-transition-token={transition?.token}
      onAnimationEnd={onMotionEnd}
    >
      <div
        className="workspace-card-deck__viewport"
        data-height-ready={compactHeight !== null ? "true" : undefined}
        data-natural-height={
          (view.activeCard === view.compactHeightReferenceCard &&
            props.expandedCard !== view.activeCard &&
            collapsingCard === null &&
            transition === null) ||
          undefined
        }
        data-expanded={props.expandedCard === view.activeCard ? "true" : undefined}
        data-collapsing={collapsingCard !== null ? "true" : undefined}
        onTransitionCancel={onViewportTransitionEnd}
        onTransitionEnd={onViewportTransitionEnd}
        style={style}
      >
        {props.cards
          .filter(
            (card) => card.id === view.activeCard || card.id === view.compactHeightReferenceCard,
          )
          .map((card) => (
            <WorkspaceCardDeckBody
              key={card.id}
              activeCard={view.activeCard}
              card={card}
              expandedCard={props.expandedCard}
              transition={transition}
              recordFocusedElement={navigation.recordFocusedElement}
              registerIntrinsicElement={measurements.registerIntrinsicElement}
              registerMorphFront={registerMorphFront}
              registerMorphHost={registerMorphHost}
              registerSection={navigation.registerSection}
            />
          ))}
      </div>

      <WorkspaceCardDeckPeeks
        clearKeyboardActivation={navigation.clearKeyboardActivation}
        interactionLocked={interactionLocked}
        onRequestActivation={requestActivation}
        peeks={view.peekCards}
        nextPeekFallback={view.activeCardDefinition.nextPeekFallback}
        recordKeyboardActivation={navigation.recordKeyboardActivation}
        registerPeekSlot={registerPeekSlot}
      />
    </div>
  );
}

export type { WorkspaceDeckCardDefinition } from "./workspaceCardDeck.model";
export type { WorkspaceDeckMotionStyle } from "./workspaceCardDeck.motion";
export type {
  WorkspaceDeckDirection,
  WorkspaceDeckPosition,
  WorkspaceDeckSelectionMode,
  WorkspaceDeckTransition,
};
