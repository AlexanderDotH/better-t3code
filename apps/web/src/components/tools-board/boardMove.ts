import type {
  ToolsBoardAction,
  ToolsBoardCard,
  ToolsBoardLane,
  ToolsBoardTarget,
} from "@t3tools/client-runtime/tools-board";
import type { ServerSettings } from "@t3tools/contracts";

export interface BoardMove {
  readonly card: ToolsBoardCard;
  readonly name: string;
  readonly target: ToolsBoardTarget;
  readonly disabled: boolean;
  readonly copy: boolean;
}

/** Read the effective assignment from the command, including any other accounts it keeps. */
export function boardMove(
  card: ToolsBoardCard,
  action: Exclude<ToolsBoardAction, { kind: "blocked" }>,
): BoardMove {
  switch (action.kind) {
    case "share":
      return {
        card,
        name: action.input.copyAs ?? card.name,
        target: action.input.target,
        disabled:
          action.input.enabled === false ||
          (action.input.enabled === undefined &&
            card.kind === "skill" &&
            !card.skill.enabled &&
            !card.skill.readOnly),
        copy: !!action.input.copyAs,
      };
    case "adopt": {
      const { source, name, providers } = action.input;
      return {
        card,
        name,
        target: providers ?? "all",
        disabled:
          (card.kind === "file" && card.source.disabled) ||
          (card.kind === "legacy" && !card.server.enabled) ||
          (card.kind === "server" && !card.config.enabled),
        copy: source.kind === "saved" || (source.kind === "legacy" && !!source.copy),
      };
    }
    case "settings": {
      const selection = action.patch.mcpServerProviders?.[card.name];
      return {
        card,
        name: card.name,
        target: selection === undefined ? card.target : (selection ?? "all"),
        disabled: !(
          action.patch.mcpServers?.[card.name]?.enabled ??
          (card.kind === "server" && card.config.enabled)
        ),
        copy: false,
      };
    }
  }
}

export function isDestination(move: BoardMove, lane: ToolsBoardLane) {
  if (move.disabled) return lane.id === "disabled";
  if (move.target === "all") return lane.id === "all";
  if (move.target.length === 0) return lane.id === "t3";
  return !!lane.provider && move.target.includes(lane.provider.instanceId);
}

export function serverMoveVisible(move: BoardMove, settings: ServerSettings | null) {
  const server = settings?.mcpServers[move.name];
  if (!server || server.enabled === move.disabled) return false;
  const providers = settings.mcpServerProviders[move.name];
  return move.target === "all"
    ? providers === undefined
    : providers?.length === move.target.length && move.target.every((id) => providers.includes(id));
}

export function previewBoardMoves<L extends ToolsBoardLane>(
  lanes: readonly L[],
  moves: readonly BoardMove[],
) {
  if (!moves.length) return lanes;
  return lanes.map((lane) => {
    const cards = [...lane.cards];
    for (const move of moves) {
      const index = cards.findIndex((item) => item.id === move.card.id);
      const destination = isDestination(move, lane);
      if (!move.copy && index !== -1 && !destination) cards.splice(index, 1);
      if (
        !destination ||
        cards.some(
          (item) =>
            (item.id === move.card.id && !move.copy) ||
            (item.name === move.name && (item.kind === "skill" || item.kind === "server")),
        )
      )
        continue;
      // The source still supplies the preview until the server publishes the new card.
      cards.unshift({
        ...move.card,
        id: move.copy ? `pending:${move.card.id}` : move.card.id,
        name: move.name,
        target: move.target,
      });
    }
    return { ...lane, cards };
  });
}
