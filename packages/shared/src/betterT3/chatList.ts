type ChatTurnState = "running" | "interrupted" | "completed" | "error";

interface ChatTurnSnapshot<TurnId extends string> {
  readonly turnId: TurnId;
  readonly state: ChatTurnState;
}

export interface ChatTurnFoldRetention<TurnId extends string> {
  readonly observedTurn: ChatTurnSnapshot<TurnId> | null;
  readonly retainedTurnIds: ReadonlySet<TurnId>;
}

export function createChatTurnFoldRetention<TurnId extends string>(
  latestTurn: ChatTurnSnapshot<TurnId> | null,
): ChatTurnFoldRetention<TurnId> {
  return {
    observedTurn: latestTurn ? { turnId: latestTurn.turnId, state: latestTurn.state } : null,
    retainedTurnIds: new Set(),
  };
}

/** Keep a settling turn's work visible while the reader is away from the live edge. */
export function advanceChatTurnFoldRetention<TurnId extends string>(
  retention: ChatTurnFoldRetention<TurnId>,
  latestTurn: ChatTurnSnapshot<TurnId> | null,
  followingEnd: boolean,
): ChatTurnFoldRetention<TurnId> {
  const previous = retention.observedTurn;
  const turnChanged =
    previous?.turnId !== latestTurn?.turnId || previous?.state !== latestTurn?.state;
  const shouldRetain =
    !followingEnd &&
    previous?.state === "running" &&
    (latestTurn?.turnId !== previous.turnId || latestTurn.state !== "running");
  if (!turnChanged && (!followingEnd || retention.retainedTurnIds.size === 0)) {
    return retention;
  }

  let retainedTurnIds = retention.retainedTurnIds;
  if (followingEnd && retainedTurnIds.size > 0) {
    retainedTurnIds = new Set<TurnId>();
  } else if (shouldRetain) {
    retainedTurnIds = new Set(retainedTurnIds).add(previous.turnId);
  }
  return {
    observedTurn: latestTurn ? { turnId: latestTurn.turnId, state: latestTurn.state } : null,
    retainedTurnIds,
  };
}

export function forgetRetainedChatTurn<TurnId extends string>(
  retention: ChatTurnFoldRetention<TurnId>,
  turnId: TurnId,
): ChatTurnFoldRetention<TurnId> {
  if (!retention.retainedTurnIds.has(turnId)) return retention;
  const retainedTurnIds = new Set(retention.retainedTurnIds);
  retainedTurnIds.delete(turnId);
  return { ...retention, retainedTurnIds };
}
