import type { CardSwitchStyle } from "@t3tools/contracts";
import type { InterfaceTranslator } from "@t3tools/shared/interfaceLanguage";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { useClientSettings } from "../../hooks/useSettings";
import { AnimationSpeedControl } from "./AnimationSpeedControl";
import {
  WorkspaceCardDeck,
  type WorkspaceDeckCardDefinition,
} from "../workspace-deck/WorkspaceCardDeck";
import { WorkspaceCardPeek } from "../workspace-deck/WorkspaceCardPeek";
import { WORKSPACE_DECK_MOTION_STYLES } from "../workspace-deck/workspaceCardDeck.motion";

type ExampleCardId = "chat" | "git" | "mcp";
type GT = ReturnType<typeof useGT>;

export function cardSwitchStyleCopy(gt: GT, style: CardSwitchStyle) {
  switch (style) {
    case "ride":
      return {
        label: gt`Ride along`,
        description: gt`The content travels with the frame and both cards roll on together.`,
      };
    case "stack":
      return {
        label: gt({ context: "card switch animation style" })`Stack`,
        description: gt`The new card slides over the old one, which drops back.`,
      };
    case "spring":
      return {
        label: gt({ context: "card switch animation style" })`Spring`,
        description: gt`Like Ride along, with a springy overshoot.`,
      };
    case "draw":
      return {
        label: gt`Draw a card`,
        description: gt`The front card is lifted off and tucked in behind. The other way, a card is pulled out and laid on top.`,
      };
  }
}

function ExampleCardBody(props: { readonly title: string; readonly lines: number }) {
  return (
    <div
      className="h-full rounded-xl border border-border/70 bg-card px-3 py-2 shadow-xs"
      data-workspace-card-compact-surface="true"
    >
      <div className="flex flex-col gap-1.5" data-workspace-card-compact-content="true">
        <span className="text-3xs font-medium text-muted-foreground">{props.title}</span>
        {Array.from({ length: props.lines }, (_, line) => (
          <span
            className={cn(
              "block h-1.5 rounded-full bg-foreground/10",
              line === 0 ? "w-4/5" : "w-3/5",
            )}
            key={line}
          />
        ))}
      </div>
    </div>
  );
}

function exampleCards(chatTitle: string): readonly WorkspaceDeckCardDefinition<ExampleCardId>[] {
  const titles: Record<ExampleCardId, string> = { chat: chatTitle, git: "Git", mcp: "MCP" };
  const lines: Record<ExampleCardId, number> = { chat: 2, git: 2, mcp: 1 };
  return (["chat", "git", "mcp"] as const).map((id) => ({
    id,
    label: titles[id],
    renderBody: () => <ExampleCardBody lines={lines[id]} title={titles[id]} />,
    renderPeek: ({ blocked, position, requestActivation }) => (
      <WorkspaceCardPeek
        blocked={blocked}
        cardId={id}
        label={titles[id]}
        position={position}
        onActivate={requestActivation}
      >
        <span
          className="flex h-full items-center !px-7 text-3xs font-medium text-muted-foreground"
          data-workspace-card-peek-id={id}
        >
          {titles[id]}
        </span>
      </WorkspaceCardPeek>
    ),
  }));
}

/**
 * Plays one switch of the real card deck on demand. The deck only runs its morph for a switch
 * that starts from a peek, so playing clicks the mock deck's own peek trigger.
 */
export function CardSwitchStyleExample(props: {
  readonly disabled: boolean;
  readonly motionStyle: CardSwitchStyle;
  readonly translate: InterfaceTranslator["message"];
}) {
  const gt = useGT();
  const deckRef = useRef<HTMLDivElement | null>(null);
  const nextDirectionRef = useRef<"next" | "previous">("next");
  const speed = useClientSettings((settings) => settings.animationSpeeds.cards);
  const replayKey = `${props.motionStyle}:${speed}`;
  const previousKeyRef = useRef(replayKey);
  const [activeCard, setActiveCard] = useState<ExampleCardId>("chat");
  const copy = cardSwitchStyleCopy(gt, props.motionStyle);

  const play = () => {
    const direction = nextDirectionRef.current;
    const trigger = deckRef.current?.querySelector<HTMLButtonElement>(
      `[data-peek-position="${direction}"] [data-workspace-card-peek-trigger]`,
    );
    if (!trigger) return;
    nextDirectionRef.current = direction === "next" ? "previous" : "next";
    trigger.click();
  };

  const { disabled, motionStyle } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Replay after the deck has the new style or speed.
  useEffect(() => {
    if (previousKeyRef.current === replayKey) return;
    previousKeyRef.current = replayKey;
    if (!disabled) play();
  }, [disabled, replayKey, play]);

  return (
    <div className="mx-auto mt-3 w-full max-w-md pb-3" data-card-switch-style-example={motionStyle}>
      <AnimationSpeedControl
        category="cards"
        disabled={disabled}
        label={props.translate("betterT3.chat.cardSwitchStyle.label")}
        speed={speed}
      />
      <div className={cn("relative mx-auto h-43 max-w-80 pt-10", disabled && "opacity-50")}>
        <div aria-hidden="true" inert ref={deckRef}>
          <WorkspaceCardDeck
            activeCard={activeCard}
            cards={exampleCards(props.translate("git.cards.chat"))}
            compactHeightReferenceCard="chat"
            expandedCard={null}
            motionStyle={motionStyle}
            resetKey="card-switch-style-example"
            selectionMode="animate"
            onRequestCard={(card) => {
              setActiveCard(card);
              return true;
            }}
          />
        </div>
        <button
          aria-label={gt`Play the ${{ style: copy.label }} example`}
          className="absolute inset-x-0 top-10 bottom-0 cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed"
          disabled={disabled}
          onClick={play}
          type="button"
        />
      </div>
      <div className="mt-1 grid text-center text-xs leading-relaxed text-muted-foreground">
        {WORKSPACE_DECK_MOTION_STYLES.map((style) => (
          <p
            aria-hidden={style === motionStyle ? undefined : true}
            className={cn("col-start-1 row-start-1", style !== motionStyle && "invisible")}
            key={style}
          >
            {cardSwitchStyleCopy(gt, style).description}
          </p>
        ))}
      </div>
    </div>
  );
}
